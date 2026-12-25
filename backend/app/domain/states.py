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


# Approving a configuration is not permission to start a solver. A later milestone
# adds a separate scope for that.
CONFIGURATION_SCOPE = "configuration"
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

# For the future worker. Nothing in this version creates or advances a live run.
RUN_TRANSITIONS: dict[RunStatus, frozenset[RunStatus]] = {
    RunStatus.QUEUED: frozenset({RunStatus.RUNNING, RunStatus.CANCELLED}),
    RunStatus.RUNNING: frozenset(
        {RunStatus.COMPLETED, RunStatus.FAILED, RunStatus.CANCELLED, RunStatus.INTERRUPTED}
    ),
    RunStatus.COMPLETED: frozenset(),
    RunStatus.FAILED: frozenset(),
    RunStatus.CANCELLED: frozenset(),
    RunStatus.INTERRUPTED: frozenset(),
}


def can_transition[S: StrEnum](table: dict[S, frozenset[S]], current: S, target: S) -> bool:
    return target in table[current]
