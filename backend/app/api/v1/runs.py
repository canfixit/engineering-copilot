# SPDX-License-Identifier: Apache-2.0
"""Historical runs, their evidence, and comparisons. Nothing here starts a solver."""

import uuid

from fastapi import APIRouter, Response
from sqlalchemy import select

from app.api.dependencies import PagingDep, SessionDep, StoreDep
from app.domain.states import RunStatus
from app.persistence.models import Artifact, CaseRevision, RunEvent, SimulationRun
from app.schemas.requests import ComparisonCreate
from app.schemas.responses import (
    ArtifactOut,
    AssessmentOut,
    ComparisonOut,
    Page,
    RunEventOut,
    RunOut,
)
from app.services import results
from app.services.workflow import get_or_404

router = APIRouter()


@router.get("/runs", tags=["runs"], response_model=Page[RunOut])
def list_runs(
    session: SessionDep,
    paging: PagingDep,
    case_id: uuid.UUID | None = None,
    status: RunStatus | None = None,
):
    query = select(SimulationRun).order_by(SimulationRun.completed_at, SimulationRun.id)
    if case_id is not None:
        query = query.where(
            SimulationRun.revision_id.in_(
                select(CaseRevision.id).where(CaseRevision.case_id == case_id)
            )
        )
    if status is not None:
        query = query.where(SimulationRun.status == status)
    return paging.of(session, query)


@router.get("/runs/{run_id}", tags=["runs"], response_model=RunOut)
def get_run(run_id: uuid.UUID, session: SessionDep):
    return get_or_404(session, SimulationRun, run_id, "Run")


@router.get("/runs/{run_id}/events", tags=["runs"], response_model=Page[RunEventOut])
def list_run_events(run_id: uuid.UUID, session: SessionDep, paging: PagingDep):
    get_or_404(session, SimulationRun, run_id, "Run")
    query = select(RunEvent).where(RunEvent.run_id == run_id).order_by(RunEvent.sequence)
    return paging.of(session, query)


@router.get("/runs/{run_id}/assessment", tags=["runs"], response_model=AssessmentOut)
def get_run_assessment(run_id: uuid.UUID, session: SessionDep):
    return results.get_assessment(session, run_id)


@router.get("/runs/{run_id}/artifacts", tags=["evidence"], response_model=Page[ArtifactOut])
def list_run_artifacts(run_id: uuid.UUID, session: SessionDep, paging: PagingDep):
    """Evidence metadata, including evidence that is known to be unavailable."""
    get_or_404(session, SimulationRun, run_id, "Run")
    query = select(Artifact).where(Artifact.run_id == run_id).order_by(Artifact.name)
    return paging.of(session, query)


@router.get(
    "/artifacts/{artifact_id}/content",
    tags=["evidence"],
    response_class=Response,
    responses={200: {"content": {"application/octet-stream": {}}}},
    summary="Download an evidence file after checking its checksum",
)
def get_artifact_content(artifact_id: uuid.UUID, session: SessionDep, store: StoreDep):
    artifact, data = results.read_artifact(session, store, artifact_id)
    filename = artifact.name.rsplit("/", 1)[-1]
    return Response(
        data,
        media_type=artifact.content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "ETag": f'"{artifact.sha256}"',
        },
    )


@router.post(
    "/comparisons",
    tags=["comparisons"],
    response_model=ComparisonOut,
    summary="Compare two runs, or explain why the comparison is withheld",
)
def compare_runs(data: ComparisonCreate, session: SessionDep, store: StoreDep):
    """Calculated from stored records each time and not saved. A withheld comparison is a
    normal answer: status 200, `status: withheld`, reasons, and no coefficients."""
    return results.compare_runs(session, store, data.reference_run_id, data.other_run_id)
