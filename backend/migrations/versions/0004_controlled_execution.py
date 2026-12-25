# SPDX-License-Identifier: Apache-2.0
"""Controlled solver execution

Adds executions, their authorisations and their events, and lets the worker record runs.
Rows that exist already are not changed. simulation_runs stays append-only: a run is
written once, when its solver has ended.

The guards decide by session_user, the role that logged in, because they run with the
schema owner's rights to read and lock rows that the caller may not.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-26
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

JSONB = postgresql.JSONB(none_as_null=True, astext_type=sa.Text())
NOW = sa.text("now()")
DEFINER = "SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp"

WORKER_ROLE_EXISTS = """
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ec_worker') THEN
        RAISE EXCEPTION 'The ec_worker role is missing. Run scripts/app.sh up, which creates it.';
    END IF;
END $$
"""

# How long a worker may be silent before its claim can be taken over.
CLAIM_EXPIRED = """
CREATE FUNCTION claim_expired(heartbeat timestamptz) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT heartbeat < clock_timestamp() - interval '120 seconds' $$
"""

# FOR SHARE makes a concurrent decision that supersedes the proposal wait, or be seen.
CONFIGURATION_APPROVED = """
CREATE FUNCTION configuration_approved(proposal uuid, approval uuid) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM proposals p WHERE p.id = proposal AND p.status = 'APPROVED' FOR SHARE;
    RETURN FOUND AND EXISTS (
        SELECT 1 FROM approvals a WHERE a.id = approval AND a.proposal_id = proposal
        AND a.scope = 'configuration' AND a.decision = 'approved');
END $$
"""

GUARD_NEW_EXECUTION = f"""
CREATE FUNCTION guard_new_execution() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
BEGIN
    IF NEW.status <> 'PREPARING' OR NEW.plan IS NOT NULL OR NEW.claim_token IS NOT NULL
       OR NEW.status_detail IS NOT NULL THEN
        RAISE EXCEPTION 'A new execution must start at the beginning'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT configuration_approved(NEW.proposal_id, NEW.configuration_approval_id) THEN
        RAISE EXCEPTION 'The configuration is not approved' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""

GUARD_EXECUTION = f"""
CREATE FUNCTION guard_execution() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
DECLARE
    planned boolean := OLD.status = 'PREPARING' AND NEW.status = 'AWAITING_EXECUTION_APPROVAL';
    claimed boolean := NEW.claim_token IS DISTINCT FROM OLD.claim_token;
    outcome text;
BEGIN
    IF (NEW.id, NEW.proposal_id, NEW.revision_id, NEW.configuration_sha256,
        NEW.configuration_approval_id, NEW.requested_by, NEW.identity_kind, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.proposal_id, OLD.revision_id, OLD.configuration_sha256,
        OLD.configuration_approval_id, OLD.requested_by, OLD.identity_kind, OLD.created_at) THEN
        RAISE EXCEPTION 'What an execution is for cannot change'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT planned AND (NEW.origin, NEW.plan, NEW.plan_sha256, NEW.input_manifest_sha256,
        NEW.mesh_sha256, NEW.environment_image, NEW.solver_name, NEW.solver_version)
       IS DISTINCT FROM (OLD.origin, OLD.plan, OLD.plan_sha256, OLD.input_manifest_sha256,
        OLD.mesh_sha256, OLD.environment_image, OLD.solver_name, OLD.solver_version) THEN
        RAISE EXCEPTION 'An execution plan cannot change' USING ERRCODE = 'restrict_violation';
    END IF;

    IF NEW.status = OLD.status THEN
        -- A claim on a preparation, a heartbeat, or a takeover of a silent worker.
        IF session_user <> 'ec_worker'
           OR NEW.status NOT IN ('PREPARING', 'CLAIMED', 'LAUNCHING', 'RUNNING')
           OR NEW.claim_token IS NULL
           OR NEW.status_detail IS DISTINCT FROM OLD.status_detail THEN
            RAISE EXCEPTION 'This execution cannot change' USING ERRCODE = 'restrict_violation';
        END IF;
        IF claimed AND OLD.claim_token IS NOT NULL AND NOT claim_expired(OLD.heartbeat_at) THEN
            RAISE EXCEPTION 'Another worker holds this execution'
                USING ERRCODE = 'restrict_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NOT (
        session_user = 'ec_app' AND (OLD.status, NEW.status) IN (
            ('PREPARING', 'CANCELLED'),
            ('AWAITING_EXECUTION_APPROVAL', 'AUTHORISED'),
            ('AWAITING_EXECUTION_APPROVAL', 'REJECTED'),
            ('AWAITING_EXECUTION_APPROVAL', 'CANCELLED'),
            ('AUTHORISED', 'QUEUED'), ('AUTHORISED', 'CANCELLED'),
            ('QUEUED', 'CANCELLED'))
        OR session_user = 'ec_worker' AND (OLD.status, NEW.status) IN (
            ('PREPARING', 'AWAITING_EXECUTION_APPROVAL'), ('PREPARING', 'FAILED'),
            ('QUEUED', 'CLAIMED'), ('QUEUED', 'FAILED'),
            ('CLAIMED', 'LAUNCHING'), ('CLAIMED', 'FAILED'),
            ('LAUNCHING', 'RUNNING'), ('LAUNCHING', 'CANCELLED'), ('LAUNCHING', 'FAILED'),
            ('RUNNING', 'COMPLETED'), ('RUNNING', 'FAILED'))) THEN
        RAISE EXCEPTION '% cannot take an execution from % to %',
            session_user, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
    END IF;
    IF claimed AND NOT ((OLD.status, NEW.status) = ('QUEUED', 'CLAIMED')
                        OR planned AND NEW.claim_token IS NULL) THEN
        RAISE EXCEPTION 'A claim cannot change here' USING ERRCODE = 'restrict_violation';
    END IF;
    IF planned AND OLD.claim_token IS NULL THEN
        RAISE EXCEPTION 'Only a claimed preparation can be planned'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF NEW.status IN ('AUTHORISED', 'QUEUED', 'CLAIMED', 'LAUNCHING') AND NOT (
        configuration_approved(NEW.proposal_id, NEW.configuration_approval_id)
        AND EXISTS (SELECT 1 FROM execution_authorisations a WHERE a.execution_id = NEW.id
                    AND a.plan_sha256 = NEW.plan_sha256 AND a.decision = 'approved')) THEN
        RAISE EXCEPTION 'The execution is not authorised for an approved configuration'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REJECTED' AND NOT EXISTS (
        SELECT 1 FROM execution_authorisations a
        WHERE a.execution_id = NEW.id AND a.decision = 'rejected') THEN
        RAISE EXCEPTION 'The execution has no recorded rejection'
            USING ERRCODE = 'restrict_violation';
    END IF;
    -- A launched solver always leaves a run, and the two must agree.
    IF OLD.status = 'RUNNING' THEN
        SELECT r.status INTO outcome FROM simulation_runs r WHERE r.execution_id = NEW.id;
        IF outcome IS NULL OR (outcome = 'COMPLETED') <> (NEW.status = 'COMPLETED') THEN
            RAISE EXCEPTION 'The execution and its recorded run disagree'
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$
"""

# The owner's rights are what lets this write a table that nobody else can.
LOG_EXECUTION_EVENT = f"""
CREATE FUNCTION log_execution_event() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
DECLARE previous text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.status = OLD.status AND (OLD.claim_token IS NULL
                                        OR NEW.claim_token = OLD.claim_token) THEN
            RETURN NULL;  -- A heartbeat, or a first claim on a preparation.
        END IF;
        previous := OLD.status;  -- The same status twice in a row records a takeover.
    END IF;
    INSERT INTO execution_events
        (execution_id, sequence, from_status, to_status, actor, worker, detail, occurred_at)
    SELECT NEW.id, 1 + count(*), previous, NEW.status, session_user, NEW.worker,
           CASE WHEN NEW.status = previous THEN '{{"code": "claim_taken_over"}}'::jsonb
                ELSE coalesce(NEW.status_detail, '{{}}'::jsonb) END, clock_timestamp()
    FROM execution_events WHERE execution_id = NEW.id;
    RETURN NULL;
END $$
"""

GUARD_NEW_AUTHORISATION = f"""
CREATE FUNCTION guard_new_authorisation() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM executions e WHERE e.id = NEW.execution_id
                   AND e.status = 'AWAITING_EXECUTION_APPROVAL') THEN
        RAISE EXCEPTION 'Execution is not awaiting a decision'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""

CHECK_AUTHORISATION_APPLIED = f"""
CREATE FUNCTION check_authorisation_applied() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM executions e WHERE e.id = NEW.execution_id
        AND e.status <> 'AWAITING_EXECUTION_APPROVAL'
        AND (e.status = 'REJECTED') = (NEW.decision = 'rejected')) THEN
        RAISE EXCEPTION 'Decision does not match its execution'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NULL;
END $$
"""

GUARD_NEW_RUN = f"""
CREATE FUNCTION guard_new_run() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
BEGIN
    IF (NEW.origin = 'archived') = (session_user = 'ec_worker') THEN
        RAISE EXCEPTION '% cannot record a run with the origin %', session_user, NEW.origin
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.origin <> 'archived' AND NOT EXISTS (
        SELECT 1 FROM executions e WHERE e.id = NEW.execution_id AND e.status = 'RUNNING'
        AND (e.revision_id, e.origin, e.environment_image, e.input_manifest_sha256,
             e.solver_name, e.solver_version)
          = (NEW.revision_id, NEW.origin, NEW.environment_image, NEW.input_manifest_sha256,
             NEW.solver_name, NEW.solver_version)) THEN
        RAISE EXCEPTION 'The run does not match a running execution'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""

# Evidence belongs to whoever recorded the run, and only while its execution is open.
GUARD_NEW_EVIDENCE = f"""
CREATE FUNCTION guard_new_evidence() RETURNS trigger LANGUAGE plpgsql {DEFINER} AS $$
DECLARE owner uuid; status text;
BEGIN
    SELECT e.id, e.status INTO owner, status
    FROM simulation_runs r LEFT JOIN executions e ON e.id = r.execution_id WHERE r.id = NEW.run_id;
    IF (owner IS NULL) = (session_user = 'ec_worker') OR status <> 'RUNNING' THEN
        RAISE EXCEPTION '% cannot add evidence to this run', session_user
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF TG_TABLE_NAME = 'artifacts' THEN
        IF NEW.storage_root IS NOT NULL AND ((NEW.storage_root = 'executions') <> (owner IS NOT NULL)
           OR owner IS NOT NULL AND NOT starts_with(NEW.relative_path, owner || '/')) THEN
            RAISE EXCEPTION 'Evidence must come from the run''s own directory'
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$
"""


def upgrade() -> None:
    op.execute(WORKER_ROLE_EXISTS)
    op.create_table(
        "executions",
        sa.Column("proposal_id", sa.UUID(), nullable=False),
        sa.Column("revision_id", sa.UUID(), nullable=False),
        sa.Column("configuration_sha256", sa.String(length=64), nullable=False),
        sa.Column("configuration_approval_id", sa.UUID(), nullable=False),
        sa.Column("requested_by", sa.String(length=200), nullable=False),
        sa.Column("identity_kind", sa.String(length=30), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("status_detail", JSONB, nullable=True),
        sa.Column("origin", sa.String(length=20), nullable=True),
        sa.Column("plan", JSONB, nullable=True),
        sa.Column("plan_sha256", sa.String(length=64), nullable=True),
        sa.Column("input_manifest_sha256", sa.String(length=64), nullable=True),
        sa.Column("mesh_sha256", sa.String(length=64), nullable=True),
        sa.Column("environment_image", sa.String(length=200), nullable=True),
        sa.Column("solver_name", sa.String(length=100), nullable=True),
        sa.Column("solver_version", sa.String(length=200), nullable=True),
        sa.Column("worker", sa.String(length=100), nullable=True),
        sa.Column("claim_token", sa.UUID(), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint(
            "status IN ('PREPARING', 'AWAITING_EXECUTION_APPROVAL', 'AUTHORISED', 'REJECTED', 'QUEUED', 'CLAIMED', 'LAUNCHING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')",
            name=op.f("ck_executions_status"),
        ),
        sa.CheckConstraint(
            "origin IN ('executed', 'synthetic')", name=op.f("ck_executions_origin")
        ),
        sa.CheckConstraint(
            "identity_kind IN ('local_development')", name=op.f("ck_executions_identity_kind")
        ),
        sa.CheckConstraint(
            "num_nulls(plan, plan_sha256, input_manifest_sha256, mesh_sha256, environment_image, solver_name, solver_version, origin) IN (0, 8)",
            name=op.f("ck_executions_plan_is_complete"),
        ),
        sa.CheckConstraint(
            "plan IS NOT NULL OR status IN ('PREPARING', 'FAILED', 'CANCELLED')",
            name=op.f("ck_executions_planned"),
        ),
        sa.CheckConstraint(
            "num_nulls(claim_token, worker, claimed_at, heartbeat_at) IN (0, 4)",
            name=op.f("ck_executions_claim_is_complete"),
        ),
        sa.CheckConstraint(
            "claim_token IS NOT NULL OR status NOT IN ('CLAIMED', 'LAUNCHING', 'RUNNING')",
            name=op.f("ck_executions_held_has_claim"),
        ),
        sa.CheckConstraint(
            "status NOT IN ('FAILED', 'CANCELLED') OR (status_detail ->> 'code') IS NOT NULL",
            name=op.f("ck_executions_failure_has_reason"),
        ),
        sa.CheckConstraint(
            "plan_sha256 ~ '^[0-9a-f]{64}$' AND input_manifest_sha256 ~ '^[0-9a-f]{64}$' AND mesh_sha256 ~ '^[0-9a-f]{64}$' AND environment_image ~ '^sha256:[0-9a-f]{64}$'",
            name=op.f("ck_executions_hashes"),
        ),
        sa.ForeignKeyConstraint(
            ["proposal_id", "revision_id"],
            ["proposals.id", "proposals.proposed_revision_id"],
            name=op.f("fk_executions_proposal_id_revision_id"),
        ),
        sa.ForeignKeyConstraint(
            ["revision_id", "configuration_sha256"],
            ["case_revisions.id", "case_revisions.configuration_sha256"],
            name=op.f("fk_executions_revision_id_configuration_sha256"),
        ),
        sa.ForeignKeyConstraint(
            ["configuration_approval_id"],
            ["approvals.id"],
            name=op.f("fk_executions_configuration_approval_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_executions")),
        sa.UniqueConstraint("id", "plan_sha256", name=op.f("uq_executions_id_plan_sha256")),
        sa.UniqueConstraint("claim_token", name=op.f("uq_executions_claim_token")),
    )
    op.create_index(op.f("ix_executions_revision_id"), "executions", ["revision_id"])
    op.create_index(op.f("ix_executions_status_created_at"), "executions", ["status", "created_at"])
    op.create_index(
        "uq_executions_one_active",
        "executions",
        ["proposal_id"],
        unique=True,
        postgresql_where=sa.text("status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED')"),
    )
    op.create_table(
        "execution_authorisations",
        sa.Column("execution_id", sa.UUID(), nullable=False),
        sa.Column("plan_sha256", sa.String(length=64), nullable=False),
        sa.Column("decision", sa.String(length=20), nullable=False),
        sa.Column("scope", sa.String(length=20), nullable=False),
        sa.Column("reviewer", sa.String(length=200), nullable=False),
        sa.Column("identity_kind", sa.String(length=30), nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint(
            "decision IN ('approved', 'rejected')",
            name=op.f("ck_execution_authorisations_decision"),
        ),
        sa.CheckConstraint(
            "scope IN ('execution')", name=op.f("ck_execution_authorisations_scope")
        ),
        sa.CheckConstraint(
            "identity_kind IN ('local_development')",
            name=op.f("ck_execution_authorisations_identity_kind"),
        ),
        sa.ForeignKeyConstraint(
            ["execution_id", "plan_sha256"],
            ["executions.id", "executions.plan_sha256"],
            name=op.f("fk_execution_authorisations_execution_id_plan_sha256"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_execution_authorisations")),
        sa.UniqueConstraint("execution_id", name=op.f("uq_execution_authorisations_execution_id")),
    )
    op.create_table(
        "execution_events",
        sa.Column("execution_id", sa.UUID(), nullable=False),
        sa.Column("sequence", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("from_status", sa.String(length=30), nullable=True),
        sa.Column("to_status", sa.String(length=30), nullable=False),
        sa.Column("actor", sa.String(length=63), nullable=False),
        sa.Column("worker", sa.String(length=100), nullable=True),
        sa.Column("detail", JSONB, nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["execution_id"], ["executions.id"], name=op.f("fk_execution_events_execution_id")
        ),
        sa.PrimaryKeyConstraint("execution_id", "sequence", name=op.f("pk_execution_events")),
    )

    op.add_column("simulation_runs", sa.Column("execution_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_simulation_runs_execution_id"),
        "simulation_runs",
        "executions",
        ["execution_id"],
        ["id"],
    )
    op.create_unique_constraint(
        op.f("uq_simulation_runs_execution_id"), "simulation_runs", ["execution_id"]
    )
    for name in ("origin", "archived_only", "archived_is_finished"):
        op.drop_constraint(op.f(f"ck_simulation_runs_{name}"), "simulation_runs", type_="check")
    for name, condition in {
        "origin": "origin IN ('archived', 'executed', 'synthetic')",
        "origin_link": "(origin = 'archived') = (execution_id IS NULL) AND (origin = 'archived') = (archive_reference IS NOT NULL)",
        "is_finished": "status IN ('COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED')",
        "execution_is_identified": "origin = 'archived' OR (environment_image IS NOT NULL AND input_manifest_sha256 IS NOT NULL AND input_manifest IS NOT NULL)",
        "interrupted_has_reason": "status <> 'INTERRUPTED' OR failure IS NOT NULL",
    }.items():
        op.create_check_constraint(op.f(f"ck_simulation_runs_{name}"), "simulation_runs", condition)

    for function in (
        CLAIM_EXPIRED,
        CONFIGURATION_APPROVED,
        GUARD_NEW_EXECUTION,
        GUARD_EXECUTION,
        LOG_EXECUTION_EVENT,
        GUARD_NEW_AUTHORISATION,
        CHECK_AUTHORISATION_APPLIED,
        GUARD_NEW_RUN,
        GUARD_NEW_EVIDENCE,
    ):
        op.execute(function)
    for table in ("execution_authorisations", "execution_events"):
        op.execute(
            f"CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION refuse_change()"
        )
    for table in ("executions", "execution_authorisations", "execution_events"):
        op.execute(
            f"CREATE TRIGGER no_truncate BEFORE TRUNCATE ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()"
        )
    for statement in (
        "no_delete BEFORE DELETE ON executions FOR EACH ROW EXECUTE FUNCTION refuse_change()",
        "guard_new_execution BEFORE INSERT ON executions FOR EACH ROW EXECUTE FUNCTION guard_new_execution()",
        "guard_execution BEFORE UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION guard_execution()",
        "log_execution_event AFTER INSERT OR UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION log_execution_event()",
        "guard_new_authorisation BEFORE INSERT ON execution_authorisations FOR EACH ROW EXECUTE FUNCTION guard_new_authorisation()",
        "guard_new_run BEFORE INSERT ON simulation_runs FOR EACH ROW EXECUTE FUNCTION guard_new_run()",
        "guard_new_evidence BEFORE INSERT ON run_events FOR EACH ROW EXECUTE FUNCTION guard_new_evidence()",
        "guard_new_evidence BEFORE INSERT ON assessments FOR EACH ROW EXECUTE FUNCTION guard_new_evidence()",
        "guard_new_evidence BEFORE INSERT ON artifacts FOR EACH ROW EXECUTE FUNCTION guard_new_evidence()",
    ):
        op.execute(f"CREATE TRIGGER {statement}")
    # Deferred: the decision is written first, then the execution, in one transaction.
    op.execute(
        "CREATE CONSTRAINT TRIGGER authorisation_applied AFTER INSERT ON execution_authorisations "
        "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_authorisation_applied()"
    )
    # Only the guards call this, with the owner's rights.
    op.execute("REVOKE ALL ON FUNCTION configuration_approved(uuid, uuid) FROM PUBLIC")

    op.execute("GRANT SELECT ON executions, execution_authorisations, execution_events TO ec_app")
    op.execute("GRANT INSERT ON executions, execution_authorisations TO ec_app")
    op.execute("GRANT UPDATE (status, status_detail, updated_at) ON executions TO ec_app")
    # The worker cannot approve, authorise, propose or cancel anything.
    op.execute(
        "GRANT SELECT ON alembic_version, projects, simulation_cases, case_templates, "
        "case_revisions, proposals, approvals, executions, execution_authorisations, "
        "execution_events, simulation_runs, run_events, assessments, artifacts TO ec_worker"
    )
    op.execute("GRANT INSERT ON simulation_runs, run_events, assessments, artifacts TO ec_worker")
    op.execute(
        "GRANT UPDATE (status, status_detail, updated_at, origin, plan, plan_sha256, "
        "input_manifest_sha256, mesh_sha256, environment_image, solver_name, solver_version, "
        "worker, claim_token, claimed_at, heartbeat_at) ON executions TO ec_worker"
    )


def downgrade() -> None:
    raise NotImplementedError("Downgrading would delete engineering records. Restore a backup.")
