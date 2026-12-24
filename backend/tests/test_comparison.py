# SPDX-License-Identifier: Apache-2.0
"""Comparisons are reported only when both runs and all their evidence qualify."""

import json
import shutil
from dataclasses import replace

import pytest

from app.adapters.storage import EvidenceStore
from app.domain.comparison import Candidate, change, compare
from app.domain.configuration import Requested, validate
from tests.conftest import EVIDENCE, RUNS
from tests.helpers import error, ok

CL = (6.00465653565e-10, 0.527213642142)
CD = (0.00880579891091, 0.0116358902154)


def request(client, reference, other):
    return client.post(
        "/api/v1/comparisons",
        json={"reference_run_id": RUNS[reference], "other_run_id": RUNS[other]},
    )


def test_archived_baseline(archive):
    result = ok(request(archive.client, "aoa0", "aoa5"))
    assert result["status"] == "compared"
    assert result["reasons"] == []
    assert all(c["passed"] for c in result["compatibility"])
    cl, cd = result["differences"]["cl"], result["differences"]["cd"]
    assert (cl["reference"], cl["other"]) == CL
    assert (cd["reference"], cd["other"]) == CD
    assert cl["absolute_difference"] == CL[1] - CL[0]
    assert cd["absolute_difference"] == CD[1] - CD[0]
    # Lift at 0 degrees is zero, so a percentage would be meaningless.
    assert cl["relative_difference"] is None
    assert "zero" in cl["relative_difference_note"]
    assert cd["relative_difference"] == pytest.approx(0.3214, abs=1e-4)
    assert [r["angle_of_attack_deg"] for r in result["runs"]] == [0, 5]
    for run in result["runs"]:
        assert run["origin"] == "archived"
        assert run["reynolds_number"] == pytest.approx(2e6)
        assert run["numerical_convergence"] == "converged"
        assert run["physical_validation_status"] == "not_validated"
        assert len(run["evidence"]) == 5
    warnings = {w["warning"]["code"]: w["run_ids"] for w in result["warnings"]}
    assert len(warnings["mesh_independence_unverified"]) == 2
    assert warnings["suction_peak_low_yplus"] == [RUNS["aoa5"]]
    low = {
        w["run_ids"][0]: w["warning"]["message"]
        for w in result["warnings"]
        if w["warning"]["code"] == "near_wall_low_yplus"
    }
    assert "23 upper and 23 lower" in low[RUNS["aoa0"]]
    assert "23 upper and 25 lower" in low[RUNS["aoa5"]]
    assert request(archive.client, "aoa0", "aoa5").json() == result


def test_reversed_comparison_has_a_relative_lift_difference(archive):
    cl = ok(request(archive.client, "aoa5", "aoa0"))["differences"]["cl"]
    assert cl["absolute_difference"] < 0
    assert cl["relative_difference"] == pytest.approx(-1)


def test_failed_run_is_withheld(archive):
    result = ok(request(archive.client, "aoa0-failed", "aoa5"))
    assert result["status"] == "withheld"
    assert result["differences"] is None
    assert all(r["cl"] is None and r["cd"] is None for r in result["runs"])
    reasons = "\n".join(result["reasons"])
    expected_reasons = ("FAILED, not COMPLETED", "exit code is 1", "not_assessable", "freestream")
    assert "same_solver" not in reasons  # Both used v1912 patch 200626.
    assert "same_boundary_conditions" in reasons
    for expected in expected_reasons:
        assert expected in reasons


def test_changed_or_missing_evidence_is_withheld(archive, tmp_path):
    for name, source in EVIDENCE.items():
        shutil.copytree(source, tmp_path / name)
    archive.app.state.store = EvidenceStore({n: tmp_path / n for n in EVIDENCE})
    assert ok(request(archive.client, "aoa0", "aoa5"))["status"] == "compared"
    path = tmp_path / "baseline/data/history-5.csv"
    path.write_text("changed")
    result = ok(request(archive.client, "aoa0", "aoa5"))
    assert (result["status"], result["differences"]) == ("withheld", None)
    assert "Evidence was modified: baseline/data/history-5.csv" in result["reasons"][0]
    path.unlink()
    result = ok(request(archive.client, "aoa0", "aoa5"))
    assert "Evidence is missing" in result["reasons"][0]


def test_unknown_and_identical_runs(archive):
    error(request(archive.client, "aoa0", "aoa0"), 422, "same_run")
    response = archive.client.post(
        "/api/v1/comparisons",
        json={
            "reference_run_id": RUNS["aoa0"],
            "other_run_id": "00000000-0000-0000-0000-000000000000",
        },
    )
    error(response, 404, "not_found")


# Rules, without a database


@pytest.fixture
def pair():
    manifest = json.loads((EVIDENCE["baseline"] / "provenance/input-manifest.json").read_text())
    return [
        Candidate(
            label=f"run {angle}",
            status="COMPLETED",
            exit_code=0,
            convergence="converged",
            assessment_reasons=[],
            method_version="1",
            cl=CL[i],
            cd=CD[i],
            pressure_integral={"Cl": CL[i], "Cd": CD[i]},
            solver=("simpleFoam", "v1912"),
            configuration=validate(Requested(float(angle))).configuration,
            input_manifest=manifest[f"aoa{angle}"],
        )
        for i, angle in enumerate((0, 5))
    ]


def test_eligible_pair(pair):
    assert compare(*pair)["status"] == "compared"


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"status": "INTERRUPTED"}, "INTERRUPTED, not COMPLETED"),
        ({"exit_code": None}, "exit code is None"),
        ({"convergence": None}, "no assessment"),
        (
            {"convergence": "not_converged", "assessment_reasons": ["50 of 100 iterations"]},
            "50 of 100 iterations",
        ),
        ({"cd": None}, "coefficients are incomplete"),
        ({"pressure_integral": None}, "coefficients are incomplete"),
        ({"evidence_problems": ["required evidence is unavailable: wall_data"]}, "unavailable"),
        ({"input_manifest": None}, "same_mesh_files failed (An input manifest is missing)"),
        ({"solver": ("simpleFoam", "v2312")}, "same_solver failed"),
        ({"method_version": "2"}, "same_assessment_method failed"),
    ],
)
def test_each_reason_withholds(pair, changes, reason):
    for index in (0, 1):
        runs = list(pair)
        runs[index] = replace(runs[index], **changes)
        result = compare(*runs)
        assert (result["status"], result["differences"]) == ("withheld", None)
        assert reason in "\n".join(result["reasons"])


def test_different_mesh_or_settings_are_incompatible(pair):
    zero, five = pair
    manifest = dict(five.input_manifest) | {"constant/polyMesh/points": "0" * 64}
    assert "same_mesh_files" in compare(zero, replace(five, input_manifest=manifest))["reasons"][0]
    manifest = dict(five.input_manifest) | {"system/fvSchemes": "0" * 64}
    reasons = compare(zero, replace(five, input_manifest=manifest))["reasons"]
    assert "only_flow_direction_differs" in reasons[0]
    physical = five.configuration["physical"] | {"density": {"value": 1.0, "unit": "kg/m^3"}}
    other = replace(five, configuration=five.configuration | {"physical": physical})
    assert "same_reference_quantities" in compare(zero, other)["reasons"][0]


def test_relative_difference_threshold():
    assert change("cl", 9e-6, 1.0, 1.0)["relative_difference"] is None
    assert change("cl", -0.5, 0.5, 1.0)["relative_difference"] == 2.0
