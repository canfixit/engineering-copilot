# SPDX-License-Identifier: Apache-2.0
"""Projects, templates, cases and revisions."""

import uuid

from fastapi import APIRouter, Response
from sqlalchemy import select

from app.api.dependencies import IdempotencyKeyDep, PagingDep, SessionDep, mark_replay
from app.persistence.models import CaseRevision, CaseTemplate, Project, SimulationCase
from app.schemas.requests import CaseCreate, ProjectCreate, RevisionCreate
from app.schemas.responses import CaseOut, Page, ProjectOut, RevisionOut, TemplateOut
from app.services import workflow
from app.services.transactions import mutate

router = APIRouter()


@router.post("/projects", status_code=201, tags=["projects"], response_model=ProjectOut)
def create_project(
    data: ProjectCreate, session: SessionDep, response: Response, key: IdempotencyKeyDep = None
):
    def action() -> ProjectOut:
        return ProjectOut.model_validate(
            workflow.create_project(session, data.name, data.description)
        )

    result = mutate(session, "create_project", key, data.model_dump(mode="json"), action)
    mark_replay(response, result.replayed)
    return result.body


@router.get("/projects", tags=["projects"], response_model=Page[ProjectOut])
def list_projects(session: SessionDep, paging: PagingDep):
    return paging.of(session, select(Project).order_by(Project.created_at, Project.id))


@router.get("/projects/{project_id}", tags=["projects"], response_model=ProjectOut)
def get_project(project_id: uuid.UUID, session: SessionDep):
    return workflow.get_or_404(session, Project, project_id, "Project")


@router.get("/templates", tags=["templates"], response_model=Page[TemplateOut])
def list_templates(session: SessionDep, paging: PagingDep):
    return paging.of(session, select(CaseTemplate).order_by(CaseTemplate.key, CaseTemplate.version))


@router.get("/templates/{template_id}", tags=["templates"], response_model=TemplateOut)
def get_template(template_id: uuid.UUID, session: SessionDep):
    return workflow.get_or_404(session, CaseTemplate, template_id, "Template")


@router.post("/cases", status_code=201, tags=["cases"], response_model=CaseOut)
def create_case(
    data: CaseCreate, session: SessionDep, response: Response, key: IdempotencyKeyDep = None
):
    def action() -> CaseOut:
        return CaseOut.model_validate(workflow.create_case(session, **data.model_dump()))

    result = mutate(session, "create_case", key, data.model_dump(mode="json"), action)
    mark_replay(response, result.replayed)
    return result.body


@router.get("/cases", tags=["cases"], response_model=Page[CaseOut])
def list_cases(session: SessionDep, paging: PagingDep, project_id: uuid.UUID | None = None):
    query = select(SimulationCase).order_by(SimulationCase.created_at, SimulationCase.id)
    if project_id is not None:
        query = query.where(SimulationCase.project_id == project_id)
    return paging.of(session, query)


@router.get("/cases/{case_id}", tags=["cases"], response_model=CaseOut)
def get_case(case_id: uuid.UUID, session: SessionDep):
    return workflow.get_or_404(session, SimulationCase, case_id, "Case")


@router.post(
    "/cases/{case_id}/revisions",
    status_code=201,
    tags=["revisions"],
    response_model=RevisionOut,
    summary="Store a validated configuration snapshot",
)
def create_revision(
    case_id: uuid.UUID,
    data: RevisionCreate,
    session: SessionDep,
    response: Response,
    key: IdempotencyKeyDep = None,
):
    """The revision is not approved. Approval goes through a proposal."""
    request = data.model_dump(mode="json", exclude_none=True)

    def action() -> RevisionOut:
        return RevisionOut.model_validate(
            workflow.create_revision(session, case_id, request["parameters"])
        )

    result = mutate(session, f"create_revision:{case_id}", key, request, action)
    mark_replay(response, result.replayed)
    return result.body


@router.get("/cases/{case_id}/revisions", tags=["revisions"], response_model=Page[RevisionOut])
def list_revisions(case_id: uuid.UUID, session: SessionDep, paging: PagingDep):
    workflow.get_or_404(session, SimulationCase, case_id, "Case")
    query = (
        select(CaseRevision)
        .where(CaseRevision.case_id == case_id)
        .order_by(CaseRevision.revision_number)
    )
    return paging.of(session, query)
