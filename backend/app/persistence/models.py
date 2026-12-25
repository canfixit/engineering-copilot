# SPDX-License-Identifier: Apache-2.0
"""Relational schema. docs/database.md explains it.

Triggers and grants live in the migrations: revisions, approvals, authorisations, runs,
events, assessments and artifacts are append-only, whichever role connects.
"""

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.domain.states import (
    CONFIGURATION_SCOPE,
    EXECUTION_SCOPE,
    LOCAL_DEVELOPMENT_IDENTITY,
    Availability,
    Convergence,
    Decision,
    ExecutionStatus,
    PhysicalValidation,
    ProposalStatus,
    RunOrigin,
    RunStatus,
)

Json = dict[str, Any]
SHA256 = String(64)


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_N_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {  # noqa: RUF012
        datetime: DateTime(timezone=True),
        uuid.UUID: UUID(as_uuid=True),
        str: Text,
        float: Float(53),
        Json: JSONB(none_as_null=True),
        list[Any]: JSONB(none_as_null=True),
    }


def one_of(column: str, values: type[StrEnum] | list[str]) -> CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return CheckConstraint(f"{column} IN ({allowed})", name=column)


def is_sha256(column: str) -> CheckConstraint:
    return CheckConstraint(f"{column} ~ '^[0-9a-f]{{64}}$'", name=column)


class Record:
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Project(Record, Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("length(btrim(name)) > 0", name="name_not_blank"),
        one_of("origin", ["user", "archive"]),
    )
    name: Mapped[str] = mapped_column(String(200), unique=True)
    description: Mapped[str | None]
    origin: Mapped[str] = mapped_column(String(20), default="user")


class CaseTemplate(Record, Base):
    __tablename__ = "case_templates"
    __table_args__ = (UniqueConstraint("key", "version"), is_sha256("definition_sha256"))
    key: Mapped[str] = mapped_column(String(100))
    version: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(200))
    solver: Mapped[str] = mapped_column(String(100))
    parameters: Mapped[Json]
    capabilities: Mapped[Json]
    definition_sha256: Mapped[str] = mapped_column(SHA256)


class SimulationCase(Record, Base):
    __tablename__ = "simulation_cases"
    __table_args__ = (
        UniqueConstraint("project_id", "name"),
        CheckConstraint("length(btrim(name)) > 0", name="name_not_blank"),
    )
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"))
    template_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("case_templates.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None]
    template: Mapped[CaseTemplate] = relationship(lazy="joined", innerjoin=True)


class CaseRevision(Record, Base):
    """An immutable configuration snapshot. The columns repeat searchable JSON values."""

    __tablename__ = "case_revisions"
    __table_args__ = (
        UniqueConstraint("case_id", "revision_number"),
        UniqueConstraint("case_id", "configuration_sha256"),
        # Targets for composite foreign keys.
        UniqueConstraint("id", "configuration_sha256"),
        UniqueConstraint("id", "case_id"),
        is_sha256("configuration_sha256"),
        CheckConstraint("revision_number > 0", name="revision_number"),
        one_of("origin", ["user", "archive"]),
        CheckConstraint(
            "freestream_velocity_m_s > 0 AND density_kg_m3 > 0 AND kinematic_viscosity_m2_s > 0 "
            "AND chord_m > 0 AND span_m > 0 AND reference_area_m2 > 0 AND reynolds_number > 0 "
            "AND mesh_cells > 0",
            name="positive",
        ),
        Index(None, "reynolds_number", "angle_of_attack_deg"),
        Index(None, "configuration_sha256"),
    )
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_cases.id"))
    revision_number: Mapped[int]
    origin: Mapped[str] = mapped_column(String(20), default="user")
    angle_of_attack_deg: Mapped[float]
    freestream_velocity_m_s: Mapped[float]
    density_kg_m3: Mapped[float]
    kinematic_viscosity_m2_s: Mapped[float]
    chord_m: Mapped[float]
    span_m: Mapped[float]
    reference_area_m2: Mapped[float]
    reynolds_number: Mapped[float]
    mesh_cells: Mapped[int]
    configuration: Mapped[Json]
    configuration_sha256: Mapped[str] = mapped_column(SHA256)


class Proposal(Record, Base):
    __tablename__ = "proposals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["proposed_revision_id", "case_id"], ["case_revisions.id", "case_revisions.case_id"]
        ),
        ForeignKeyConstraint(
            ["base_revision_id", "case_id"], ["case_revisions.id", "case_revisions.case_id"]
        ),
        UniqueConstraint("id", "proposed_revision_id"),
        one_of("status", ProposalStatus),
        CheckConstraint(
            "status IN ('DRAFT', 'INVALID') OR proposed_revision_id IS NOT NULL",
            name="reviewed_has_revision",
        ),
        CheckConstraint("status = 'DRAFT' OR validation IS NOT NULL", name="validated"),
        Index(
            "uq_proposals_one_awaiting",
            "case_id",
            unique=True,
            postgresql_where=text("status = 'AWAITING_APPROVAL'"),
        ),
        Index(
            "uq_proposals_one_approved",
            "case_id",
            unique=True,
            postgresql_where=text("status = 'APPROVED'"),
        ),
        Index(None, "case_id", "created_at"),
        Index(None, "status"),
    )
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_cases.id"))
    status: Mapped[str] = mapped_column(String(20), default=ProposalStatus.DRAFT.value)
    original_request: Mapped[str | None]
    requested_parameters: Mapped[Json]
    base_revision_id: Mapped[uuid.UUID | None]
    proposed_revision_id: Mapped[uuid.UUID | None]
    differences: Mapped[list[Any] | None]
    validation: Mapped[Json | None]
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    proposed_revision: Mapped[CaseRevision | None] = relationship(
        primaryjoin="foreign(Proposal.proposed_revision_id) == CaseRevision.id", viewonly=True
    )
    decision: Mapped["Approval | None"] = relationship(viewonly=True)


class Approval(Record, Base):
    """One human decision. Foreign keys bind it to the exact revision and hash reviewed."""

    __tablename__ = "approvals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["proposal_id", "revision_id"], ["proposals.id", "proposals.proposed_revision_id"]
        ),
        ForeignKeyConstraint(
            ["revision_id", "configuration_sha256"],
            ["case_revisions.id", "case_revisions.configuration_sha256"],
        ),
        UniqueConstraint("proposal_id", "scope"),
        one_of("decision", Decision),
        one_of("scope", [CONFIGURATION_SCOPE]),
        one_of("identity_kind", [LOCAL_DEVELOPMENT_IDENTITY]),
    )
    proposal_id: Mapped[uuid.UUID]
    revision_id: Mapped[uuid.UUID] = mapped_column(index=True)
    configuration_sha256: Mapped[str] = mapped_column(SHA256)
    decision: Mapped[str] = mapped_column(String(20))
    scope: Mapped[str] = mapped_column(String(20), default=CONFIGURATION_SCOPE)
    reviewer: Mapped[str] = mapped_column(String(200))
    identity_kind: Mapped[str] = mapped_column(String(30), default=LOCAL_DEVELOPMENT_IDENTITY)
    comment: Mapped[str | None]


class Execution(Record, Base):
    """One attempt to run a solver, from request to outcome. A retry is another row."""

    __tablename__ = "executions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["proposal_id", "revision_id"], ["proposals.id", "proposals.proposed_revision_id"]
        ),
        ForeignKeyConstraint(
            ["revision_id", "configuration_sha256"],
            ["case_revisions.id", "case_revisions.configuration_sha256"],
        ),
        UniqueConstraint("id", "plan_sha256"),  # Target of the authorisation.
        UniqueConstraint("claim_token"),
        one_of("status", ExecutionStatus),
        CheckConstraint("origin IN ('executed', 'synthetic')", name="origin"),
        one_of("identity_kind", [LOCAL_DEVELOPMENT_IDENTITY]),
        CheckConstraint(
            "num_nulls(plan, plan_sha256, input_manifest_sha256, mesh_sha256, environment_image, "
            "solver_name, solver_version, origin) IN (0, 8)",
            name="plan_is_complete",
        ),
        CheckConstraint(
            "plan IS NOT NULL OR status IN ('PREPARING', 'FAILED', 'CANCELLED')", name="planned"
        ),
        CheckConstraint(
            "num_nulls(claim_token, worker, claimed_at, heartbeat_at) IN (0, 4)",
            name="claim_is_complete",
        ),
        CheckConstraint(
            "claim_token IS NOT NULL OR status NOT IN ('CLAIMED', 'LAUNCHING', 'RUNNING')",
            name="held_has_claim",
        ),
        CheckConstraint(
            "status NOT IN ('FAILED', 'CANCELLED') OR (status_detail ->> 'code') IS NOT NULL",
            name="failure_has_reason",
        ),
        CheckConstraint(
            "plan_sha256 ~ '^[0-9a-f]{64}$' AND input_manifest_sha256 ~ '^[0-9a-f]{64}$' "
            "AND mesh_sha256 ~ '^[0-9a-f]{64}$' "
            "AND environment_image ~ '^sha256:[0-9a-f]{64}$'",
            name="hashes",
        ),
        # Submitting twice cannot create two live attempts for one approval.
        Index(
            "uq_executions_one_active",
            "proposal_id",
            unique=True,
            postgresql_where=text("status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED')"),
        ),
        Index(None, "status", "created_at"),
    )
    proposal_id: Mapped[uuid.UUID]
    revision_id: Mapped[uuid.UUID] = mapped_column(index=True)
    configuration_sha256: Mapped[str] = mapped_column(SHA256)
    configuration_approval_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("approvals.id"))
    requested_by: Mapped[str] = mapped_column(String(200))
    identity_kind: Mapped[str] = mapped_column(String(30), default=LOCAL_DEVELOPMENT_IDENTITY)
    status: Mapped[str] = mapped_column(String(30), default=ExecutionStatus.PREPARING.value)
    status_detail: Mapped[Json | None]
    # Written once, when preparation succeeds.
    origin: Mapped[str | None] = mapped_column(String(20))
    plan: Mapped[Json | None]
    plan_sha256: Mapped[str | None] = mapped_column(SHA256)
    input_manifest_sha256: Mapped[str | None] = mapped_column(SHA256)
    mesh_sha256: Mapped[str | None] = mapped_column(SHA256)
    environment_image: Mapped[str | None] = mapped_column(String(200))
    solver_name: Mapped[str | None] = mapped_column(String(100))
    solver_version: Mapped[str | None] = mapped_column(String(200))
    # The worker that holds this execution now, or held it last.
    worker: Mapped[str | None] = mapped_column(String(100))
    claim_token: Mapped[uuid.UUID | None]
    claimed_at: Mapped[datetime | None]
    heartbeat_at: Mapped[datetime | None]
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    revision: Mapped[CaseRevision] = relationship(
        primaryjoin="foreign(Execution.revision_id) == CaseRevision.id", viewonly=True
    )
    authorisation: Mapped["ExecutionAuthorisation | None"] = relationship(viewonly=True)
    run: Mapped["SimulationRun | None"] = relationship(viewonly=True)

    @property
    def run_id(self) -> uuid.UUID | None:
        return self.run.id if self.run else None


class ExecutionAuthorisation(Record, Base):
    """One human decision about one execution plan. It cannot be used for another."""

    __tablename__ = "execution_authorisations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["execution_id", "plan_sha256"], ["executions.id", "executions.plan_sha256"]
        ),
        UniqueConstraint("execution_id"),
        one_of("decision", Decision),
        one_of("scope", [EXECUTION_SCOPE]),
        one_of("identity_kind", [LOCAL_DEVELOPMENT_IDENTITY]),
    )
    execution_id: Mapped[uuid.UUID]
    plan_sha256: Mapped[str] = mapped_column(SHA256)
    decision: Mapped[str] = mapped_column(String(20))
    scope: Mapped[str] = mapped_column(String(20), default=EXECUTION_SCOPE)
    reviewer: Mapped[str] = mapped_column(String(200))
    identity_kind: Mapped[str] = mapped_column(String(30), default=LOCAL_DEVELOPMENT_IDENTITY)
    comment: Mapped[str | None]


class ExecutionEvent(Base):
    """Every status an execution has had. Written by a trigger, never by the application."""

    __tablename__ = "execution_events"
    execution_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("executions.id"), primary_key=True)
    sequence: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    from_status: Mapped[str | None] = mapped_column(String(30))
    to_status: Mapped[str] = mapped_column(String(30))
    actor: Mapped[str] = mapped_column(String(63))
    worker: Mapped[str | None] = mapped_column(String(100))
    detail: Mapped[Json]
    occurred_at: Mapped[datetime]


class SimulationRun(Record, Base):
    __tablename__ = "simulation_runs"
    __table_args__ = (
        one_of("status", RunStatus),
        one_of("origin", RunOrigin),
        # A run is either a historical record or the outcome of one execution.
        CheckConstraint(
            "(origin = 'archived') = (execution_id IS NULL) "
            "AND (origin = 'archived') = (archive_reference IS NOT NULL)",
            name="origin_link",
        ),
        CheckConstraint(
            "status IN ('COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED')", name="is_finished"
        ),
        CheckConstraint(
            "origin = 'archived' OR (environment_image IS NOT NULL "
            "AND input_manifest_sha256 IS NOT NULL AND input_manifest IS NOT NULL)",
            name="execution_is_identified",
        ),
        CheckConstraint(
            "status <> 'INTERRUPTED' OR failure IS NOT NULL", name="interrupted_has_reason"
        ),
        CheckConstraint("status <> 'COMPLETED' OR exit_code = 0", name="completed_exit_code"),
        CheckConstraint("status <> 'FAILED' OR failure IS NOT NULL", name="failed_has_reason"),
        CheckConstraint("started_at IS NULL OR completed_at >= started_at", name="time_order"),
        CheckConstraint(
            "input_manifest_sha256 IS NULL OR input_manifest_sha256 ~ '^[0-9a-f]{64}$'",
            name="input_manifest_sha256",
        ),
        Index(None, "status"),
    )
    revision_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("case_revisions.id"), index=True)
    origin: Mapped[str] = mapped_column(String(20))
    archive_reference: Mapped[str | None] = mapped_column(String(200), unique=True)
    # Unique: one execution can have at most one outcome.
    execution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("executions.id"), unique=True)
    status: Mapped[str] = mapped_column(String(20))
    solver_name: Mapped[str] = mapped_column(String(100))
    solver_version: Mapped[str] = mapped_column(String(200))
    environment_image: Mapped[str | None] = mapped_column(String(200))
    input_manifest_sha256: Mapped[str | None] = mapped_column(SHA256)
    input_manifest: Mapped[Json | None]
    started_at: Mapped[datetime | None]
    completed_at: Mapped[datetime | None]
    exit_code: Mapped[int | None]
    failure: Mapped[str | None]
    provenance: Mapped[Json]
    revision: Mapped[CaseRevision] = relationship(lazy="joined", innerjoin=True)


class RunEvent(Record, Base):
    __tablename__ = "run_events"
    __table_args__ = (
        UniqueConstraint("run_id", "sequence"),
        CheckConstraint("sequence > 0", name="sequence"),
    )
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_runs.id"))
    sequence: Mapped[int]
    event_type: Mapped[str] = mapped_column(String(100))
    occurred_at: Mapped[datetime]
    detail: Mapped[Json]


class Assessment(Record, Base):
    __tablename__ = "assessments"
    __table_args__ = (
        UniqueConstraint("run_id", "method_version"),
        UniqueConstraint("id", "run_id"),
        one_of("numerical_convergence", Convergence),
        one_of("physical_validation_status", PhysicalValidation),
        CheckConstraint(
            "numerical_convergence <> 'converged' OR (stable_from_iteration IS NOT NULL "
            "AND final_window IS NOT NULL AND cl IS NOT NULL AND cd IS NOT NULL "
            "AND cl_peak_to_peak IS NOT NULL AND cd_peak_to_peak IS NOT NULL "
            "AND yplus_min IS NOT NULL AND yplus_mean IS NOT NULL AND yplus_max IS NOT NULL "
            "AND pressure_integration IS NOT NULL)",
            name="converged_is_complete",
        ),
        CheckConstraint(
            "numerical_convergence = 'converged' OR jsonb_array_length(reasons) > 0",
            name="failure_has_reason",
        ),
    )
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_runs.id"))
    method_version: Mapped[str] = mapped_column(String(50))
    numerical_convergence: Mapped[str] = mapped_column(String(20))
    physical_validation_status: Mapped[str] = mapped_column(String(20))
    reasons: Mapped[list[Any]]
    criteria: Mapped[Json]
    stable_from_iteration: Mapped[int | None]
    final_window: Mapped[Json | None]
    cl: Mapped[float | None]
    cd: Mapped[float | None]
    cl_peak_to_peak: Mapped[float | None]
    cd_peak_to_peak: Mapped[float | None]
    yplus_min: Mapped[float | None]
    yplus_mean: Mapped[float | None]
    yplus_max: Mapped[float | None]
    pressure_integration: Mapped[Json | None]
    surface: Mapped[Json | None]
    pitching_moment: Mapped[Json | None]
    warnings: Mapped[list[Any]]


class Artifact(Record, Base):
    """Metadata only. File contents stay in the storage roots, outside the database."""

    __tablename__ = "artifacts"
    __table_args__ = (
        ForeignKeyConstraint(["assessment_id", "run_id"], ["assessments.id", "assessments.run_id"]),
        UniqueConstraint("run_id", "storage_root", "relative_path"),
        UniqueConstraint("run_id", "name"),
        one_of("availability", Availability),
        CheckConstraint(
            "(availability = 'available' AND storage_root IS NOT NULL "
            "AND relative_path IS NOT NULL AND sha256 IS NOT NULL "
            "AND size_bytes IS NOT NULL AND content_type IS NOT NULL) OR "
            "(availability = 'unavailable' AND storage_root IS NULL AND relative_path IS NULL "
            "AND unavailable_reason IS NOT NULL)",
            name="location",
        ),
        CheckConstraint(
            "relative_path IS NULL OR (relative_path !~ '^/' "
            "AND relative_path !~ '(^|/)\\.\\.(/|$)' AND relative_path !~ '\\\\')",
            name="relative_path",
        ),
        CheckConstraint("sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'", name="sha256"),
        CheckConstraint("size_bytes IS NULL OR size_bytes >= 0", name="size_bytes"),
    )
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_runs.id"))
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(200))
    artifact_type: Mapped[str] = mapped_column(String(50))
    availability: Mapped[str] = mapped_column(String(20))
    unavailable_reason: Mapped[str | None]
    storage_root: Mapped[str | None] = mapped_column(String(50))
    relative_path: Mapped[str | None] = mapped_column(String(500))
    sha256: Mapped[str | None] = mapped_column(SHA256)
    content_type: Mapped[str | None] = mapped_column(String(100))
    size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    provenance: Mapped[Json]


class IdempotencyKey(Base):
    """The first response to a mutation, returned again when the same request repeats."""

    __tablename__ = "idempotency_keys"
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    operation: Mapped[str] = mapped_column(String(200))
    request_sha256: Mapped[str] = mapped_column(SHA256)
    response: Mapped[Json | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
