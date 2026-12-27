# SPDX-License-Identifier: Apache-2.0
"""Executions: request one, review its plan, decide, queue, cancel and follow it.

Nothing here starts a solver or accepts a command, a path or solver input.
"""

import uuid
from collections.abc import Callable
from typing import Any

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
from app.core.errors import NotFound
from app.domain.states import Decision, ExecutionStatus
from app.persistence.models import Artifact, CaseRevision, Execution, ExecutionEvent
from app.schemas.requests import ExecutionCancel, ExecutionCreate, ExecutionDecisionCreate
from app.schemas.responses import (
    ArtifactOut,
    AssessmentOut,
    ExecutionEventOut,
    ExecutionOut,
    Page,
    PlanOut,
)
from app.services import executions, results
from app.services.transactions import mutate
from app.services.workflow import get_or_404

router = APIRouter(prefix="/executions", tags=["executions"])


def _change(
    session: SessionDep,
    response: Response,
    operation: str,
    key: str | None,
    request: dict[str, Any],
    action: Callable[[], Execution],
) -> dict[str, Any]:
    result = mutate(session, operation, key, request, lambda: ExecutionOut.model_validate(action()))
    mark_replay(response, result.replayed)
    return result.body


@router.post("", status_code=201, response_model=ExecutionOut)
def request_execution(
    data: ExecutionCreate,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    """Ask for one attempt at an approved configuration. It waits for
    `scripts/worker.sh prepare`, which generates the mesh and the plan to review. A retry is
    a new request with its own plan and authorisation."""
    return _change(
        session,
        response,
        "request_execution",
        key,
        data.model_dump(mode="json"),
        lambda: executions.request(session, data.proposal_id, reviewer),
    )


@router.get("", response_model=Page[ExecutionOut])
def list_executions(
    session: SessionDep,
    paging: PagingDep,
    case_id: uuid.UUID | None = None,
    proposal_id: uuid.UUID | None = None,
    status: ExecutionStatus | None = None,
):
    query = select(Execution).order_by(Execution.created_at, Execution.id)
    if case_id is not None:
        query = query.where(
            Execution.revision_id.in_(
                select(CaseRevision.id).where(CaseRevision.case_id == case_id)
            )
        )
    if proposal_id is not None:
        query = query.where(Execution.proposal_id == proposal_id)
    if status is not None:
        query = query.where(Execution.status == status)
    return paging.of(session, query)


@router.get("/{execution_id}", response_model=ExecutionOut)
def get_execution(execution_id: uuid.UUID, session: SessionDep):
    return get_or_404(session, Execution, execution_id, "Execution")


@router.get("/{execution_id}/plan", response_model=PlanOut)
def get_execution_plan(execution_id: uuid.UUID, session: SessionDep):
    """Everything an authorisation covers: configuration, input and mesh hashes, solver,
    image, exact command, limits and code."""
    return executions.get_plan(session, execution_id)


@router.get("/{execution_id}/events", response_model=Page[ExecutionEventOut])
def list_execution_events(execution_id: uuid.UUID, session: SessionDep, paging: PagingDep):
    get_or_404(session, Execution, execution_id, "Execution")
    query = (
        select(ExecutionEvent)
        .where(ExecutionEvent.execution_id == execution_id)
        .order_by(ExecutionEvent.sequence)
    )
    return paging.of(session, query)


@router.get("/{execution_id}/artifacts", response_model=Page[ArtifactOut])
def list_execution_artifacts(execution_id: uuid.UUID, session: SessionDep, paging: PagingDep):
    """Evidence of the launched solver, also after a failure. Empty before that."""
    execution = get_or_404(session, Execution, execution_id, "Execution")
    query = select(Artifact).where(Artifact.run_id == execution.run_id).order_by(Artifact.name)
    return paging.of(session, query)


@router.get("/{execution_id}/assessment", response_model=AssessmentOut)
def get_execution_assessment(execution_id: uuid.UUID, session: SessionDep):
    execution = get_or_404(session, Execution, execution_id, "Execution")
    if execution.run_id is None:
        raise NotFound(f"Execution {execution_id} has no recorded run.", code="not_assessed")
    return results.get_assessment(session, execution.run_id)


def _decide(
    decision: Decision,
    execution_id: uuid.UUID,
    data: ExecutionDecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: str,
    key: str | None,
):
    return _change(
        session,
        response,
        f"execution_{decision}:{execution_id}",
        key,
        data.model_dump(mode="json"),
        lambda: executions.decide(
            session, execution_id, decision, data.plan_sha256, reviewer, data.comment
        ),
    )


@router.post("/{execution_id}/authorise", response_model=ExecutionOut)
def authorise_execution(
    execution_id: uuid.UUID,
    data: ExecutionDecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    """Permit one attempt with the exact plan whose hash is given. This starts nothing. The
    launcher still asks a person to type the approval at the terminal."""
    return _decide(Decision.APPROVED, execution_id, data, session, response, reviewer, key)


@router.post("/{execution_id}/reject", response_model=ExecutionOut)
def reject_execution(
    execution_id: uuid.UUID,
    data: ExecutionDecisionCreate,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    return _decide(Decision.REJECTED, execution_id, data, session, response, reviewer, key)


@router.post(
    "/{execution_id}/queue", response_model=ExecutionOut, dependencies=[Depends(no_fields)]
)
def queue_execution(
    execution_id: uuid.UUID,
    session: SessionDep,
    response: Response,
    key: IdempotencyKeyDep = None,
):
    """Offer an authorised execution to `scripts/worker.sh run`."""
    return _change(
        session,
        response,
        f"queue:{execution_id}",
        key,
        {},
        lambda: executions.queue(session, execution_id),
    )


@router.post("/{execution_id}/cancel", response_model=ExecutionOut)
def cancel_execution(
    execution_id: uuid.UUID,
    data: ExecutionCancel,
    session: SessionDep,
    response: Response,
    reviewer: ReviewerDep,
    key: IdempotencyKeyDep = None,
):
    """Possible until a worker claims the execution. Afterwards, press Ctrl-C at the
    worker's terminal."""
    return _change(
        session,
        response,
        f"cancel:{execution_id}",
        key,
        data.model_dump(mode="json"),
        lambda: executions.cancel(session, execution_id, reviewer, data.comment),
    )
