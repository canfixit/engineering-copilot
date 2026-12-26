# SPDX-License-Identifier: Apache-2.0
"""How a launched solver's outcome is judged, assessed and compared. No solver runs here."""

import json

import pytest
from simulation.run import NOT_APPROVED

from tests.conftest import RUNS
from tests.executions import (
    approved,
    assess,
    completed,
    finish,
    folder_of,
    get,
    launching,
    solve,
    write_json,
)
from tests.helpers import new_case, ok


def run_of(env, execution):
    return ok(env.client.get(f"/api/v1/runs/{get(env, execution)['run_id']}"))


def assessment_of(env, execution):
    return ok(env.client.get(f"/api/v1/executions/{execution['id']}/assessment"))


def compare(env, a, b):
    data = {"reference_run_id": a, "other_run_id": b}
    return ok(env.client.post("/api/v1/comparisons", json=data))


# Outcomes


def test_nobody_types_the_approval(env):
    execution, held = launching(env)
    (folder_of(env, execution) / "run").mkdir()
    finish(env, held, launcher_exit=NOT_APPROVED)
    after = get(env, execution)
    assert (after["status"], after["run_id"]) == ("CANCELLED", None)
    assert after["status_detail"]["code"] == "typed_approval_not_given"


def test_launcher_refuses(env):
    execution, held = launching(env)
    finish(env, held, launcher_exit=1)
    after = get(env, execution)
    assert (after["status"], after["run_id"]) == ("FAILED", None)
    assert after["status_detail"]["code"] == "refused_before_launch"


FATAL = "Time = 1\n--> FOAM FATAL ERROR: \nsomething broke\n"


@pytest.mark.parametrize(
    ("result", "code", "status", "exit_code"),
    [
        ({"returncode": 1, "log": FATAL}, "solver_failed", "FAILED", 1),
        ({"returncode": -9}, "solver_failed", "FAILED", -9),
        ({"returncode": None, "error": "Interrupted: X"}, "interrupted", "INTERRUPTED", None),
        ({"returncode": "0"}, "missing_exit_record", "INTERRUPTED", None),
        ({"returncode": True}, "missing_exit_record", "INTERRUPTED", None),
    ],
)
def test_unsuccessful_solver(env, result, code, status, exit_code):
    execution, held = launching(env)
    folder = folder_of(env, execution)
    solve(folder, 5, **result)
    assess(folder, 5)  # Even a passing assessment must not rescue it.
    finish(env, held)
    after = get(env, execution)
    assert (after["status"], after["status_detail"]["code"]) == ("FAILED", code)
    run = run_of(env, execution)
    assert (run["status"], run["exit_code"]) == (status, exit_code)
    if "log" in result:
        assert "FOAM FATAL ERROR: something broke" in run["failure"]
    found = assessment_of(env, execution)
    assert found["numerical_convergence"] == "not_assessable"
    assert (found["cl"], found["cd"]) == (None, None)
    names = ok(env.client.get(f"/api/v1/executions/{execution['id']}/artifacts?limit=100"))
    assert "run/simpleFoam.log" in {a["name"] for a in names["items"]}


@pytest.mark.parametrize("damage", ["missing", "corrupt", "empty"])
def test_missing_exit_evidence_is_a_failure(env, damage):
    execution, held = launching(env)
    record = solve(folder_of(env, execution), 5) / "exit.json"
    if damage == "missing":
        record.unlink()
    else:
        record.write_text("{" if damage == "corrupt" else "")
    finish(env, held)
    assert get(env, execution)["status_detail"]["code"] == "missing_exit_record"
    run = run_of(env, execution)
    assert (run["status"], run["exit_code"]) == ("INTERRUPTED", None)
    provenance = json.loads((folder_of(env, execution) / "provenance.json").read_text())
    assert "exit code" in provenance["not_recorded"]


@pytest.mark.parametrize(
    "name", ["approval.json", "aoa5/0/U", "image.txt", "manifest.json", "link"]
)
def test_successful_exit_without_matching_evidence_fails(env, name):
    execution, held = launching(env)
    folder = folder_of(env, execution)
    root = solve(folder, 5)
    if name == "link":
        (root / "aoa5/link").symlink_to("/etc/passwd")
    elif name == "approval.json":
        record = json.loads((root / name).read_text())
        write_json(root / name, record | {"plan_sha256": "0" * 64})
    else:
        (root / name).write_text("changed")
    assess(folder, 5)
    finish(env, held)
    after = get(env, execution)
    assert (after["status"], after["status_detail"]["code"]) == ("FAILED", "evidence_mismatch")
    assert run_of(env, execution)["exit_code"] == 0
    listed = ok(env.client.get(f"/api/v1/executions/{execution['id']}/artifacts?limit=100"))
    assert "run/aoa5/link" not in {a["name"] for a in listed["items"]}


def test_evidence_changed_while_recording_is_not_accepted(env):
    execution, held = launching(env)
    folder = folder_of(env, execution)
    solve(folder, 5)
    with env.worker() as worker, pytest.raises(Exception, match="provenance"):
        worker.finish(*held)  # Provenance was never written.
    with env.worker() as worker:
        write_json(folder / "provenance.json", worker.provenance(*held, ""))
    (folder / "run/simpleFoam.log").write_text("changed")
    with env.worker() as worker, pytest.raises(Exception, match="changed after its provenance"):
        worker.finish(*held)
    assert get(env, execution)["run_id"] is None  # All or nothing.


# Assessment and comparison


def test_completed_but_unconverged(env):
    reason = "5 degrees failed the final window"
    execution = completed(env, state="not_converged", reasons=[reason])
    assert execution["status"] == "COMPLETED"  # The solver finished. That is all it says.
    result = assessment_of(env, execution)
    assert (result["numerical_convergence"], result["reasons"]) == ("not_converged", [reason])
    assert (result["cl"], result["cd"]) == (None, None)
    zero = completed(env, 0)
    withheld = compare(env, zero["run_id"], execution["run_id"])
    assert (withheld["status"], withheld["differences"]) == ("withheld", None)
    assert all(r["cl"] is None and r["cd"] is None for r in withheld["runs"])
    assert any(reason in r for r in withheld["reasons"])


@pytest.mark.parametrize("damage", ["none", "history", "wall", "summary", "json"])
def test_doubtful_assessment_files_are_not_assessable(env, damage):
    execution, held = launching(env)
    folder = folder_of(env, execution)
    solve(folder, 5)
    if damage != "none":
        root = assess(folder, 5)
        if damage == "history":
            path = root / "history-5.csv"
            path.write_text("\n".join(path.read_text().splitlines()[:-1]))
        elif damage == "wall":
            (root / "wall-5.csv").unlink()
        elif damage == "summary":
            data = json.loads((root / "assessment.json").read_text())
            data["summary"]["final"]["Cl"] = 9.0
            write_json(root / "assessment.json", data)
        else:
            (root / "assessment.json").write_text("{")
    finish(env, held)
    assert get(env, execution)["status"] == "COMPLETED"
    result = assessment_of(env, execution)
    assert result["numerical_convergence"] == "not_assessable"
    assert result["reasons"]
    assert result["cl"] is None


def test_new_runs_are_compared_only_when_everything_passes(archive):
    env = archive
    case = new_case(env.client)
    zero = completed(env, 0)
    five = completed(env, 5, case)
    result = compare(env, zero["run_id"], five["run_id"])
    assert (result["status"], result["reasons"]) == ("compared", [])
    assert result["differences"]["cl"]["other"] == 0.527213642142
    # The placeholder mesh is not the baseline's, so this pair is not comparable.
    withheld = compare(env, RUNS["aoa0"], five["run_id"])
    assert withheld["status"] == "withheld"
    assert any("same_mesh_files" in r for r in withheld["reasons"])
    # Evidence that changes later withdraws the comparison.
    history = folder_of(env, five) / "assessment/history-5.csv"
    history.write_text(history.read_text() + "\n")
    changed = compare(env, zero["run_id"], five["run_id"])
    assert (changed["status"], changed["differences"]) == ("withheld", None)


def test_synthetic_results_are_never_compared_or_counted(env):
    case = new_case(env.client)
    five = completed(env, 5, case, genuine=False)
    zero = completed(env, 0, genuine=False)
    assert run_of(env, five)["origin"] == "synthetic"
    assert run_of(env, five)["provenance"]["statement"].startswith("TEST DATA")
    assert assessment_of(env, five)["numerical_convergence"] == "converged"
    result = compare(env, zero["run_id"], five["run_id"])
    assert (result["status"], result["differences"]) == ("withheld", None)
    assert sum("synthetic test data" in r for r in result["reasons"]) == 2
    assert all(r["cl"] is None for r in result["runs"])

    def classification():
        again = approved(env, 5, new_case(env.client))
        return again["validation"]["classification"]

    assert classification() == "supported"
    completed(env, 5)
    assert classification() == "previously_demonstrated"
