# SPDX-License-Identifier: Apache-2.0
"""Claiming, revalidation, evidence and recovery. No solver runs here."""

import hashlib
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from simulation import integrity, launch

from app import worker as command
from app.core.errors import Conflict
from app.domain.execution import Host
from app.domain.states import API_TRANSITIONS, FINISHED, HELD, WORKER_TRANSITIONS, ExecutionStatus
from tests.executions import (
    HOST,
    IMAGE,
    LIMITS,
    act,
    approved,
    assess,
    claimed,
    completed,
    expire,
    finish,
    folder_of,
    get,
    launching,
    queued,
    requested,
    solve,
    write_json,
)
from tests.helpers import error, new_case, ok


def run_of(env, execution):
    return ok(env.client.get(f"/api/v1/runs/{get(env, execution)['run_id']}"))


def assessment_of(env, execution):
    return ok(env.client.get(f"/api/v1/executions/{execution['id']}/assessment"))


def test_transition_tables_are_complete():
    tables = (API_TRANSITIONS, WORKER_TRANSITIONS)
    reachable = {t for table in tables for targets in table.values() for t in targets}
    assert reachable | {ExecutionStatus.PREPARING} == set(ExecutionStatus)
    for finished in FINISHED:
        assert finished not in API_TRANSITIONS and finished not in WORKER_TRANSITIONS
    assert not HELD & set(API_TRANSITIONS)
    # Nothing ever returns to the queue except an authorised execution, once.
    sources = {
        s
        for table in (API_TRANSITIONS, WORKER_TRANSITIONS)
        for s, targets in table.items()
        if ExecutionStatus.QUEUED in targets
    }
    assert sources == {ExecutionStatus.AUTHORISED}


# The complete path


def test_successful_execution(env):
    execution, held = launching(env)
    folder = folder_of(env, execution)
    with env.worker() as worker:
        assert worker.beat(*held) == "LAUNCHING"  # The prompt is open. Nobody has typed.
    solve(folder, 5)
    with env.worker() as worker:
        assert worker.beat(*held) == "RUNNING"
    assess(folder, 5)
    finish(env, held, launcher_exit=0)

    after = get(env, execution)
    assert (after["status"], after["status_detail"]["code"]) == ("COMPLETED", "solver_exited")
    run = run_of(env, execution)
    assert (run["origin"], run["status"], run["exit_code"]) == ("executed", "COMPLETED", 0)
    assert (run["execution_id"], run["archive_reference"]) == (execution["id"], None)
    assert (run["started_at"], run["completed_at"]) == (
        "2026-12-26T01:00:01Z",
        "2026-12-26T01:10:00Z",
    )
    assert run["provenance"]["typed_approval"]["approved"] == "RUN 5"
    result = assessment_of(env, execution)
    assert result["numerical_convergence"] == "converged"
    assert result["physical_validation_status"] == "not_validated"
    assert (result["cl"], result["cd"]) == (0.527213642142, 0.0116358902154)
    events = ok(env.client.get(f"/api/v1/executions/{execution['id']}/events"))["items"]
    assert [e["to_status"] for e in events][-4:] == ["CLAIMED", "LAUNCHING", "RUNNING", "COMPLETED"]
    assert {e["worker"] for e in events[-4:]} == {"w1"}
    history = ok(env.client.get(f"/api/v1/runs/{run['id']}/events"))["items"]
    assert [e["event_type"] for e in history] == [
        "command_line_approval_recorded",
        "solver_started",
        "solver_exited",
    ]


def test_evidence_can_be_read_and_has_origins(env):
    execution = completed(env)
    listing = f"/api/v1/executions/{execution['id']}/artifacts?limit=100"
    artifacts = {a["name"]: a for a in ok(env.client.get(listing))["items"]}
    kinds = {a["artifact_type"] for a in artifacts.values()}
    assert {
        "execution_plan",
        "approval_record",
        "exit_record",
        "solver_log",
        "input_manifest",
        "solver_input",
        "mesh",
        "residual_force_history",
        "wall_data",
        "assessment_summary",
        "provenance",
        "solver_identity",
    } <= kinds
    for name, item in artifacts.items():
        assert item["relative_path"] == f"{execution['id']}/{name}"
        assert item["provenance"]["origin"]
        content = env.client.get(f"/api/v1/artifacts/{item['id']}/content")
        assert hashlib.sha256(content.content).hexdigest() == item["sha256"]
    provenance = json.loads((folder_of(env, execution) / "provenance.json").read_text())
    assert set(provenance["files"]) == set(artifacts) - {"provenance.json"}
    assert provenance["authorisation"]["plan_sha256"] == execution["plan_sha256"]
    assert provenance["typed_approval"]["approved"] == "RUN 5"
    assert provenance["physical_validation"] == "not_validated"

    changed = folder_of(env, execution) / "run/simpleFoam.log"
    changed.write_text("rewritten")
    log = artifacts["run/simpleFoam.log"]
    error(env.client.get(f"/api/v1/artifacts/{log['id']}/content"), 409, "evidence_integrity")


# Claims


def test_concurrent_claims_take_each_execution_once(env):
    executions = [queued(env)["id"] for _ in range(3)]
    workers = 8
    barrier = threading.Barrier(workers)

    def claim(n):
        with env.worker() as worker:
            barrier.wait()
            found = worker.claim(f"w{n}", None)
            return found and str(found.id)

    with ThreadPoolExecutor(workers) as pool:
        first = [c for c in pool.map(claim, range(workers)) if c]
    # A worker may find every row locked and go home, but no row is ever taken twice.
    assert len(first) == len(set(first)) >= 1
    with env.worker() as worker:
        while (found := worker.claim("late", None)) is not None:
            first.append(str(found.id))
    assert sorted(first) == sorted(executions)


def test_concurrent_claims_on_one_execution(env):
    execution = queued(env)
    barrier = threading.Barrier(6)

    def claim(n):
        with env.worker() as worker:
            barrier.wait()
            return worker.claim(f"w{n}", uuid.UUID(execution["id"]))

    with ThreadPoolExecutor(6) as pool:
        assert sum(c is not None for c in pool.map(claim, range(6))) == 1


def test_an_execution_cannot_be_launched_twice(env):
    execution, held = launching(env)
    with env.worker() as worker, pytest.raises(Conflict, match="does not hold"):
        worker.launch(*held, HOST)
    solve(folder_of(env, execution), 5)
    assess(folder_of(env, execution), 5)
    finish(env, held)
    for step in (
        lambda w: w.launch(*held, HOST),
        lambda w: w.finish(*held),
        lambda w: w.beat(*held),
    ):
        with env.worker() as worker, pytest.raises(Conflict, match="does not hold"):
            step(worker)
    with env.worker() as worker:
        assert worker.claim("w2", None) is None
    again = act(env, execution, "authorise", plan_sha256=get(env, execution)["plan_sha256"])
    error(again, 409, "invalid_transition")
    error(act(env, execution, "queue"), 409, "invalid_transition")


def test_a_stranger_cannot_use_a_claim(env):
    execution, (execution_id, _) = launching(env)
    with env.worker() as worker, pytest.raises(Conflict, match="does not hold"):
        worker.finish(execution_id, uuid.uuid4())
    assert get(env, execution)["status"] == "LAUNCHING"


# Revalidation immediately before launch


def change_manifest(folder, env):
    path = folder / "prepared/manifest.json"
    path.write_text(path.read_text() + " ")


def change_input(folder, env):
    (folder / "prepared/aoa5/system/controlDict").write_text("application other;")


def change_mesh(folder, env):
    """In both cases and the manifest, so that they still agree with each other."""
    manifest = json.loads((folder / "prepared/manifest.json").read_text())
    for case in ("aoa0", "aoa5"):
        points = folder / f"prepared/{case}/constant/polyMesh/points"
        points.write_text("another mesh")
        manifest["sha256"][case]["constant/polyMesh/points"] = hashlib.sha256(
            b"another mesh"
        ).hexdigest()
    write_json(folder / "prepared/manifest.json", manifest)


def change_plan(folder, env):
    plan = json.loads((folder / "plan.json").read_text())
    plan["command"]["solver"] = ["/bin/sh"]
    write_json(folder / "plan.json", plan)


def launched_before(folder, env):
    (folder / "run").mkdir()


@pytest.mark.parametrize(
    "change", [change_manifest, change_input, change_mesh, change_plan, launched_before]
)
def test_changed_evidence_is_not_launched(env, change):
    execution = queued(env)
    held = claimed(env, execution)
    change(folder_of(env, execution), env)
    with env.worker() as worker, pytest.raises(Conflict, match="No solver was launched"):
        worker.launch(*held, HOST)
    after = get(env, execution)
    assert (after["status"], after["run_id"]) == ("FAILED", None)
    assert after["status_detail"]["code"] == "revalidation_failed"


@pytest.mark.parametrize(
    ("host", "name"),
    [
        (Host("sha256:" + "d" * 64, LIMITS), "image"),
        (Host(IMAGE, "--memory=64g"), "command"),
    ],
)
def test_changed_image_or_command_is_not_launched(env, host, name):
    execution = queued(env)
    held = claimed(env, execution)
    with env.worker() as worker, pytest.raises(Conflict, match=f"The {name} differs"):
        worker.launch(*held, host)
    assert get(env, execution)["status"] == "FAILED"


@pytest.mark.parametrize("name", ["SOLVER", "code_sha256"])
def test_changed_solver_command_or_code_is_not_launched(env, monkeypatch, name):
    execution = queued(env)
    held = claimed(env, execution)
    changed = ("/usr/bin/pisoFoam",) if name == "SOLVER" else lambda: "0" * 64
    monkeypatch.setattr(launch, name, changed)
    with env.worker() as worker, pytest.raises(Conflict, match="differs from the authorised plan"):
        worker.launch(*held, HOST)
    assert get(env, execution)["status"] == "FAILED"


def test_the_launcher_accepts_exactly_what_the_worker_hands_over(env):
    """The solver container has only two files to go by: the plan and its authorisation."""
    execution = queued(env)
    held = claimed(env, execution)
    with env.worker() as worker:
        record = json.dumps(worker.launch(*held, HOST)).encode()
    plan = (folder_of(env, execution) / "plan.json").read_bytes()
    given = (5, execution["input_manifest_sha256"], launch.SOLVER)
    assert launch.check_plan(plan, record, *given)["execution_id"] == execution["id"]
    with pytest.raises(integrity.IntegrityError, match="not authorised for this plan"):
        launch.check_plan(plan + b" ", record, *given)
    another = json.dumps(json.loads(record) | {"execution_id": str(uuid.uuid4())}).encode()
    with pytest.raises(integrity.IntegrityError, match="not authorised for this plan"):
        launch.check_plan(plan, another, *given)


def test_a_new_commit_alone_does_not_end_an_authorisation(env):
    """The plan binds content. Commit and application image are only recorded."""
    execution = queued(env)
    held = claimed(env, execution)
    with env.worker() as worker:
        worker.launch(*held, Host(IMAGE, LIMITS, "d" * 40, 3, "sha256:" + "e" * 64))
    assert get(env, execution)["status"] == "LAUNCHING"


def test_superseded_after_the_claim_is_not_launched(env):
    case = new_case(env.client)
    execution = queued(env, 5, case)
    held = claimed(env, execution)
    approved(env, 0, case)
    assert get(env, execution)["status"] == "CLAIMED"  # The worker holds it.
    with env.worker() as worker, pytest.raises(Conflict, match="SUPERSEDED"):
        worker.launch(*held, HOST)
    assert get(env, execution)["status"] == "FAILED"


# Interruption and recovery


def test_live_claims_are_left_alone(env):
    execution, _ = launching(env)
    with env.worker() as worker:
        assert worker.stale() == []
        with pytest.raises(Conflict, match="not held by a silent worker"):
            worker.take_over(uuid.UUID(execution["id"]), "w2")


@pytest.mark.parametrize("stage", ["preparing", "claimed"])
def test_worker_lost_before_launch(env, stage):
    if stage == "preparing":
        execution = requested(env)
        with env.worker() as worker:
            claim = worker.claim_preparation("w1", None)
            held = (claim.id, claim.claim_token)
    else:
        execution = queued(env)
        held = claimed(env, execution)
    expire(env, execution)
    with env.worker() as worker:
        assert worker.stale() == [held[0]]
        assert worker.take_over(held[0], "w2").status == "FAILED"
        assert worker.stale() == []
    after = get(env, execution)
    assert (after["status_detail"]["code"], after["run_id"]) == ("worker_lost", None)
    # The old worker wakes up, and can neither launch nor requeue.
    with env.worker() as worker, pytest.raises(Conflict, match="does not hold"):
        worker.launch(*held, HOST)
    with env.worker() as worker:
        assert worker.claim("w3", None) is None


@pytest.mark.parametrize(
    ("left", "status", "code"),
    [
        ("nothing", "FAILED", "refused_before_launch"),
        ("approval", "FAILED", "missing_exit_record"),
        ("log", "FAILED", "missing_exit_record"),
        ("everything", "COMPLETED", "solver_exited"),
    ],
)
def test_worker_lost_after_launch(env, left, status, code):
    execution, old = launching(env)
    folder = folder_of(env, execution)
    if left != "nothing":
        root = solve(folder, 5)
        if left != "everything":
            (root / "exit.json").unlink()
        if left == "approval":
            (root / "simpleFoam.log").unlink()
    if left == "log":
        with env.worker() as worker:
            assert worker.beat(*old) == "RUNNING"
    expire(env, execution)
    with env.worker() as worker:
        claim = worker.take_over(old[0], "w2")
    held = (claim.id, claim.claim_token)
    with env.worker() as worker, pytest.raises(Conflict, match="does not hold"):
        worker.finish(*old)
    suffix = "-recovery-20261226T020000Z"
    if left == "everything":
        assess(folder, 5, suffix=suffix)
    finish(env, held, suffix=suffix)
    after = get(env, execution)
    assert (after["status"], after["status_detail"]["code"]) == (status, code)
    assert (after["run_id"] is None) == (left == "nothing")
    events = ok(env.client.get(f"/api/v1/executions/{execution['id']}/events"))["items"]
    assert "claim_taken_over" in [e["detail"].get("code") for e in events]
    with env.worker() as worker:
        assert worker.claim("w3", None) is None
    # A retry is another execution, which nobody has authorised.
    data = {"proposal_id": execution["proposal_id"]}
    retry = ok(env.client.post("/api/v1/executions", json=data), 201)
    assert retry["id"] != execution["id"]
    assert (retry["status"], retry["authorisation"]) == ("PREPARING", None)


def test_failing_early_is_harmless_to_repeat(env):
    execution = queued(env)
    held = claimed(env, execution)
    with env.worker() as worker:
        worker.fail(*held, "launch_refused", "x")
        worker.fail(*held, "launch_refused", "again")
    assert get(env, execution)["status_detail"]["message"] == "x"
    execution, held = launching(env)
    (folder_of(env, execution) / "run").mkdir()
    with env.worker() as worker, pytest.raises(Conflict, match="reads the evidence"):
        worker.fail(*held, "launch_refused", "x")


def test_commands_accept_only_fixed_steps_and_safe_values(capsys):
    held = ["--id", str(uuid.uuid4()), "--token", str(uuid.uuid4())]
    for arguments in (
        ["exec"],
        ["claim", "--worker", "x; rm"],
        ["claim", "--worker", "w", "--only", "../x"],
        ["finish", *held, "--suffix", "/../../x"],
        ["fail", *held, "--code", "COMPLETED"],
        ["launch", *held],
    ):
        with pytest.raises(SystemExit):
            command.parser().parse_args(arguments)
    capsys.readouterr()
