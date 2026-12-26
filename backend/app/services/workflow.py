# SPDX-License-Identifier: Apache-2.0
"""Projects, cases, revisions, proposals and decisions.

Functions here run inside the caller's transaction. Anything that creates a revision or
changes a proposal first locks its case, so conflicting requests take turns.
"""

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, NotFound, Unprocessable
from app.domain import configuration
from app.domain.states import (
    CANCELLABLE,
    PROPOSAL_TRANSITIONS,
    Convergence,
    Decision,
    ExecutionStatus,
    ProposalStatus,
    RunOrigin,
    RunStatus,
    can_transition,
)
from app.persistence.models import (
    Approval,
    Assessment,
    CaseRevision,
    CaseTemplate,
    Execution,
    Project,
    Proposal,
    SimulationCase,
    SimulationRun,
)


def get_or_404[T](session: Session, model: type[T], record_id: uuid.UUID, name: str) -> T:
    record = session.get(model, record_id)
    if record is None:
        raise NotFound(f"{name} {record_id} does not exist.")
    return record


def create_project(session: Session, name: str, description: str | None) -> Project:
    project = Project(name=name, description=description)
    session.add(project)
    session.flush()
    return project


def create_case(
    session: Session,
    project_id: uuid.UUID,
    template_id: uuid.UUID,
    name: str,
    description: str | None,
) -> SimulationCase:
    get_or_404(session, Project, project_id, "Project")
    template = get_or_404(session, CaseTemplate, template_id, "Template")
    case = SimulationCase(
        project_id=project_id, template=template, name=name, description=description
    )
    session.add(case)
    session.flush()
    return case


def requested(parameters: dict[str, Any]) -> configuration.Requested:
    """Stored request parameters, already in the units the schema requires."""
    values = {
        name: item["value"] if isinstance(item, dict) else item
        for name, item in parameters.items()
        if item is not None
    }
    return configuration.Requested(**values)


def create_revision(
    session: Session, case_id: uuid.UUID, parameters: dict[str, Any]
) -> CaseRevision:
    """Store a validated snapshot. It is not approved until a proposal for it is."""
    case = _lock_case(session, case_id)
    result = configuration.validate(requested(parameters))
    if result.configuration is None:
        raise Unprocessable(
            "The configuration is not valid.",
            code="invalid_configuration",
            details=[issue.as_dict() for issue in result.issues],
        )
    existing = _find_revision(session, case.id, configuration.sha256_json(result.configuration))
    if existing is not None:
        raise Conflict(
            f"Revision {existing.revision_number} already has this configuration.",
            code="duplicate_configuration",
            details=[{"revision_id": str(existing.id)}],
        )
    return _add_revision(session, case.id, result.configuration)


def create_proposal(
    session: Session,
    case_id: uuid.UUID,
    parameters: dict[str, Any],
    original_request: str | None,
) -> Proposal:
    get_or_404(session, SimulationCase, case_id, "Case")
    proposal = Proposal(
        case_id=case_id, requested_parameters=parameters, original_request=original_request
    )
    session.add(proposal)
    session.flush()
    session.refresh(proposal)
    return proposal


def validate_proposal(session: Session, proposal_id: uuid.UUID) -> Proposal:
    """Check a draft. A valid one gets a fixed revision and waits for a decision."""
    proposal = lock_proposal(session, proposal_id)
    _require_transition(proposal, ProposalStatus.AWAITING_APPROVAL)
    result = configuration.validate(requested(proposal.requested_parameters))
    proposal.validation = {
        "valid": result.valid,
        "classification": _classification(result),
        "issues": [i.as_dict() for i in result.issues],
        "warnings": [w.as_dict() for w in result.warnings],
        "defaulted_parameters": result.defaulted,
        "derived": result.derived,
        "demonstrated_by_runs": [],
    }
    if result.configuration is None:
        proposal.status = ProposalStatus.INVALID.value
        session.flush()
        return proposal

    digest = configuration.sha256_json(result.configuration)
    demonstrated = _demonstrated_by(session, digest)
    if demonstrated:
        proposal.validation = proposal.validation | {
            "classification": "previously_demonstrated",
            "demonstrated_by_runs": demonstrated,
        }
    base = _base_revision(session, proposal.case_id)
    revision = _find_revision(session, proposal.case_id, digest) or _add_revision(
        session, proposal.case_id, result.configuration
    )
    _supersede(session, proposal.case_id, ProposalStatus.AWAITING_APPROVAL)
    proposal.base_revision_id = base.id if base else None
    proposal.proposed_revision_id = revision.id
    proposal.differences = configuration.differences(
        base.configuration if base else None, revision.configuration
    )
    proposal.status = ProposalStatus.AWAITING_APPROVAL.value
    session.flush()
    session.refresh(proposal)
    return proposal


def decide(
    session: Session,
    proposal_id: uuid.UUID,
    decision: Decision,
    configuration_sha256: str,
    reviewer: str,
    comment: str | None,
) -> Proposal:
    """Record one human decision about the exact configuration the reviewer saw."""
    target = ProposalStatus.APPROVED if decision is Decision.APPROVED else ProposalStatus.REJECTED
    proposal = lock_proposal(session, proposal_id)
    _require_transition(proposal, target)
    revision = session.get_one(CaseRevision, proposal.proposed_revision_id)
    if configuration_sha256 != revision.configuration_sha256:
        raise Conflict(
            "The configuration hash does not match this proposal. Review it again.",
            code="configuration_hash_mismatch",
        )
    if decision is Decision.APPROVED:
        require_current(proposal, revision)
        _cancel_executions(session, proposal.case_id)
        _supersede(session, proposal.case_id, ProposalStatus.APPROVED)
    session.add(
        Approval(
            proposal_id=proposal.id,
            revision_id=revision.id,
            configuration_sha256=revision.configuration_sha256,
            decision=decision.value,
            reviewer=reviewer,
            comment=comment,
        )
    )
    session.flush()
    proposal.status = target.value
    session.flush()
    session.refresh(proposal)
    return proposal


def require_current(proposal: Proposal, revision: CaseRevision) -> None:
    """The stored snapshot is intact and the code would still produce the same inputs."""
    if configuration.sha256_json(revision.configuration) != revision.configuration_sha256:
        raise Conflict("The stored configuration is damaged.", code="configuration_damaged")
    now = configuration.validate(requested(proposal.requested_parameters)).configuration
    if now is None or configuration.sha256_json(now) != revision.configuration_sha256:
        raise Conflict(
            "The case template changed after this proposal was validated. Create a new proposal.",
            code="configuration_outdated",
        )


def _classification(result: configuration.Validation) -> str:
    found = {issue.category for issue in result.issues}
    for category in configuration.Category:  # Most serious first.
        if category in found:
            return category.value
    return "supported"


def _demonstrated_by(session: Session, digest: str) -> list[str]:
    """Runs of exactly this configuration that finished and converged."""
    runs = session.scalars(
        select(SimulationRun.id)
        .join(CaseRevision, SimulationRun.revision_id == CaseRevision.id)
        .join(Assessment, Assessment.run_id == SimulationRun.id)
        .where(
            CaseRevision.configuration_sha256 == digest,
            SimulationRun.status == RunStatus.COMPLETED,
            SimulationRun.origin != RunOrigin.SYNTHETIC,  # A stub demonstrates nothing.
            Assessment.numerical_convergence == Convergence.CONVERGED,
        )
        .distinct()
        .order_by(SimulationRun.id)
    )
    return [str(run) for run in runs]


def _lock_case(session: Session, case_id: uuid.UUID) -> SimulationCase:
    case = session.scalar(
        select(SimulationCase)
        .where(SimulationCase.id == case_id)
        .with_for_update(of=SimulationCase)
    )
    if case is None:
        raise NotFound(f"Case {case_id} does not exist.")
    return case


def lock_proposal(session: Session, proposal_id: uuid.UUID) -> Proposal:
    proposal = get_or_404(session, Proposal, proposal_id, "Proposal")
    _lock_case(session, proposal.case_id)
    session.refresh(proposal)  # Another request may have changed it while we waited.
    return proposal


def _require_transition(proposal: Proposal, target: ProposalStatus) -> None:
    current = ProposalStatus(proposal.status)
    if not can_transition(PROPOSAL_TRANSITIONS, current, target):
        raise Conflict(
            f"A proposal that is {current} cannot become {target}.", code="invalid_transition"
        )


def _find_revision(session: Session, case_id: uuid.UUID, digest: str) -> CaseRevision | None:
    return session.scalar(
        select(CaseRevision).where(
            CaseRevision.case_id == case_id, CaseRevision.configuration_sha256 == digest
        )
    )


def _add_revision(session: Session, case_id: uuid.UUID, document: dict[str, Any]) -> CaseRevision:
    last = session.scalar(
        select(func.max(CaseRevision.revision_number)).where(CaseRevision.case_id == case_id)
    )
    revision = CaseRevision(
        case_id=case_id,
        revision_number=(last or 0) + 1,
        **configuration.revision_columns(document),
    )
    session.add(revision)
    session.flush()
    return revision


def _base_revision(session: Session, case_id: uuid.UUID) -> CaseRevision | None:
    """What the reviewer compares against: the approved revision, or else the latest."""
    approved = session.scalar(
        select(CaseRevision)
        .join(Proposal, Proposal.proposed_revision_id == CaseRevision.id)
        .where(Proposal.case_id == case_id, Proposal.status == ProposalStatus.APPROVED)
    )
    return approved or session.scalar(
        select(CaseRevision)
        .where(CaseRevision.case_id == case_id)
        .order_by(CaseRevision.revision_number.desc())
        .limit(1)
    )


def _cancel_executions(session: Session, case_id: uuid.UUID) -> None:
    """Attempts that no worker holds yet end with the approval they rely on.

    Runs before the proposals change, because the worker also locks an execution first. If
    a worker has just claimed one, the database refuses to launch it.
    """
    for execution in session.scalars(
        select(Execution)
        .join(Proposal, Execution.proposal_id == Proposal.id)
        .where(Proposal.case_id == case_id, Execution.status.in_(CANCELLABLE))
        .order_by(Execution.id)
        .with_for_update(of=Execution)
    ):
        execution.status_detail = {
            "code": "configuration_superseded",
            "message": "Another configuration was approved for this case.",
        }
        execution.status = ExecutionStatus.CANCELLED.value
    session.flush()


def _supersede(session: Session, case_id: uuid.UUID, status: ProposalStatus) -> None:
    """At most one proposal per case is awaiting a decision, and at most one is approved."""
    for other in session.scalars(
        select(Proposal).where(Proposal.case_id == case_id, Proposal.status == status)
    ):
        other.status = ProposalStatus.SUPERSEDED.value
    session.flush()
