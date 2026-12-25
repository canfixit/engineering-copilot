# SPDX-License-Identifier: Apache-2.0
"""An approval record and its proposal must agree

Without this, a direct insert could approve a superseded proposal, or record an approval
that its proposal never reflected. The API does neither, but a future worker must be able
to rely on the table alone.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-25
"""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

GUARD_NEW_APPROVAL = """
CREATE FUNCTION guard_new_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM proposals
                   WHERE id = NEW.proposal_id AND status = 'AWAITING_APPROVAL') THEN
        RAISE EXCEPTION 'Proposal is not awaiting a decision'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$
"""

CHECK_DECISION_APPLIED = """
CREATE FUNCTION check_decision_applied() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM proposals
                   WHERE id = NEW.proposal_id AND status = upper(NEW.decision)) THEN
        RAISE EXCEPTION 'Decision does not match its proposal'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NULL;
END $$
"""


def upgrade() -> None:
    op.execute(GUARD_NEW_APPROVAL)
    op.execute(CHECK_DECISION_APPLIED)
    op.execute(
        "CREATE TRIGGER guard_new_approval BEFORE INSERT ON approvals "
        "FOR EACH ROW EXECUTE FUNCTION guard_new_approval()"
    )
    # Deferred: the decision is written first, then the proposal, in one transaction.
    op.execute(
        "CREATE CONSTRAINT TRIGGER decision_applied AFTER INSERT ON approvals "
        "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_decision_applied()"
    )


def downgrade() -> None:
    raise NotImplementedError("Downgrading would remove safeguards. Restore a backup.")
