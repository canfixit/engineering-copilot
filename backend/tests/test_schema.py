# SPDX-License-Identifier: Apache-2.0
"""Migrations, and the rules PostgreSQL enforces even if the application has a bug."""

from types import SimpleNamespace

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app import cli
from app.main import create_app
from app.persistence.database import alembic_config, current_revision, head_revision, make_engine
from app.persistence.models import Base
from app.services.templates import sync_templates
from tests.conftest import migrate, settings_for
from tests.helpers import awaiting, decide, draft, new_case, ok

APPEND_ONLY = (
    "case_templates",
    "case_revisions",
    "simulation_runs",
    "run_events",
    "assessments",
    "artifacts",
)


def refused(environment, statement, role="app", match=None, **values):
    engine = make_engine(settings_for(environment.name, role))
    try:
        with pytest.raises(DBAPIError, match=match), engine.begin() as connection:
            connection.execute(text(statement), values)
    finally:
        engine.dispose()


def test_migrations_from_an_empty_database(empty_database, monkeypatch):
    migrate(empty_database)
    settings = settings_for(empty_database, "owner")
    engine = make_engine(settings)
    assert current_revision(engine) == head_revision()
    engine.dispose()
    migrate(empty_database)  # Repeating changes nothing.

    # The models and the migrated schema agree.
    monkeypatch.setenv("EC_DB_NAME", empty_database)
    monkeypatch.setenv("EC_DB_USER", settings.db_user)
    monkeypatch.setenv("EC_DB_PASSWORD", settings.db_password)
    command.check(alembic_config())


def test_upgrade_keeps_the_records_of_an_earlier_database(empty_database, monkeypatch):
    """From migration 0002, with imported results, decisions and an open proposal."""
    owner = settings_for(empty_database, "owner")
    monkeypatch.setenv("EC_DB_NAME", empty_database)
    monkeypatch.setenv("EC_DB_USER", owner.db_user)
    monkeypatch.setenv("EC_DB_PASSWORD", owner.db_password)
    command.upgrade(alembic_config(), "0002")
    with cli.open_session(owner) as session, session.begin():
        sync_templates(session)
    settings = settings_for(empty_database)
    cli.run_import(settings)

    def content():
        engine = make_engine(settings)
        with engine.connect() as connection:
            rows = {
                table: sorted(connection.scalars(text(f"SELECT t::text FROM {table} t")))
                for table in Base.metadata.tables
            }
        engine.dispose()
        return rows

    with TestClient(create_app(settings), base_url="http://localhost") as client:
        case = new_case(client)
        ok(decide(client, awaiting(client, case, 0)))
        ok(decide(client, awaiting(client, case, 5), "reject"))
        waiting = awaiting(client, case, 5)
        before = content()
        assert (len(before["approvals"]), len(before["simulation_runs"])) == (2, 3)
        assert client.get("/health/ready").json()["checks"]["migrations"] is False

        migrate(empty_database)
        assert content() == before
        assert client.get("/health/ready").status_code == 200
        # The new rule applies, and the open proposal can still be decided.
        insert = (
            "INSERT INTO approvals (id, proposal_id, revision_id, configuration_sha256, decision, "
            "scope, reviewer, identity_kind) SELECT gen_random_uuid(), id, proposed_revision_id, "
            f"'{waiting['proposed_revision']['configuration_sha256']}', 'approved', "
            f"'configuration', 'x', 'local_development' FROM proposals WHERE id = '{waiting['id']}'"
        )
        refused(SimpleNamespace(name=empty_database), insert, match="does not match its proposal")
        assert ok(decide(client, waiting))["status"] == "APPROVED"


def test_append_only_tables(archive):
    for table in APPEND_ONLY:
        refused(archive, f"UPDATE {table} SET created_at = now()", match="permission denied")
        refused(archive, f"DELETE FROM {table}", match="permission denied")
        # The triggers stop the schema owner too.
        refused(archive, f"UPDATE {table} SET created_at = now()", "owner", "append-only")
        refused(archive, f"DELETE FROM {table}", "owner", "append-only")
        refused(archive, f"TRUNCATE {table} CASCADE", "owner", "append-only")


def test_application_role_cannot_change_the_schema(env):
    refused(env, "CREATE TABLE extra (id int)", match="permission denied")
    refused(env, "DROP TABLE projects", match="must be owner")
    refused(env, "ALTER TABLE approvals DISABLE TRIGGER ALL", match="must be owner")


def test_approvals_are_append_only_and_bound_to_the_revision(env):
    case = new_case(env.client)
    proposal = awaiting(env.client, case)
    insert = (
        "INSERT INTO approvals (id, proposal_id, revision_id, configuration_sha256, decision, "
        "scope, reviewer, identity_kind) VALUES (gen_random_uuid(), :proposal, :revision, :hash, "
        "'approved', :scope, 'x', 'local_development')"
    )
    values = {
        "proposal": proposal["id"],
        "revision": proposal["proposed_revision_id"],
        "hash": proposal["proposed_revision"]["configuration_sha256"],
        "scope": "configuration",
    }
    refused(env, insert, match="fk_approvals_revision_id", **values | {"hash": "0" * 64})
    refused(env, insert, match="ck_approvals_scope", **values | {"scope": "execution"})
    other = awaiting(env.client, new_case(env.client))
    refused(
        env,
        insert,
        match="fk_approvals_proposal_id",
        **values | {"revision": other["proposed_revision_id"]},
    )
    ok(decide(env.client, proposal))
    refused(env, insert, match="not awaiting a decision", **values)
    refused(env, "UPDATE approvals SET comment = 'x'", "owner", "append-only")
    refused(env, "DELETE FROM approvals", "owner", "append-only")


def test_proposals_are_guarded(env):
    case = new_case(env.client)
    proposal = awaiting(env.client, case)
    update = f"UPDATE proposals SET {{}} WHERE id = '{proposal['id']}'"
    refused(env, update.format("status = 'APPROVED'"), match="no matching recorded decision")
    refused(env, update.format("status = 'DRAFT'"), match="cannot go from")
    refused(env, update.format("differences = '[]'"), match="validated proposal cannot change")
    refused(env, update.format("requested_parameters = '{}'"), "owner", "request cannot change")
    refused(env, "DELETE FROM proposals", "owner", "append-only")
    refused(
        env,
        "INSERT INTO proposals (id, case_id, status, requested_parameters) "
        "VALUES (gen_random_uuid(), :case, 'APPROVED', '{}')",
        match="must be a draft",
        case=case,
    )
    draft(env.client, case)


def test_a_new_execution_cannot_be_recorded(archive):
    """Archived results cannot be passed off as executed ones, or the other way round."""
    copy = (
        "INSERT INTO simulation_runs (id, revision_id, origin, archive_reference, status, "
        "solver_name, solver_version, exit_code, provenance) SELECT gen_random_uuid(), "
        "revision_id, :origin, :reference, :status, solver_name, solver_version, 0, '{}' "
        "FROM simulation_runs LIMIT 1"
    )
    values = {"origin": "archived", "reference": "x", "status": "COMPLETED"}
    refused(archive, copy, match="archived_only", **values | {"origin": "executed"})
    refused(archive, copy, match="archived_is_finished", **values | {"reference": None})
    refused(archive, copy, match="archived_is_finished", **values | {"status": "RUNNING"})
    refused(archive, copy, match="failed_has_reason", **values | {"status": "FAILED"})


def test_incomplete_results_cannot_be_stored_as_converged(archive):
    insert = (
        "INSERT INTO assessments (id, run_id, method_version, numerical_convergence, "
        "physical_validation_status, reasons, criteria, warnings) SELECT gen_random_uuid(), id, "
        "'test', :convergence, :validation, '[]', '{}', '[]' FROM simulation_runs LIMIT 1"
    )
    for convergence, validation, match in (
        ("converged", "not_validated", "converged_is_complete"),
        ("not_converged", "not_validated", "failure_has_reason"),
        ("converged", "validated", "physical_validation_status"),
    ):
        refused(archive, insert, match=match, convergence=convergence, validation=validation)


def test_artifact_paths_stay_relative(archive):
    insert = (
        "INSERT INTO artifacts (id, run_id, name, artifact_type, availability, storage_root, "
        "relative_path, sha256, size_bytes, content_type, provenance) SELECT gen_random_uuid(), "
        "id, 'x', 'x', 'available', 'baseline', :path, repeat('0', 64), 1, 'x', '{}' "
        "FROM simulation_runs LIMIT 1"
    )
    for path in ("/etc/passwd", "../x", "a/../../x", "a\\b", ".."):
        refused(archive, insert, match="ck_artifacts_relative_path", path=path)
