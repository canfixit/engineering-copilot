# SPDX-License-Identifier: Apache-2.0
"""Engineering parameters, derived quantities and configuration identity."""

import json
import math

import pytest
from meshing.cgrid import REVISED
from simulation import case_files, parameters

from app.domain import configuration
from app.domain.configuration import Category, Requested, differences, sha256_json, validate
from app.domain.states import (
    PROPOSAL_TRANSITIONS,
    RUN_TRANSITIONS,
    ProposalStatus,
    RunStatus,
    can_transition,
)
from tests.conftest import EVIDENCE


def categories(**changes):
    result = validate(Requested(**({"angle_of_attack": 5.0} | changes)))
    assert not result.valid
    return {(i.category, i.field) for i in result.issues}


def test_reference_values_match_the_documented_baseline():
    document = validate(Requested(angle_of_attack=5.0)).configuration
    values = {k: v["value"] for k, v in document["physical"].items()}
    assert values == {
        "angle_of_attack": 5,
        "freestream_velocity": 30,
        "density": 1.225,
        "kinematic_viscosity": 1.5e-5,
        "chord": 1,
        "span": 1,
    }
    assert document["derived"]["reynolds_number"] == pytest.approx(2e6, rel=1e-12)
    assert document["derived"]["reference_area"] == 1
    assert document["derived"]["dynamic_pressure"] == pytest.approx(551.25)
    assert document["mesh"]["cells"] == 80640
    assert document["solver"]["application"] == "simpleFoam"
    assert document["solver"]["iterations"] == 2000


@pytest.mark.parametrize("angle", parameters.ANGLES)
def test_derived_directions(angle):
    derived = validate(Requested(angle_of_attack=float(angle))).configuration["derived"]
    u, drag, lift = (
        derived[k] for k in ("velocity_components", "drag_direction", "lift_direction")
    )
    a = math.radians(angle)
    assert u == pytest.approx([30 * math.cos(a), 30 * math.sin(a), 0])
    assert drag == pytest.approx([math.cos(a), math.sin(a), 0])
    assert lift == pytest.approx([-math.sin(a), math.cos(a), 0])
    assert math.sumprod(drag, lift) == pytest.approx(0)


@pytest.mark.parametrize("angle", parameters.ANGLES)
def test_input_hashes_match_the_solved_baseline(angle):
    """Approval covers the exact bytes the command-line workflow gives the solver."""
    manifest = json.loads((EVIDENCE["baseline"] / "provenance/input-manifest.json").read_text())
    published = {k: v for k, v in manifest[f"aoa{angle}"].items() if "polyMesh" not in k}
    document = validate(Requested(angle_of_attack=float(angle))).configuration
    assert document["input_sha256"] == published


@pytest.mark.parametrize(
    "name", ["freestream_velocity", "density", "kinematic_viscosity", "chord", "span"]
)
def test_physically_invalid_values(name):
    for value in (0.0, -1.0, math.nan, math.inf, -math.inf):
        assert categories(**{name: value}) == {(Category.PHYSICALLY_INVALID, name)}
    assert categories(angle_of_attack=math.nan) == {
        (Category.PHYSICALLY_INVALID, "angle_of_attack")
    }


def test_overflow_is_not_a_reynolds_number():
    for change in ({"freestream_velocity": 1e300}, {"kinematic_viscosity": 5e-324}):
        assert categories(**change) == {(Category.PHYSICALLY_INVALID, None)}


def test_unsupported_is_distinct_from_invalid():
    for name, value in {"angle_of_attack": 3.0, "freestream_velocity": 31.0, "chord": 2.0}.items():
        assert categories(**{name: value}) == {(Category.UNSUPPORTED, name)}
    for mesh in ("original", "other"):
        assert categories(mesh=mesh) == {(Category.UNSUPPORTED, "mesh")}


def test_stated_values_must_agree_with_calculated_ones():
    assert categories(reynolds_number=6e6) == {(Category.INCONSISTENT, "reynolds_number")}
    assert categories(reference_area=2.0) == {(Category.INCONSISTENT, "reference_area")}
    assert validate(Requested(5.0, reynolds_number=2e6, reference_area=1.0)).valid


def test_warnings_and_defaults_are_reported():
    result = validate(Requested(angle_of_attack=5.0, chord=1.0))
    assert "chord" not in result.defaulted
    assert "density" in result.defaulted
    assert {w.code for w in result.warnings} == {
        "mesh_independence_unverified",
        "experimental_validation_outstanding",
        "fully_turbulent_assumption",
        "suction_peak_low_yplus",
    }


def test_hash_ignores_defaults_and_negative_zero_but_covers_every_field():
    first = validate(Requested(angle_of_attack=0.0)).configuration
    assert sha256_json(first) == sha256_json(
        validate(Requested(angle_of_attack=-0.0, freestream_velocity=30.0)).configuration
    )
    for section in first:
        assert sha256_json(first) != sha256_json(first | {section: None})


def test_differences():
    zero, five = (validate(Requested(float(a))).configuration for a in (0, 5))
    fields = {d["field"] for d in differences(zero, five)}
    assert {"physical/angle_of_attack/value", "input_sha256/0/U"} <= fields
    assert "physical/density/value" not in fields
    assert {f for f in fields if f.startswith("input_sha256")} == {
        "input_sha256/0/U",
        "input_sha256/system/controlDict",
        "input_sha256/proposal.json",
    }
    assert differences(five, five) == []
    assert all(d["previous"] is None for d in differences(None, five))


def test_described_boundary_conditions_match_the_template():
    text = case_files.render(REVISED, parameters.propose(0))
    assert "freestreamPressure; freestreamValue uniform 0" in text["0/p"]
    assert "freestream" in text["0/U"]
    assert "kOmegaSST" in text["constant/turbulenceProperties"]


def test_template_definition_is_stable():
    """A change here means the published template needs a new version."""
    assert (
        configuration.template_sha256() == configuration.template_definition()["definition_sha256"]
    )
    assert len(configuration.template_sha256()) == 64


def test_transitions():
    for status in (ProposalStatus.INVALID, ProposalStatus.REJECTED, ProposalStatus.SUPERSEDED):
        assert not PROPOSAL_TRANSITIONS[status]
    assert not can_transition(PROPOSAL_TRANSITIONS, ProposalStatus.DRAFT, ProposalStatus.APPROVED)
    assert can_transition(RUN_TRANSITIONS, RunStatus.RUNNING, RunStatus.INTERRUPTED)
    assert not can_transition(RUN_TRANSITIONS, RunStatus.FAILED, RunStatus.COMPLETED)
    assert set(PROPOSAL_TRANSITIONS) == set(ProposalStatus)
    assert set(RUN_TRANSITIONS) == set(RunStatus)
