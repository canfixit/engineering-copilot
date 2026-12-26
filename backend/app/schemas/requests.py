# SPDX-License-Identifier: Apache-2.0
"""Request bodies. Unknown fields, wrong units and non-finite numbers are rejected."""

import uuid
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


def _no_nul(text: str) -> str:
    if "\0" in text:
        raise ValueError("must not contain a NUL character")
    return text


def _not_blank(text: str) -> str:
    if not text.strip():
        raise ValueError("must not be blank")
    return text.strip()


Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Name = Annotated[str, Field(max_length=200), AfterValidator(_no_nul), AfterValidator(_not_blank)]
FreeText = Annotated[str, Field(max_length=5000), AfterValidator(_no_nul)]
Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectCreate(Request):
    name: Name
    description: FreeText | None = None
    model_config = ConfigDict(json_schema_extra={"examples": [{"name": "Wing section study"}]})


class CaseCreate(Request):
    project_id: uuid.UUID
    template_id: uuid.UUID
    name: Name
    description: FreeText | None = None


class Angle(Request):
    value: Number
    unit: Literal["deg"]


class Speed(Request):
    value: Number
    unit: Literal["m/s"]


class Density(Request):
    value: Number
    unit: Literal["kg/m^3"]


class KinematicViscosity(Request):
    value: Number
    unit: Literal["m^2/s"]


class Length(Request):
    value: Number
    unit: Literal["m"]


class Area(Request):
    value: Number
    unit: Literal["m^2"]


class Dimensionless(Request):
    value: Number
    unit: Literal["1"] = "1"


class Parameters(Request):
    """Every quantity states its unit. Omitted ones use the template's default."""

    angle_of_attack: Angle
    freestream_velocity: Speed | None = None
    density: Density | None = None
    kinematic_viscosity: KinematicViscosity | None = None
    chord: Length | None = None
    span: Length | None = None
    mesh: Annotated[str, Field(pattern=r"^[a-z0-9_-]{1,50}$")] = "revised"
    reference_area: Area | None = Field(
        None, description="Optional. Checked against chord x span, never used as an input."
    )
    reynolds_number: Dimensionless | None = Field(
        None, description="Optional. Checked against the calculated value, never used as an input."
    )
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "angle_of_attack": {"value": 5, "unit": "deg"},
                    "freestream_velocity": {"value": 30, "unit": "m/s"},
                }
            ]
        }
    )


class RevisionCreate(Request):
    parameters: Parameters


class ProposalCreate(Request):
    case_id: uuid.UUID
    parameters: Parameters
    original_request: FreeText | None = Field(
        None,
        description="The request in the requester's own words. Stored for the record, "
        "never interpreted.",
    )


class DecisionCreate(Request):
    configuration_sha256: Sha256 = Field(
        description="The hash shown with the proposal you reviewed. A different one is refused."
    )
    comment: FreeText | None = None


class ExecutionCreate(Request):
    proposal_id: uuid.UUID = Field(description="An approved proposal.")


class ExecutionDecisionCreate(Request):
    plan_sha256: Sha256 = Field(
        description="The hash of the plan you reviewed. A different one is refused."
    )
    comment: FreeText | None = None


class ExecutionCancel(Request):
    comment: FreeText | None = None


class ComparisonCreate(Request):
    reference_run_id: uuid.UUID
    other_run_id: uuid.UUID
