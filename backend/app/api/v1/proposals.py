# SPDX-License-Identifier: Apache-2.0
"""Proposals and the human decisions about them."""

import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select

from app.api.dependencies import (
    IdempotencyKeyDep,
    PagingDep,
    ReviewerDep,
    SessionDep,
    mark_replay,
    no_fields,
)
from app.domain.states import Decision, ProposalStatus
from app.persistence.models import Proposal
from app.schemas.requests import DecisionCreate, ProposalCreate
from app.schemas.responses import Page, ProposalOut
from app.services import workflow
from app.services.transactions import mutate

router = APIRouter(prefix="/proposals", tags=["proposals"])


@router.post("", status_code=201, response_model=ProposalOut)
def create_proposal(
    data: ProposalCreate, session: SessionDep, response: Response, key: IdempotencyKeyDep = None
):
    """Record a request as a draft. Nothing is checked or approved yet."""
    request = data.model_dump(mode="json", exclude_none=True)

    def action() -> ProposalOut:
        return ProposalOut.model_validate(
            workflow.create_proposal(
                session, data.case_id, request["parameters"], data.original_request
            )
        )

    result = mutate(session, "create_proposal", key, request, action)
    mark_replay(response, result.replayed)
    return result.body


@router.get("", response_model=Page[ProposalOut])
def list_proposals(
    session: SessionDep,
    paging: PagingDep,
    case_id: uuid.UUID | None = None,
    status: ProposalStatus | None = None,
):
    query = select(Proposal).order_by(Proposal.created_at, Proposal.id)
    if case_id is not None:
        query = query.where(Proposal.case_id == case_id)
    if status is not None:
        query = query.where(Proposal.status == status)
    return paging.of(session, query)


@router.get("/{proposal_id}", response_model=ProposalOut)
def get_proposal(proposal_id: uuid.UUID, session: SessionDep):
    return workflow.get_or_404(session, Proposal, proposal_id, "Proposal")


@router.post(
    "/{proposal_id}/validate",
    response_model=ProposalOut,
    summary="Check a draft proposal",
    dependencies=[Depends(no_fields)],
)
def validate_proposal(
    proposal_id: uuid.UUID,
    session: SessionDep,
    response: Response,
    key: IdempotencyKeyDep = None,
):
    """A valid draft becomes AWAITING_APPROVAL, with a fixed revision, differences and
    warnings to review. An invalid one becomes INVALID, with the reasons."""

    def action() -> ProposalOut:
        return ProposalOut.model_validate(workflow.validate_proposal(session, proposal_id))

    result = mutate(session, f"validate:{proposal_id}", key, {}, action)
    mark_replay(response, result.replayed)
    return result.body


def _decide(
    decision: Decision,
    proposal_id: uuid.UUID,
    data: DecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: str,
    key: str | None,
):
    def action() -> ProposalOut:
        return ProposalOut.model_validate(
            workflow.decide(
                session, proposal_id, decision, data.configuration_sha256, reviewer, data.comment
            )
        )

    operation = f"{decision}:{proposal_id}"
    result = mutate(session, operation, key, data.model_dump(mode="json"), action)
    mark_replay(response, result.replayed)
    return result.body


@router.post("/{proposal_id}/approve", response_model=ProposalOut)
def approve_proposal(
    proposal_id: uuid.UUID,
    data: DecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    """Approve the exact configuration whose hash is given. This does not start a solver,
    and it does not authorise anyone to start one."""
    return _decide(Decision.APPROVED, proposal_id, data, session, response, reviewer, key)


@router.post("/{proposal_id}/reject", response_model=ProposalOut)
def reject_proposal(
    proposal_id: uuid.UUID,
    data: DecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    return _decide(Decision.REJECTED, proposal_id, data, session, response, reviewer, key)
