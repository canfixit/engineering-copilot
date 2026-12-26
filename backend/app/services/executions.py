# SPDX-License-Identifier: Apache-2.0
"""What the API may do with an execution: request, decide, queue and cancel.

It cannot prepare, claim or launch one. PostgreSQL refuses those changes for its role.
Functions here run inside the caller's transaction and lock the execution first.
"""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, NotFound
from app.domain.configuration import sha256_json
from app.domain.states import (
    API_TRANSITIONS,
    FINISHED,
    HELD,
    Decision,
    ExecutionStatus,
    ProposalStatus,
    can_transition,
)
from app.persistence.models import CaseRevision, Execution, ExecutionAuthorisation, Proposal
from app.services import workflow


def request(session: Session, proposal_id: uuid.UUID, requested_by: str) -> Execution:
    """Start one attempt for an approved configuration. A worker then prepares its inputs."""
    proposal = workflow.lock_proposal(session, proposal_id)
    approval = proposal.decision
    if proposal.status != ProposalStatus.APPROVED or approval is None:
        raise Conflict(
            f"The proposal is {proposal.status}. Only an approved configuration can be executed.",
            code="configuration_not_approved",
        )
    revision = session.get_one(CaseRevision, proposal.proposed_revision_id)
    workflow.require_current(proposal, revision)
    active = session.scalar(
        select(Execution).where(
            Execution.proposal_id == proposal.id, Execution.status.not_in(FINISHED)
        )
    )
    if active is not None:
        raise Conflict(
            f"Execution {active.id} for this proposal is still {active.status}.",
            code="execution_exists",
            details=[{"execution_id": str(active.id)}],
        )
    execution = Execution(
        proposal_id=proposal.id,
        revision_id=revision.id,
        configuration_sha256=revision.configuration_sha256,
        configuration_approval_id=approval.id,
        requested_by=requested_by,
    )
    session.add(execution)
    session.flush()
    session.refresh(execution)
    return execution


def get_plan(session: Session, execution_id: uuid.UUID) -> Execution:
    execution = workflow.get_or_404(session, Execution, execution_id, "Execution")
    if execution.plan is None:
        raise NotFound(
            "There is no plan yet. The worker writes it when preparation succeeds.",
            code="plan_not_ready",
        )
    return execution


def decide(
    session: Session,
    execution_id: uuid.UUID,
    decision: Decision,
    plan_sha256: str,
    reviewer: str,
    comment: str | None,
) -> Execution:
    """Record one human decision about the exact plan the reviewer saw."""
    approved = decision is Decision.APPROVED
    target = ExecutionStatus.AUTHORISED if approved else ExecutionStatus.REJECTED
    execution = _lock(session, execution_id)
    _require_transition(execution, target)
    if plan_sha256 != execution.plan_sha256:
        raise Conflict(
            "The plan hash does not match this execution. Review its plan again.",
            code="plan_hash_mismatch",
        )
    if sha256_json(execution.plan) != execution.plan_sha256:
        raise Conflict("The stored plan is damaged.", code="plan_damaged")
    if approved:
        _require_approved_configuration(session, execution)
    session.add(
        ExecutionAuthorisation(
            execution_id=execution.id,
            plan_sha256=plan_sha256,
            decision=decision.value,
            reviewer=reviewer,
            comment=comment,
        )
    )
    session.flush()
    return _move(session, execution, target, {"plan_sha256": plan_sha256, "reviewer": reviewer})


def queue(session: Session, execution_id: uuid.UUID) -> Execution:
    """Offer an authorised execution to the worker. This starts nothing."""
    execution = _lock(session, execution_id)
    _require_transition(execution, ExecutionStatus.QUEUED)
    _require_approved_configuration(session, execution)
    return _move(session, execution, ExecutionStatus.QUEUED, {})


def cancel(
    session: Session, execution_id: uuid.UUID, reviewer: str, comment: str | None
) -> Execution:
    execution = _lock(session, execution_id)
    if execution.status in HELD:
        raise Conflict(
            f"A worker holds this execution ({execution.status}). Stop it with Ctrl-C at the "
            "worker's terminal, which also records the interruption.",
            code="execution_in_progress",
        )
    _require_transition(execution, ExecutionStatus.CANCELLED)
    detail = {"code": "cancelled_by_request", "message": comment, "reviewer": reviewer}
    return _move(session, execution, ExecutionStatus.CANCELLED, detail)


def _lock(session: Session, execution_id: uuid.UUID) -> Execution:
    execution = session.scalar(
        select(Execution).where(Execution.id == execution_id).with_for_update(of=Execution)
    )
    if execution is None:
        raise NotFound(f"Execution {execution_id} does not exist.")
    return execution


def _require_transition(execution: Execution, target: ExecutionStatus) -> None:
    current = ExecutionStatus(execution.status)
    if not can_transition(API_TRANSITIONS, current, target):
        raise Conflict(
            f"An execution that is {current} cannot become {target}.", code="invalid_transition"
        )


def _require_approved_configuration(session: Session, execution: Execution) -> None:
    proposal = session.get_one(Proposal, execution.proposal_id)
    session.refresh(proposal)
    if proposal.status != ProposalStatus.APPROVED:
        raise Conflict(
            f"The configuration is no longer approved. Its proposal is {proposal.status}.",
            code="configuration_not_approved",
        )
    workflow.require_current(proposal, session.get_one(CaseRevision, execution.revision_id))


def _move(
    session: Session, execution: Execution, target: ExecutionStatus, detail: dict[str, Any]
) -> Execution:
    execution.status_detail = detail
    execution.status = target.value
    session.flush()
    session.refresh(execution)
    return execution
