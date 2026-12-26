# SPDX-License-Identifier: Apache-2.0
"""States and the transitions allowed between them.

Execution status, numerical convergence and physical validation are three separate
facts. None of them implies another.
"""

from enum import StrEnum


class ProposalStatus(StrEnum):
    DRAFT = "DRAFT"
    INVALID = "INVALID"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    SUPERSEDED = "SUPERSEDED"


class RunStatus(StrEnum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    INTERRUPTED = "INTERRUPTED"


class RunOrigin(StrEnum):
    ARCHIVED = "archived"
    EXECUTED = "executed"
    # Produced by something other than the packaged solver, such as a test stub.
    SYNTHETIC = "synthetic"


class ExecutionStatus(StrEnum):
    """Progress of one attempt to run a solver. Says nothing about convergence."""

    PREPARING = "PREPARING"
    AWAITING_EXECUTION_APPROVAL = "AWAITING_EXECUTION_APPROVAL"
    AUTHORISED = "AUTHORISED"
    REJECTED = "REJECTED"
    QUEUED = "QUEUED"
    CLAIMED = "CLAIMED"
    # The launcher has started and asks for the typed approval. From here on, only
    # evidence can show whether a solver ran.
    LAUNCHING = "LAUNCHING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class Decision(StrEnum):
    APPROVED = "approved"
    REJECTED = "rejected"


class Convergence(StrEnum):
    CONVERGED = "converged"
    NOT_CONVERGED = "not_converged"
    NOT_ASSESSABLE = "not_assessable"


class PhysicalValidation(StrEnum):
    NOT_VALIDATED = "not_validated"


class Availability(StrEnum):
    AVAILABLE = "available"
    UNAVAILABLE = "unavailable"


# Approving a configuration is not permission to start a solver. An execution needs its
# own decision, and that decision still does not replace the typed approval at launch.
CONFIGURATION_SCOPE = "configuration"
EXECUTION_SCOPE = "execution"
LOCAL_DEVELOPMENT_IDENTITY = "local_development"

PROPOSAL_TRANSITIONS: dict[ProposalStatus, frozenset[ProposalStatus]] = {
    ProposalStatus.DRAFT: frozenset({ProposalStatus.AWAITING_APPROVAL, ProposalStatus.INVALID}),
    ProposalStatus.AWAITING_APPROVAL: frozenset(
        {ProposalStatus.APPROVED, ProposalStatus.REJECTED, ProposalStatus.SUPERSEDED}
    ),
    ProposalStatus.APPROVED: frozenset({ProposalStatus.SUPERSEDED}),
    ProposalStatus.INVALID: frozenset(),
    ProposalStatus.REJECTED: frozenset(),
    ProposalStatus.SUPERSEDED: frozenset(),
}

# Which side may make each change. PostgreSQL enforces the same table, by database role.
_S = ExecutionStatus
API_TRANSITIONS: dict[ExecutionStatus, frozenset[ExecutionStatus]] = {
    _S.PREPARING: frozenset({_S.CANCELLED}),
    _S.AWAITING_EXECUTION_APPROVAL: frozenset({_S.AUTHORISED, _S.REJECTED, _S.CANCELLED}),
    _S.AUTHORISED: frozenset({_S.QUEUED, _S.CANCELLED}),
    _S.QUEUED: frozenset({_S.CANCELLED}),
}
WORKER_TRANSITIONS: dict[ExecutionStatus, frozenset[ExecutionStatus]] = {
    _S.PREPARING: frozenset({_S.AWAITING_EXECUTION_APPROVAL, _S.FAILED}),
    _S.QUEUED: frozenset({_S.CLAIMED, _S.FAILED}),
    _S.CLAIMED: frozenset({_S.LAUNCHING, _S.FAILED}),
    _S.LAUNCHING: frozenset({_S.RUNNING, _S.CANCELLED, _S.FAILED}),
    _S.RUNNING: frozenset({_S.COMPLETED, _S.FAILED}),
}
FINISHED = frozenset({_S.COMPLETED, _S.FAILED, _S.CANCELLED, _S.REJECTED})
# A worker holds these. The API cannot cancel them.
HELD = frozenset({_S.CLAIMED, _S.LAUNCHING, _S.RUNNING})
CANCELLABLE = frozenset(s for s, targets in API_TRANSITIONS.items() if _S.CANCELLED in targets)


def can_transition[S: StrEnum](table: dict[S, frozenset[S]], current: S, target: S) -> bool:
    return target in table.get(current, frozenset())
