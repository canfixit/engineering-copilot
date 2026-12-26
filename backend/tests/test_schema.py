# SPDX-License-Identifier: Apache-2.0
"""Migrations, and the rules PostgreSQL enforces even if the application has a bug."""

from pathlib import Path

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app import cli
from app.main import create_app
from app.persistence.database import alembic_config, current_revision, head_revision, make_engine
from tests.conftest import RUNS, admin, migrate, settings_for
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


def existing_columns(settings):
    """The tables and columns there are now, so that later ones can be ignored."""
    engine = make_engine(settings)
    with engine.connect() as connection:
        found = connection.execute(
            text(
                "SELECT table_name, string_agg(quote_ident(column_name), ', ' ORDER BY "
                "ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name <> 'alembic_version' GROUP BY table_name"
            )
        ).all()
    engine.dispose()
    return dict(map(tuple, found))


def rows_of(settings, columns):
    engine = make_engine(settings)
    with engine.connect() as connection:
        rows = {
            table: sorted(connection.scalars(text(f"SELECT (ROW({names}))::text FROM {table}")))
            for table, names in columns.items()
        }
    engine.dispose()
    return rows


def test_upgrade_from_the_v0_2_0_release(empty_database):
    """A database written by that release, with imported results and an open proposal."""
    admin((Path(__file__).parent / "data/v0.2.0.sql").read_text(), empty_database)
    settings = settings_for(empty_database)
    columns = existing_columns(settings)
    before = rows_of(settings, columns)
    assert (len(before["approvals"]), len(before["simulation_runs"])) == (2, 3)

    with TestClient(create_app(settings), base_url="http://localhost") as client:
        assert client.get("/health/ready").json()["checks"]["migrations"] is False
        migrate(empty_database)
        assert rows_of(settings, columns) == before
        assert client.get("/health/ready").json()["checks"]["migrations"] is True

        # The archive is still what this version would import, record for record.
        cli.run_import(settings)
        assert rows_of(settings, columns) == before
        runs = ok(client.get("/api/v1/runs"))["items"]
        assert {(r["origin"], r["execution_id"]) for r in runs} == {("archived", None)}
        zero, five = (RUNS[name] for name in ("aoa0", "aoa5"))
        pair = {"reference_run_id": zero, "other_run_id": five}
        assert ok(client.post("/api/v1/comparisons", json=pair))["status"] == "compared"

        # An approval from before the upgrade can be used, and the open proposal decided.
        proposals = ok(client.get("/api/v1/proposals"))["items"]
        by_status = {p["status"]: p for p in proposals}
        data = {"proposal_id": by_status["APPROVED"]["id"]}
        execution = ok(client.post("/api/v1/executions", json=data), 201)
        assert execution["status"] == "PREPARING"
        assert ok(decide(client, by_status["AWAITING_APPROVAL"]))["status"] == "APPROVED"
        after = ok(client.get(f"/api/v1/executions/{execution['id']}"))
        assert after["status_detail"]["code"] == "configuration_superseded"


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


def test_a_new_execution_cannot_be_recorded_by_the_api(archive):
    """Archived results cannot be passed off as executed ones, or the other way round."""
    copy = (
        "INSERT INTO simulation_runs (id, revision_id, origin, archive_reference, status, "
        "solver_name, solver_version, exit_code, provenance) SELECT gen_random_uuid(), "
        "revision_id, :origin, :reference, :status, solver_name, solver_version, 0, '{}' "
        "FROM simulation_runs LIMIT 1"
    )
    values = {"origin": "archived", "reference": "x", "status": "COMPLETED"}
    for origin in ("executed", "synthetic"):
        refused(archive, copy, match="cannot record a run", **values | {"origin": origin})
        # Nor by the worker, without an execution that it is running.
        new = values | {"origin": origin}
        refused(archive, copy, "worker", "does not match a running execution", **new)
    refused(archive, copy, "worker", "cannot record a run", **values)
    refused(archive, copy, match="origin_link", **values | {"reference": None})
    refused(archive, copy, match="is_finished", **values | {"status": "RUNNING"})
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
