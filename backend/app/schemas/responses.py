# SPDX-License-Identifier: Apache-2.0
"""Response bodies. All times are UTC."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field

from app.domain.states import (
    Availability,
    Convergence,
    Decision,
    ExecutionStatus,
    PhysicalValidation,
    ProposalStatus,
    RunOrigin,
    RunStatus,
)


class Response(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page[T](BaseModel):
    items: list[T]
    total: int
    limit: int
    offset: int


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[Any] = []


class ErrorResponse(BaseModel):
    error: ErrorBody


class ProjectOut(Response):
    id: uuid.UUID
    name: str
    description: str | None
    origin: Literal["user", "archive"]
    created_at: datetime


class TemplateOut(Response):
    id: uuid.UUID
    key: str
    version: str
    name: str
    solver: str
    parameters: dict[str, Any]
    capabilities: dict[str, Any]
    definition_sha256: str
    created_at: datetime


class CaseOut(Response):
    id: uuid.UUID
    project_id: uuid.UUID
    template_id: uuid.UUID
    name: str
    description: str | None
    created_at: datetime


class RevisionOut(Response):
    id: uuid.UUID
    case_id: uuid.UUID
    revision_number: int
    origin: Literal["user", "archive"]
    angle_of_attack_deg: float
    freestream_velocity_m_s: float
    density_kg_m3: float
    kinematic_viscosity_m2_s: float
    chord_m: float
    span_m: float
    reference_area_m2: float
    reynolds_number: float
    mesh_cells: int
    configuration: dict[str, Any]
    configuration_sha256: str
    created_at: datetime


class DecisionOut(Response):
    id: uuid.UUID
    proposal_id: uuid.UUID
    revision_id: uuid.UUID
    configuration_sha256: str
    decision: Decision
    scope: Literal["configuration"] = Field(
        description="Approval of a configuration. It does not authorise a solver run."
    )
    reviewer: str
    identity_kind: Literal["local_development"] = Field(
        description="The reviewer is a local label. Nobody was authenticated."
    )
    comment: str | None
    created_at: datetime


class ProposalOut(Response):
    id: uuid.UUID
    case_id: uuid.UUID
    status: ProposalStatus
    original_request: str | None
    requested_parameters: dict[str, Any]
    base_revision_id: uuid.UUID | None
    proposed_revision_id: uuid.UUID | None
    proposed_revision: RevisionOut | None
    differences: list[dict[str, Any]] | None
    validation: dict[str, Any] | None
    decision: DecisionOut | None
    created_at: datetime
    updated_at: datetime


class RunOut(Response):
    id: uuid.UUID
    revision_id: uuid.UUID
    origin: RunOrigin = Field(
        description="'archived' runs are historical records that this application did not run. "
        "'executed' runs used the packaged solver. 'synthetic' runs are test data, not CFD."
    )
    execution_id: uuid.UUID | None = Field(description="Null for archived runs.")
    archive_reference: str | None
    status: RunStatus = Field(description="Execution only. Says nothing about convergence.")
    solver_name: str
    solver_version: str
    environment_image: str | None
    input_manifest_sha256: str | None
    started_at: datetime | None
    completed_at: datetime | None
    exit_code: int | None
    failure: str | None
    provenance: dict[str, Any]
    recorded_at: datetime = Field(
        validation_alias="created_at", description="When this record was imported or created."
    )


class AuthorisationOut(Response):
    id: uuid.UUID
    execution_id: uuid.UUID
    plan_sha256: str
    decision: Decision
    scope: Literal["execution"] = Field(
        description="Permission for one attempt with this exact plan. The launcher still "
        "requires a typed approval at the terminal."
    )
    reviewer: str
    identity_kind: Literal["local_development"] = Field(
        description="The reviewer is a local label. Nobody was authenticated."
    )
    comment: str | None
    created_at: datetime


class ExecutionOut(Response):
    id: uuid.UUID
    proposal_id: uuid.UUID
    revision_id: uuid.UUID
    configuration_sha256: str
    configuration_approval_id: uuid.UUID
    status: ExecutionStatus = Field(
        description="Progress of this attempt only. Says nothing about convergence."
    )
    status_detail: dict[str, Any] | None = Field(
        description="Why it has this status. Failures and cancellations have a `code`."
    )
    result_origin: Literal["executed", "synthetic"] | None = Field(
        # Read from a record, or from the stored response to a repeated request.
        validation_alias=AliasChoices("origin", "result_origin"),
        description="Known once prepared. 'synthetic' means the solver is a test stub.",
    )
    plan_sha256: str | None
    input_manifest_sha256: str | None
    mesh_sha256: str | None
    environment_image: str | None
    solver_name: str | None
    solver_version: str | None
    requested_by: str
    authorisation: AuthorisationOut | None
    worker: str | None
    claimed_at: datetime | None
    heartbeat_at: datetime | None
    run_id: uuid.UUID | None = Field(
        description="The recorded outcome. Null if no solver was launched or none has ended."
    )
    created_at: datetime
    updated_at: datetime


class PlanOut(Response):
    execution_id: uuid.UUID = Field(validation_alias="id")
    plan_sha256: str = Field(description="Send this back to authorise or reject the plan.")
    plan: dict[str, Any]


class ExecutionEventOut(Response):
    sequence: int
    from_status: ExecutionStatus | None
    to_status: ExecutionStatus
    actor: str = Field(description="The database role: ec_app is the API, ec_worker the worker.")
    worker: str | None
    detail: dict[str, Any]
    occurred_at: datetime


class RunEventOut(Response):
    sequence: int
    event_type: str
    occurred_at: datetime
    detail: dict[str, Any]


class AssessmentOut(Response):
    id: uuid.UUID
    run_id: uuid.UUID
    method_version: str
    numerical_convergence: Convergence
    physical_validation_status: PhysicalValidation
    reasons: list[Any]
    criteria: dict[str, Any]
    stable_from_iteration: int | None
    final_window: dict[str, Any] | None
    cl: float | None
    cd: float | None
    cl_peak_to_peak: float | None
    cd_peak_to_peak: float | None
    yplus_min: float | None
    yplus_mean: float | None
    yplus_max: float | None
    pressure_integration: dict[str, Any] | None
    surface: dict[str, Any] | None
    pitching_moment: dict[str, Any] | None
    warnings: list[Any]
    created_at: datetime


class ArtifactOut(Response):
    id: uuid.UUID
    run_id: uuid.UUID
    assessment_id: uuid.UUID | None
    name: str
    artifact_type: str
    availability: Availability
    unavailable_reason: str | None
    storage_root: str | None
    relative_path: str | None
    sha256: str | None
    content_type: str | None
    size_bytes: int | None
    provenance: dict[str, Any]


class EvidenceReference(BaseModel):
    artifact_id: uuid.UUID
    name: str
    sha256: str | None


class ComparedRun(BaseModel):
    role: Literal["reference", "other"]
    run_id: uuid.UUID
    origin: RunOrigin
    archive_reference: str | None
    case_id: uuid.UUID
    revision_id: uuid.UUID
    revision_number: int
    configuration_sha256: str
    reynolds_number: float
    angle_of_attack_deg: float
    execution_status: RunStatus
    numerical_convergence: Convergence | None
    physical_validation_status: PhysicalValidation | None
    cl: float | None
    cd: float | None
    evidence: list[EvidenceReference]


class Change(BaseModel):
    reference: float
    other: float
    absolute_difference: float = Field(description="Signed: other minus reference.")
    relative_difference: float | None = Field(
        description="absolute_difference / |reference|, or null when the reference is near zero."
    )
    relative_difference_note: str | None


class Differences(BaseModel):
    cl: Change
    cd: Change


class CompatibilityCheck(BaseModel):
    check: str
    passed: bool
    detail: str | None


class ComparisonWarning(BaseModel):
    warning: dict[str, Any]
    run_ids: list[uuid.UUID]


class ComparisonOut(BaseModel):
    status: Literal["compared", "withheld"]
    reasons: list[str]
    runs: list[ComparedRun]
    compatibility: list[CompatibilityCheck]
    differences: Differences | None
    warnings: list[ComparisonWarning]


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class Readiness(BaseModel):
    status: Literal["ready", "not_ready"]
    checks: dict[str, bool]
