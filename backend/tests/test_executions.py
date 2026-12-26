# SPDX-License-Identifier: Apache-2.0
"""Requesting, planning, authorising, queueing and cancelling. Everything before launch."""

import hashlib
import json
import uuid

import pytest
from simulation import launch
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.domain.execution import Host
from app.services import worker as worker_module
from tests.executions import (
    HOST,
    IMAGE,
    LIMITS,
    act,
    approved,
    authorised,
    claimed,
    folder_of,
    get,
    planned,
    prepare,
    queued,
    requested,
    write_json,
)
from tests.helpers import awaiting, decide, draft, error, new_case, ok


def test_steps_before_launch(env):
    execution = requested(env)
    assert (execution["status"], execution["plan_sha256"]) == ("PREPARING", None)
    error(env.client.get(f"/api/v1/executions/{execution['id']}/plan"), 404, "plan_not_ready")

    folder = folder_of(env, execution)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", None)
        prepare(folder)
        written = worker.plan(claim.id, claim.claim_token, HOST)
    execution = get(env, execution)
    assert execution["status"] == "AWAITING_EXECUTION_APPROVAL"
    assert (execution["worker"], execution["authorisation"]) == (None, None)
    (folder / "plan.json").write_bytes(written)

    shown = ok(env.client.get(f"/api/v1/executions/{execution['id']}/plan"))
    assert hashlib.sha256(written).hexdigest() == shown["plan_sha256"] == execution["plan_sha256"]
    plan = shown["plan"]
    assert plan == json.loads(written)
    assert plan["execution_id"] == execution["id"]
    assert plan["result_origin"] == "executed"
    assert plan["command"] == {
        "launcher": "scripts/run-case.sh",
        "container": [
            *("python", "-m", "simulation.run", "5"),
            *("--plan", "/plan.json", "--authorisation", "/authorisation.json"),
        ],
        "solver": ["/usr/bin/simpleFoam"],
        "limits": LIMITS,
    }
    assert plan["configuration"]["sha256"] == execution["configuration_sha256"]
    assert plan["configuration"]["approval_id"] == execution["configuration_approval_id"]
    assert plan["inputs"]["manifest_sha256"] == execution["input_manifest_sha256"]
    assert plan["mesh"]["sha256"] == execution["mesh_sha256"]
    assert plan["image"] == IMAGE == execution["environment_image"]
    assert plan["solver"]["version"] == "OpenFOAM v1912 patch 200626"
    assert plan["code"]["sha256"] == launch.code_sha256()
    assert "RUN 5" in plan["still_required"]

    digest = execution["plan_sha256"]
    execution = ok(act(env, execution, "authorise", plan_sha256=digest, comment="ok"))
    decision = execution["authorisation"]
    assert execution["status"] == "AUTHORISED"
    assert (decision["scope"], decision["plan_sha256"]) == ("execution", digest)
    assert (decision["reviewer"], decision["identity_kind"]) == (
        "test-reviewer",
        "local_development",
    )
    assert ok(act(env, execution, "queue"))["status"] == "QUEUED"
    events = ok(env.client.get(f"/api/v1/executions/{execution['id']}/events"))["items"]
    assert [(e["to_status"], e["actor"]) for e in events] == [
        ("PREPARING", "ec_app"),
        ("AWAITING_EXECUTION_APPROVAL", "ec_worker"),
        ("AUTHORISED", "ec_app"),
        ("QUEUED", "ec_app"),
    ]
    assert [e["sequence"] for e in events] == [1, 2, 3, 4]
    assert get(env, execution)["run_id"] is None


def test_only_an_approved_configuration_can_be_requested(env):
    def refuse(proposal):
        data = {"proposal_id": proposal["id"]}
        error(env.client.post("/api/v1/executions", json=data), 409, "configuration_not_approved")

    case = new_case(env.client)
    refuse(draft(env.client, case))
    waiting = awaiting(env.client, case)
    refuse(waiting)
    refuse(ok(decide(env.client, waiting, "reject")))
    invalid = draft(env.client, case, 7)
    refuse(ok(env.client.post(f"/api/v1/proposals/{invalid['id']}/validate")))
    old = approved(env, 0, case)
    approved(env, 5, case)
    refuse(old)
    missing = {"proposal_id": str(uuid.uuid4())}
    error(env.client.post("/api/v1/executions", json=missing), 404, "not_found")


def test_duplicate_submission(env):
    proposal = approved(env)
    data, headers = {"proposal_id": proposal["id"]}, {"Idempotency-Key": "request-0001"}
    first = env.client.post("/api/v1/executions", json=data, headers=headers)
    again = env.client.post("/api/v1/executions", json=data, headers=headers)
    assert ok(first, 201) == ok(again, 201)
    assert again.headers["Idempotency-Replayed"] == "true"
    found = error(env.client.post("/api/v1/executions", json=data), 409, "execution_exists")
    assert found["details"] == [{"execution_id": first.json()["id"]}]
    ok(act(env, first.json(), "cancel"))
    second = ok(env.client.post("/api/v1/executions", json=data), 201)
    assert second["id"] != first.json()["id"]


def test_authorisation_needs_the_exact_plan(env):
    execution = planned(env)
    for wrong in ("0" * 64, execution["input_manifest_sha256"], execution["configuration_sha256"]):
        error(act(env, execution, "authorise", plan_sha256=wrong), 409, "plan_hash_mismatch")
    error(act(env, execution, "authorise"), 422, "invalid_request")
    error(act(env, execution, "queue"), 409, "invalid_transition")
    assert get(env, execution)["status"] == "AWAITING_EXECUTION_APPROVAL"


def test_a_decision_is_final_and_bound_to_one_execution(env):
    case = new_case(env.client)
    first = planned(env, case=case)
    digest = first["plan_sha256"]
    assert ok(act(env, first, "reject", plan_sha256=digest))["status"] == "REJECTED"
    error(act(env, first, "authorise", plan_sha256=digest), 409, "invalid_transition")
    error(act(env, first, "queue"), 409, "invalid_transition")

    # The same configuration again gets another plan, so no decision carries over.
    data = {"proposal_id": first["proposal_id"]}
    second = ok(env.client.post("/api/v1/executions", json=data), 201)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", None)
        prepare(folder_of(env, second))
        assert worker.plan(claim.id, claim.claim_token, HOST)
    second = get(env, second)
    assert second["input_manifest_sha256"] == first["input_manifest_sha256"]
    assert second["plan_sha256"] != digest
    error(act(env, second, "authorise", plan_sha256=digest), 409, "plan_hash_mismatch")


def test_superseding_the_configuration_cancels_waiting_executions(env):
    for reach in (requested, planned, authorised, queued):
        case = new_case(env.client)
        execution = reach(env, 5, case)
        approved(env, 0, case)
        after = get(env, execution)
        assert after["status"] == "CANCELLED"
        assert after["status_detail"]["code"] == "configuration_superseded"
        error(act(env, execution, "queue"), 409, "invalid_transition")
        with env.worker() as worker:
            assert worker.claim("w1", None) is None


def test_cancellation_ends_when_a_worker_claims(env):
    for reach in (requested, planned, authorised, queued):
        execution = reach(env)
        cancelled = ok(act(env, execution, "cancel", comment="not needed"))
        assert cancelled["status"] == "CANCELLED"
        assert cancelled["status_detail"]["message"] == "not needed"
        error(act(env, execution, "cancel"), 409, "invalid_transition")
    execution = queued(env)
    claimed(env, execution)
    error(act(env, execution, "cancel"), 409, "execution_in_progress")


def test_cancelling_during_preparation_discards_the_plan(env):
    execution = requested(env)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", None)
    ok(act(env, execution, "cancel"))
    prepare(folder_of(env, execution))
    with env.worker() as worker, pytest.raises(Exception, match="does not hold"):
        worker.plan(claim.id, claim.claim_token, HOST)
    assert get(env, execution)["plan_sha256"] is None


@pytest.mark.parametrize(
    "name", ["input", "extra input", "extra file", "link", "mesh", "check", "image", "cells"]
)
def test_bad_preparation_gets_no_plan(env, name):
    execution = requested(env)
    folder = folder_of(env, execution)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", None)
        root = prepare(folder)
        host = HOST
        if name == "input":
            (root / "aoa5/0/U").write_text("changed")
        elif name == "extra input":
            (root / "aoa5/system/extra").write_text("x")
        elif name == "extra file":
            (root / "run-me.sh").write_text("x")
        elif name == "link":
            (root / "aoa5/system/link").symlink_to("/etc/passwd")
        elif name == "mesh":
            (root / "aoa5/constant/polyMesh/points").unlink()
        elif name == "check":
            (root / "aoa0/checkMesh.log").write_text("Failed 1 mesh checks.")
        elif name == "image":
            host = Host("sha256:" + "d" * 64, LIMITS)
        elif name == "cells":
            write_json(root / "mesh-quality.json", {"passed": False, "cells": 1})
        assert worker.plan(claim.id, claim.claim_token, host) is None
    after = get(env, execution)
    assert after["status"] == "FAILED"
    assert after["status_detail"]["code"] == "preparation_failed"


def test_consistent_inputs_that_were_not_approved_get_no_plan(env):
    """A case whose own manifest matches is still refused if a reviewer never saw it."""
    execution = requested(env)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", None)
        root = prepare(folder_of(env, execution))
        path = root / "aoa5/system/fvSolution"
        path.write_text(path.read_text() + "// edited\n")
        manifest = json.loads((root / "manifest.json").read_text())
        manifest["sha256"]["aoa5"]["system/fvSolution"] = hashlib.sha256(
            path.read_bytes()
        ).hexdigest()
        write_json(root / "manifest.json", manifest)
        assert worker.plan(claim.id, claim.claim_token, HOST) is None
    assert "not the approved ones" in get(env, execution)["status_detail"]["message"]


def test_stub_solver_is_labelled_before_anyone_decides(env):
    execution = planned(env, genuine=False)
    assert execution["result_origin"] == "synthetic"
    plan = ok(env.client.get(f"/api/v1/executions/{execution['id']}/plan"))["plan"]
    assert plan["result_statement"].startswith("TEST DATA")


@pytest.mark.parametrize(
    "facts",
    [
        {"image": "engineering-copilot/openfoam:1912"},
        {"limits": "--privileged"},
        {"limits": "--memory=4g; rm -rf /"},
        {"commit": "HEAD"},
        {"application_image": "api:dev"},
    ],
)
def test_host_facts_are_checked(facts):
    with pytest.raises(ValueError, match="unusable host facts"):
        Host(**{"image": IMAGE, "limits": LIMITS} | facts)


# Rules that hold in the database, whatever the application does


def refused(env, role, statement, match, **values):
    from tests.test_schema import refused as run

    run(env, statement, role, match, **values)


def test_each_role_can_make_only_its_own_changes(env):
    waiting = queued(env)
    move = "UPDATE executions SET status = '{}' WHERE id = '" + waiting["id"] + "'"
    refused(env, "app", move.format("CLAIMED"), "held_has_claim|cannot take an execution")
    refused(env, "app", move.format("RUNNING"), "held_has_claim|cannot take an execution")
    refused(env, "app", move.format("COMPLETED"), "cannot take an execution")
    refused(env, "app", "UPDATE executions SET claim_token = gen_random_uuid()", "denied")
    refused(env, "app", "UPDATE executions SET plan = '{}'", "denied")
    execution = planned(env)
    move = "UPDATE executions SET status = '{}' WHERE id = '" + execution["id"] + "'"
    refused(env, "worker", move.format("AUTHORISED"), "cannot take an execution")
    refused(env, "worker", move.format("CANCELLED"), "cannot take an execution|has_reason")
    refused(env, "app", move.format("AUTHORISED"), "not authorised")
    refused(env, "app", move.format("REJECTED"), "no recorded rejection")
    refused(env, "owner", move.format("AUTHORISED"), "cannot take an execution")
    for table in ("approvals", "execution_authorisations", "execution_events", "executions"):
        refused(env, "worker", f"INSERT INTO {table} DEFAULT VALUES", "permission denied")
    for table in ("proposals", "simulation_runs", "approvals"):
        refused(env, "worker", f"UPDATE {table} SET created_at = now()", "permission denied")
        refused(env, "worker", f"DELETE FROM {table}", "permission denied")
    refused(env, "app", "INSERT INTO execution_events DEFAULT VALUES", "permission denied")


def test_plans_identities_and_history_cannot_change(env):
    execution = authorised(env)
    where = f" WHERE id = '{execution['id']}'"
    for change in ("plan = '{}'", f"plan_sha256 = '{'0' * 64}'", "origin = 'synthetic'"):
        refused(env, "worker", f"UPDATE executions SET {change}{where}", "plan cannot change|fk_")
    refused(
        env, "owner", f"UPDATE executions SET requested_by = 'x'{where}", "is for cannot change"
    )
    refused(env, "worker", f"UPDATE executions SET heartbeat_at = now(){where}", "cannot change")
    refused(env, "owner", "DELETE FROM executions", "append-only")
    for table in ("execution_authorisations", "execution_events"):
        refused(env, "owner", f"DELETE FROM {table}", "append-only")
        refused(env, "owner", f"TRUNCATE {table}", "append-only")
    refused(env, "owner", "UPDATE execution_events SET actor = 'x'", "append-only")


INSERT_AUTHORISATION = (
    "INSERT INTO execution_authorisations (id, execution_id, plan_sha256, decision, scope, "
    "reviewer, identity_kind) VALUES (gen_random_uuid(), :execution, :plan, :decision, :scope, "
    "'x', 'local_development')"
)


def test_authorisations_written_directly(env):
    execution = planned(env)
    values = {
        "execution": execution["id"],
        "plan": execution["plan_sha256"],
        "decision": "approved",
        "scope": "execution",
    }
    other = planned(env)
    refused(env, "app", INSERT_AUTHORISATION, "fk_", **values | {"plan": other["plan_sha256"]})
    refused(env, "app", INSERT_AUTHORISATION, "scope", **values | {"scope": "configuration"})
    refused(env, "app", INSERT_AUTHORISATION, "does not match its execution", **values)
    ok(act(env, execution, "authorise", plan_sha256=execution["plan_sha256"]))
    refused(env, "app", INSERT_AUTHORISATION, "not awaiting a decision", **values)


def test_a_new_execution_starts_at_the_beginning(env):
    source = approved(env)
    insert = (
        "INSERT INTO executions (id, proposal_id, revision_id, configuration_sha256, "
        "configuration_approval_id, requested_by, identity_kind, status) SELECT "
        "gen_random_uuid(), p.id, p.proposed_revision_id, a.configuration_sha256, a.id, 'x', "
        "'local_development', :status FROM proposals p JOIN approvals a ON a.proposal_id = p.id "
        "WHERE p.id = :id"
    )
    refused(env, "app", insert, "start at the beginning", id=source["id"], status="QUEUED")
    approved(env, 0, source["case_id"])  # Now the first one is superseded.
    refused(env, "app", insert, "not approved", id=source["id"], status="PREPARING")


def test_claim_is_refused_by_the_database_after_supersession(env, monkeypatch):
    """Even if the application skipped every check of its own."""
    case = new_case(env.client)
    execution = queued(env, 5, case)
    monkeypatch.setattr("app.services.workflow._cancel_executions", lambda *_: None)
    approved(env, 0, case)
    assert get(env, execution)["status"] == "QUEUED"
    monkeypatch.setattr(worker_module.Worker, "_require_authorised", lambda *_: None)
    with env.worker() as worker, pytest.raises(DBAPIError, match="not authorised"):
        worker.claim("w1", None)
    with env.sessions() as session:
        status = session.scalar(text("SELECT status FROM executions"))
    assert status == "QUEUED"


def test_execution_filters(env):
    execution = planned(env)
    listing = "/api/v1/executions?"
    for query, total in (
        ("status=AWAITING_EXECUTION_APPROVAL", 1),
        ("status=QUEUED", 0),
        (f"proposal_id={execution['proposal_id']}", 1),
        (f"case_id={uuid.uuid4()}", 0),
    ):
        assert ok(env.client.get(listing + query))["total"] == total
    error(env.client.get(listing + "status=X"), 422, "invalid_request")
    empty = ok(env.client.get(f"/api/v1/executions/{execution['id']}/artifacts"))
    assert empty["total"] == 0
    error(env.client.get(f"/api/v1/executions/{execution['id']}/assessment"), 404, "not_assessed")
