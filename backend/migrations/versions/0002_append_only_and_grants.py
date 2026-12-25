# SPDX-License-Identifier: Apache-2.0
"""Append-only records, guarded proposals and application privileges

Triggers apply to every role, including the schema owner. The grants add a second
barrier for the API, which connects as ec_app.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-25
"""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

APPEND_ONLY = (
    "case_templates",
    "case_revisions",
    "approvals",
    "simulation_runs",
    "run_events",
    "assessments",
    "artifacts",
)

REFUSE_CHANGE = """
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$
"""

GUARD_PROPOSAL = """
CREATE FUNCTION guard_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.id, NEW.case_id, NEW.requested_parameters, NEW.created_at)
           IS DISTINCT FROM (OLD.id, OLD.case_id, OLD.requested_parameters, OLD.created_at)
       OR NEW.original_request IS DISTINCT FROM OLD.original_request THEN
        RAISE EXCEPTION 'A proposal''s request cannot change'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status <> 'DRAFT' AND (NEW.proposed_revision_id, NEW.base_revision_id,
                                  NEW.differences, NEW.validation)
           IS DISTINCT FROM (OLD.proposed_revision_id, OLD.base_revision_id,
                             OLD.differences, OLD.validation) THEN
        RAISE EXCEPTION 'A validated proposal cannot change'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
        ('DRAFT', 'AWAITING_APPROVAL'), ('DRAFT', 'INVALID'),
        ('AWAITING_APPROVAL', 'APPROVED'), ('AWAITING_APPROVAL', 'REJECTED'),
        ('AWAITING_APPROVAL', 'SUPERSEDED'), ('APPROVED', 'SUPERSEDED')) THEN
        RAISE EXCEPTION 'Proposal cannot go from % to %', OLD.status, NEW.status
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status <> OLD.status AND NEW.status IN ('APPROVED', 'REJECTED') AND NOT EXISTS (
        SELECT 1 FROM approvals
        WHERE proposal_id = NEW.id AND scope = 'configuration' AND decision = lower(NEW.status)
    ) THEN
        RAISE EXCEPTION 'Proposal has no matching recorded decision'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""

# Proposals start as drafts, so every later state goes through the guard above.
GUARD_NEW_PROPOSAL = """
CREATE FUNCTION guard_new_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'A new proposal must be a draft' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""


def upgrade() -> None:
    op.execute(REFUSE_CHANGE)
    for table in APPEND_ONLY:
        op.execute(
            f"CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION refuse_change()"
        )
        op.execute(
            f"CREATE TRIGGER no_truncate BEFORE TRUNCATE ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()"
        )
    op.execute(GUARD_PROPOSAL)
    op.execute(GUARD_NEW_PROPOSAL)
    op.execute(
        "CREATE TRIGGER guard_proposal BEFORE UPDATE ON proposals "
        "FOR EACH ROW EXECUTE FUNCTION guard_proposal()"
    )
    op.execute(
        "CREATE TRIGGER guard_new_proposal BEFORE INSERT ON proposals "
        "FOR EACH ROW EXECUTE FUNCTION guard_new_proposal()"
    )
    op.execute(
        "CREATE TRIGGER no_delete BEFORE DELETE ON proposals "
        "FOR EACH ROW EXECUTE FUNCTION refuse_change()"
    )

    op.execute("GRANT SELECT ON alembic_version, case_templates TO ec_app")
    op.execute(
        "GRANT SELECT, INSERT ON projects, simulation_cases, case_revisions, proposals, approvals, "
        "simulation_runs, run_events, assessments, artifacts, idempotency_keys TO ec_app"
    )
    op.execute(
        "GRANT UPDATE (status, base_revision_id, proposed_revision_id, differences, validation, "
        "updated_at) ON proposals TO ec_app"
    )
    op.execute("GRANT UPDATE (response) ON idempotency_keys TO ec_app")
    # SELECT ... FOR UPDATE needs one updatable column. Cases are locked, never changed.
    op.execute("GRANT UPDATE (description) ON simulation_cases TO ec_app")


def downgrade() -> None:
    raise NotImplementedError("Downgrading would remove safeguards. Restore a backup.")
