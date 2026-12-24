# SPDX-License-Identifier: Apache-2.0
"""Importing the published baseline, and refusing evidence that does not add up."""

import hashlib
import json
import shutil

import pytest
from sqlalchemy import func, select

from app import cli
from app.adapters import archive as archive_module
from app.adapters.archive import Archive
from app.adapters.storage import EvidenceStore
from app.core.errors import Conflict, EvidenceError
from app.persistence.models import Approval, Artifact, Proposal, SimulationRun
from app.services.importer import import_baseline
from tests.conftest import EVIDENCE, RUNS, settings_for
from tests.helpers import awaiting, error, ok


@pytest.fixture
def copy(tmp_path):
    """Editable evidence. The published files are mounted read-only."""
    for name, source in EVIDENCE.items():
        shutil.copytree(source, tmp_path / name)
    return EvidenceStore({name: tmp_path / name for name in EVIDENCE})


def repin(store, monkeypatch, name):
    """Make an edited file pass its checksum, so only the deeper checks can catch it."""
    base = store.roots["baseline"]
    provenance = base / "provenance/provenance.json"
    if name.startswith("provenance/"):
        path = base / name
    else:
        record = json.loads(provenance.read_text())
        record["files"][name]["sha256"] = hashlib.sha256((base / name).read_bytes()).hexdigest()
        provenance.write_text(json.dumps(record))
        path = provenance
    pins = json.loads(json.dumps(archive_module.PINS))
    key = path.relative_to(base).as_posix()
    pins["baseline"][key] = hashlib.sha256(path.read_bytes()).hexdigest()
    monkeypatch.setattr(archive_module, "PINS", pins)


def edit_json(path, change):
    data = json.loads(path.read_text())
    change(data)
    path.write_text(json.dumps(data))


def test_imported_values_are_the_published_ones(archive):
    published = json.loads((EVIDENCE["baseline"] / "summaries/assessment.json").read_text())
    expected = {
        "aoa0": (6.00465653565e-10, 0.00880579891091, 563),
        "aoa5": (0.527213642142, 0.0116358902154, 715),
    }
    for (name, (cl, cd, stable)), source in zip(expected.items(), published, strict=True):
        run = ok(archive.client.get(f"/api/v1/runs/{RUNS[name]}"))
        assert run["origin"] == "archived"
        assert (run["status"], run["exit_code"]) == ("COMPLETED", 0)
        assert run["started_at"] is None
        assert "solver start time" in run["provenance"]["not_recorded"]
        result = ok(archive.client.get(f"/api/v1/runs/{RUNS[name]}/assessment"))
        assert (result["cl"], result["cd"], result["stable_from_iteration"]) == (cl, cd, stable)
        assert (source["final"]["Cl"], source["final"]["Cd"]) == (cl, cd)
        assert result["final_window"] == source["metrics"]
        assert result["numerical_convergence"] == "converged"
        assert result["physical_validation_status"] == "not_validated"
        assert result["pressure_integration"]["agrees"]


def test_warnings_come_from_the_wall_data(archive):
    def codes(name):
        result = ok(archive.client.get(f"/api/v1/runs/{RUNS[name]}/assessment"))
        return {w["code"]: w for w in result["warnings"]}

    assert "suction_peak_low_yplus" not in codes("aoa0")
    peak = codes("aoa5")["suction_peak_low_yplus"]["values"]
    assert peak["cp_min"] == pytest.approx(-1.756, abs=1e-3)
    assert peak["x_over_c"] == pytest.approx(0.0087, abs=1e-4)
    assert peak["yplus"] == pytest.approx(3.4, abs=0.05)


def test_failed_run_is_kept_apart_from_the_corrected_one(archive):
    run = ok(archive.client.get(f"/api/v1/runs/{RUNS['aoa0-failed']}"))
    assert (run["status"], run["exit_code"]) == ("FAILED", 1)
    assert "freestreamValue" in run["failure"]
    assert run["environment_image"] is None
    good = ok(archive.client.get(f"/api/v1/runs/{RUNS['aoa0']}"))
    assert run["revision_id"] != good["revision_id"]
    result = ok(archive.client.get(f"/api/v1/runs/{RUNS['aoa0-failed']}/assessment"))
    assert result["numerical_convergence"] == "not_assessable"
    assert (result["cl"], result["cd"]) == (None, None)
    events = ok(archive.client.get(f"/api/v1/runs/{RUNS['aoa0-failed']}/events"))["items"]
    assert [e["event_type"] for e in events] == ["command_line_approval_recorded", "solver_exited"]


def test_no_approval_is_invented(archive):
    with archive.sessions() as session:
        for model in (Approval, Proposal):
            assert session.scalar(select(func.count()).select_from(model)) == 0
    run = ok(archive.client.get(f"/api/v1/runs/{RUNS['aoa5']}"))
    assert "not an approval recorded" in run["provenance"]["command_line_approval"]["note"]


def test_unavailable_evidence_is_explicit(archive):
    url = f"/api/v1/runs/{RUNS['aoa0']}/artifacts"
    items = ok(archive.client.get(url, params={"limit": 100}))["items"]
    missing = {i["artifact_type"]: i for i in items if i["availability"] == "unavailable"}
    assert set(missing) == {
        "solver_log",
        "solver_fields",
        "mesh",
        "force_coefficients",
        "approval_record",
        "exit_record",
    }
    provenance = json.loads((EVIDENCE["baseline"] / "provenance/provenance.json").read_text())
    log = missing["solver_log"]
    assert log["sha256"] == provenance["runs"]["aoa0"]["solver_log_sha256"]
    response = archive.client.get(f"/api/v1/artifacts/{log['id']}/content")
    error(response, 404, "evidence_unavailable")


def test_available_evidence_matches_its_checksum(archive):
    with archive.sessions() as session:
        found = session.scalars(select(Artifact).where(Artifact.availability == "available")).all()
    assert len(found) > 30
    for artifact in found:
        response = archive.client.get(f"/api/v1/artifacts/{artifact.id}/content")
        assert response.status_code == 200
        assert hashlib.sha256(response.content).hexdigest() == artifact.sha256
        assert len(response.content) == artifact.size_bytes
        assert response.headers["x-content-type-options"] == "nosniff"


def test_repeated_import_changes_nothing(archive):
    with archive.sessions() as session:
        counts = import_baseline(session, archive.store)
    assert all(c["created"] == 0 and c["unchanged"] > 0 for c in counts.values())
    with archive.sessions() as session:
        assert session.scalar(select(func.count()).select_from(SimulationRun)) == 3


def test_import_command(env, capsys):
    cli.run_import(env.settings)
    assert "No solver was run" in capsys.readouterr().out
    cli.run_import(env.settings)
    assert "0 records added" in capsys.readouterr().out


def test_import_refuses_a_conflicting_record(env, monkeypatch):
    with env.sessions() as session:
        import_baseline(session, env.store)
    real = Archive.records

    def changed(self):
        records = real(self)
        next(r for r in records if r.kind == "assessment").values["reasons"] = ["other"]
        return records

    monkeypatch.setattr(Archive, "records", changed)
    with env.sessions() as session, pytest.raises(Conflict, match="reasons"):
        import_baseline(session, env.store)


def test_import_is_all_or_nothing(env, monkeypatch):
    real = Archive.records

    def broken(self):
        records = real(self)
        records[-1].values["sha256"] = "not a checksum"
        return records

    monkeypatch.setattr(Archive, "records", broken)
    with env.sessions() as session, pytest.raises(Exception, match="sha256"):
        import_baseline(session, env.store)
    assert ok(env.client.get("/api/v1/runs"))["total"] == 0


def test_imported_configuration_is_recognised_as_demonstrated(archive):
    case = ok(archive.client.get("/api/v1/cases"))["items"]
    five = next(c for c in case if "5 degrees" in c["name"])
    proposal = awaiting(archive.client, five["id"], 5)
    assert proposal["validation"]["classification"] == "previously_demonstrated"
    assert proposal["validation"]["demonstrated_by_runs"] == [RUNS["aoa5"]]
    assert proposal["differences"] == []


# Damaged evidence


@pytest.mark.parametrize(
    ("root", "name"),
    [
        ("baseline", "data/history-5.csv"),
        ("baseline", "summaries/assessment.json"),
        ("baseline", "provenance/provenance.json"),
        ("examples", "failed-boundary-condition/exit.json"),
    ],
)
def test_modified_or_missing_files(copy, root, name):
    path = copy.roots[root] / name
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(EvidenceError) as caught:
        Archive(copy)
    assert caught.value.details == [f"Evidence was modified: {root}/{name}"]
    path.unlink()
    with pytest.raises(EvidenceError) as caught:
        Archive(copy)
    assert caught.value.details == [f"Evidence is missing: {root}/{name}"]


def test_unlisted_file(copy):
    (copy.roots["baseline"] / "data/extra.csv").write_text("x")
    with pytest.raises(EvidenceError, match=r"Unlisted files.*extra\.csv"):
        Archive(copy)


def test_summary_that_does_not_follow_from_the_history(copy, monkeypatch):
    name = "summaries/assessment.json"
    edit_json(copy.roots["baseline"] / name, lambda d: d[1]["final"].update(Cl=0.6))
    repin(copy, monkeypatch, name)
    with pytest.raises(EvidenceError, match="does not follow from the history at 5 degrees"):
        Archive(copy).records()


def test_wall_data_that_disagree(copy, monkeypatch):
    name = "summaries/assessment.json"
    edit_json(copy.roots["baseline"] / name, lambda d: d[0]["pressure_integral"].update(Cd=0.0019))
    repin(copy, monkeypatch, name)
    with pytest.raises(EvidenceError, match="wall data and summaries disagree at 0 degrees"):
        Archive(copy).records()


def test_malformed_history(copy, monkeypatch):
    name = "data/history-0.csv"
    path = copy.roots["baseline"] / name
    lines = path.read_text().splitlines(keepends=True)
    path.write_text("".join(lines[:-1]))
    repin(copy, monkeypatch, name)
    with pytest.raises(EvidenceError, match="Incomplete history at 0 degrees"):
        Archive(copy).records()


def test_manifest_that_does_not_match_the_template(copy, monkeypatch):
    name = "provenance/input-manifest.json"
    edit_json(copy.roots["baseline"] / name, lambda d: d["aoa5"].update({"0/U": "0" * 64}))
    repin(copy, monkeypatch, name)
    with pytest.raises(EvidenceError, match="aoa5 input manifest does not match"):
        Archive(copy).records()


def test_records_that_contradict_each_other(copy, monkeypatch):
    name = "provenance/provenance.json"
    edit_json(
        copy.roots["baseline"] / name,
        lambda d: d["runs"]["aoa5"].update(finished_at="2026-12-23T12:00:00+00:00"),
    )
    repin(copy, monkeypatch, name)
    with pytest.raises(EvidenceError, match="example records differ"):
        Archive(copy).records()


# Storage roots


@pytest.mark.parametrize(
    "path", ["../secret", "/etc/passwd", "data/../../secret", "", ".", "a\\..\\b", "a\0b"]
)
def test_paths_cannot_leave_their_root(tmp_path, path):
    (tmp_path / "secret").write_text("secret")
    (tmp_path / "root").mkdir()
    store = EvidenceStore({"root": tmp_path / "root"})
    with pytest.raises(EvidenceError, match="not allowed"):
        store.path("root", path)
    with pytest.raises(EvidenceError, match="not allowed"):
        store.path("other", "file")


def test_links_cannot_leave_their_root(tmp_path):
    (tmp_path / "secret").write_text("secret")
    (tmp_path / "root").mkdir()
    (tmp_path / "root/link").symlink_to(tmp_path / "secret")
    with pytest.raises(EvidenceError, match="not allowed"):
        EvidenceStore({"root": tmp_path / "root"}).path("root", "link")


def test_modified_evidence_is_not_served(imported, archive, copy):
    app = archive.app
    app.state.store = copy
    url = f"/api/v1/runs/{RUNS['aoa5']}/artifacts"
    items = ok(archive.client.get(url, params={"limit": 100}))["items"]
    history = next(i for i in items if i["artifact_type"] == "residual_force_history")
    (copy.roots["baseline"] / "data/history-5.csv").write_text("changed")
    error(
        archive.client.get(f"/api/v1/artifacts/{history['id']}/content"), 409, "evidence_integrity"
    )
    assert settings_for(imported)
