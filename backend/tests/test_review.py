# SPDX-License-Identifier: Apache-2.0
"""Attacks and failures considered in the v0.2.0 security review."""

import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError, TimeoutError

from app.adapters.storage import EvidenceStore
from app.core.errors import EvidenceError
from app.persistence.database import make_engine
from app.persistence.models import Approval, Proposal
from tests.conftest import RUNS, settings_for
from tests.helpers import awaiting, decide, draft, error, new_case, ok, parameters

INSERT_APPROVAL = text(
    "INSERT INTO approvals (id, proposal_id, revision_id, configuration_sha256, decision, scope, "
    "reviewer, identity_kind) VALUES (gen_random_uuid(), :proposal, :revision, :hash, :decision, "
    "'configuration', 'x', 'local_development')"
)


def approval_values(proposal, decision="approved"):
    return {
        "proposal": proposal["id"],
        "revision": proposal["proposed_revision_id"],
        "hash": proposal["proposed_revision"]["configuration_sha256"],
        "decision": decision,
    }


# Decisions written straight to the database


def test_superseded_proposal_cannot_gain_an_approval(env):
    case = new_case(env.client)
    old = awaiting(env.client, case, 0)
    awaiting(env.client, case, 5)
    with env.sessions() as session, pytest.raises(DBAPIError, match="not awaiting a decision"):
        session.execute(INSERT_APPROVAL, approval_values(old))


def test_approval_cannot_exist_without_its_proposal_being_decided(env):
    proposal = awaiting(env.client, new_case(env.client))
    with env.sessions() as session:
        session.execute(INSERT_APPROVAL, approval_values(proposal))
        with pytest.raises(DBAPIError, match="does not match its proposal"):
            session.commit()


def test_recorded_rejection_cannot_become_an_approval(env):
    proposal = awaiting(env.client, new_case(env.client))
    with env.sessions() as session:
        session.execute(INSERT_APPROVAL, approval_values(proposal, "rejected"))
        with pytest.raises(DBAPIError, match="no matching recorded decision"):
            session.execute(
                text("UPDATE proposals SET status = 'APPROVED' WHERE id = :id"),
                {"id": proposal["id"]},
            )


def test_application_role_privileges(env):
    """An exact list, so a new grant has to be a deliberate change here."""
    tables = "SELECT table_name, privilege_type FROM information_schema.table_privileges "
    columns = (
        "SELECT table_name, privilege_type, column_name FROM information_schema.column_privileges "
    )
    engine = make_engine(settings_for(env.name))
    with engine.connect() as connection:
        granted = set(connection.execute(text(tables + "WHERE grantee = 'ec_app'")).tuples())
        by_column = connection.execute(text(columns + "WHERE grantee = 'ec_app'")).tuples()
        # A privilege on a whole table is listed for each of its columns as well.
        narrow = {(t, p, c) for t, p, c in by_column if (t, p) not in granted}
        role = connection.execute(
            text(
                "SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles "
                "WHERE rolname = current_user"
            )
        ).one()
        temporary = connection.scalar(
            text("SELECT has_database_privilege(current_database(), 'TEMP')")
        )
    engine.dispose()
    assert not any(role)
    assert not temporary
    read_only = {"alembic_version", "case_templates", "execution_events"}
    assert {p for _, p in granted} == {"SELECT", "INSERT"}
    assert {t for t, p in granted if p == "SELECT"} - read_only == {
        t for t, p in granted if p == "INSERT"
    }
    assert narrow == {
        ("proposals", "UPDATE", "status"),
        ("proposals", "UPDATE", "base_revision_id"),
        ("proposals", "UPDATE", "proposed_revision_id"),
        ("proposals", "UPDATE", "differences"),
        ("proposals", "UPDATE", "validation"),
        ("proposals", "UPDATE", "updated_at"),
        ("idempotency_keys", "UPDATE", "response"),
        ("simulation_cases", "UPDATE", "description"),
        ("executions", "UPDATE", "status"),
        ("executions", "UPDATE", "status_detail"),
        ("executions", "UPDATE", "updated_at"),
    }


def test_worker_role_privileges(env):
    """The worker records outcomes. It cannot propose, approve, authorise or delete."""
    engine = make_engine(settings_for(env.name, "worker"))
    with engine.connect() as connection:
        tables = connection.execute(
            text(
                "SELECT table_name, privilege_type FROM information_schema.table_privileges "
                "WHERE grantee = 'ec_worker'"
            )
        )
        granted = set(tables.tuples())
        updates = connection.execute(
            text(
                "SELECT table_name, column_name FROM information_schema.column_privileges "
                "WHERE grantee = 'ec_worker' AND privilege_type NOT IN ('SELECT', 'INSERT')"
            )
        )
        updatable = set(updates.tuples())
        role = connection.execute(
            text(
                "SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles "
                "WHERE rolname = current_user"
            )
        ).one()
    engine.dispose()
    assert not any(role)
    assert {p for _, p in granted} == {"SELECT", "INSERT"}
    assert {t for t, p in granted if p == "INSERT"} == {
        "simulation_runs",
        "run_events",
        "assessments",
        "artifacts",
    }
    assert {t for t, _ in updatable} == {"executions"}
    fixed = {"id", "proposal_id", "revision_id", "configuration_sha256", "requested_by"}
    assert not fixed & {c for _, c in updatable}


@pytest.mark.parametrize("database", ["postgres", "template1"])
def test_application_role_cannot_use_other_databases(database):
    engine = make_engine(settings_for(database))
    try:
        with pytest.raises(DBAPIError, match="permission denied for database"):
            engine.connect().close()
    finally:
        engine.dispose()


# Concurrency


def together(actions):
    barrier = threading.Barrier(len(actions))

    def start(action):
        barrier.wait(timeout=10)
        return action()

    with ThreadPoolExecutor(len(actions)) as pool:
        return list(pool.map(start, actions))


@pytest.mark.parametrize("round_number", range(5))
def test_approving_while_a_newer_proposal_is_validated(env, round_number):
    case = new_case(env.client)
    old, new = awaiting(env.client, case, 0), draft(env.client, case, 5)
    approval, validation = together(
        [
            lambda: decide(env.client, old),
            lambda: env.client.post(f"/api/v1/proposals/{new['id']}/validate"),
        ]
    )
    checked = ok(validation)
    state = ok(env.client.get(f"/api/v1/proposals/{old['id']}"))["status"]
    if approval.status_code == 200:
        assert state == "APPROVED"
        assert checked["base_revision_id"] == old["proposed_revision_id"]
    else:
        error(approval, 409, "invalid_transition")
        assert state == "SUPERSEDED"
    assert checked["status"] == "AWAITING_APPROVAL"


def test_simultaneous_retries_of_one_approval(env):
    proposal = awaiting(env.client, new_case(env.client))
    data = {"configuration_sha256": proposal["proposed_revision"]["configuration_sha256"]}

    def attempt():
        return env.client.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            json=data,
            headers={"Idempotency-Key": "one-approval"},
        )

    responses = together([attempt] * 6)
    assert {r.status_code for r in responses} == {200}
    assert len({r.text for r in responses}) == 1
    assert sorted("Idempotency-Replayed" in r.headers for r in responses) == [False] + [True] * 5
    with env.sessions() as session:
        assert session.scalar(select(func.count()).select_from(Approval)) == 1


# Approval reuse


def test_approval_of_one_configuration_does_not_carry_over(client):
    case = new_case(client)
    zero = awaiting(client, case, 0)
    ok(decide(client, zero))
    five = awaiting(client, case, 5)
    reused = decide(
        client, five, configuration_sha256=zero["proposed_revision"]["configuration_sha256"]
    )
    error(reused, 409, "configuration_hash_mismatch")
    # The identical configuration in another case needs its own decision too.
    other = awaiting(client, new_case(client), 0)
    assert (
        other["proposed_revision"]["configuration_sha256"]
        == zero["proposed_revision"]["configuration_sha256"]
    )
    assert (other["status"], other["decision"]) == ("AWAITING_APPROVAL", None)


# Evidence


def test_link_loop_and_directory_are_not_evidence(tmp_path):
    (tmp_path / "loop").symlink_to(tmp_path / "loop")
    (tmp_path / "folder").mkdir()
    store = EvidenceStore({"root": tmp_path})
    for name in ("loop", "loop/file", "folder", "folder/missing", "x" * 5000):
        with pytest.raises(EvidenceError):
            store.read("root", name, "0" * 64)


def test_link_inside_the_root_still_needs_the_right_content(tmp_path):
    (tmp_path / "a").write_text("a")
    (tmp_path / "b").symlink_to(tmp_path / "a")
    with pytest.raises(EvidenceError, match="modified"):
        EvidenceStore({"root": tmp_path}).read("root", "b", "0" * 64)


def test_comparison_is_withheld_when_evidence_is_a_link_loop(archive, tmp_path):
    (tmp_path / "data").mkdir()
    for angle in (0, 5):
        path = tmp_path / f"data/history-{angle}.csv"
        path.symlink_to(path)
    archive.app.state.store = EvidenceStore({"baseline": tmp_path, "examples": tmp_path})
    result = ok(
        archive.client.post(
            "/api/v1/comparisons",
            json={"reference_run_id": RUNS["aoa0"], "other_run_id": RUNS["aoa5"]},
        )
    )
    assert (result["status"], result["differences"]) == ("withheld", None)


# HTTP


@pytest.mark.parametrize("content_type", ["text/plain", "application/x-www-form-urlencoded", None])
def test_other_websites_cannot_post_without_a_preflight(env, content_type):
    """Browsers send these content types across origins without asking the server first."""
    body = json.dumps({"case_id": new_case(env.client), "parameters": parameters()}).encode()
    headers = {"Origin": "https://attacker.example"}
    if content_type:
        headers["Content-Type"] = content_type
    response = env.client.post("/api/v1/proposals", content=body, headers=headers)
    error(response, 403, "cross_origin_refused")
    with env.sessions() as session:
        assert session.scalar(select(func.count()).select_from(Proposal)) == 0


def test_no_cross_origin_access_is_granted(client):
    headers = {
        "Origin": "https://attacker.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    }
    response = client.options("/api/v1/projects", headers=headers)
    assert response.status_code == 405
    assert not [h for h in response.headers if h.startswith("access-control")]


@pytest.mark.parametrize(
    "body",
    [
        b"[" * 60_000,
        b'{"name": "\xff"}',
        b'{"name": "\\ud800"}',
        b'{"name": ' + b"9" * 5000 + b"}",
        b"null",
        b"",
    ],
)
def test_hostile_bodies_get_a_client_error(client, body):
    response = client.post(
        "/api/v1/projects", content=body, headers={"Content-Type": "application/json"}
    )
    assert response.status_code in (400, 422), response.text
    assert set(response.json()) == {"error"}
    assert "Traceback" not in response.text


def test_text_is_stored_as_data(client):
    name = "'; DROP TABLE projects; -- <script>"
    project = ok(client.post("/api/v1/projects", json={"name": name}), 201)
    assert ok(client.get(f"/api/v1/projects/{project['id']}"))["name"] == name


def test_exhausted_connection_pool_is_reported_as_busy(env, monkeypatch):
    def busy(*_):
        raise TimeoutError("QueuePool limit of size 5")

    monkeypatch.setattr("app.services.workflow.create_project", busy)
    response = env.client.post("/api/v1/projects", json={"name": "x"})
    error(response, 503, "database_unavailable")
    assert "QueuePool" not in response.text
