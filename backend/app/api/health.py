# SPDX-License-Identifier: Apache-2.0
"""Liveness and readiness."""

import logging

from fastapi import APIRouter, Request, Response
from sqlalchemy.exc import SQLAlchemyError

from app.persistence.database import current_revision, head_revision
from app.schemas.responses import Health, Readiness

router = APIRouter(prefix="/health", tags=["health"])
logger = logging.getLogger("app")


@router.get("/live", summary="The process is running")
def live() -> Health:
    return Health()


@router.get(
    "/ready",
    summary="The database, migrations and evidence are usable",
    responses={503: {"model": Readiness}},
)
def ready(request: Request, response: Response) -> Readiness:
    state = request.app.state
    checks = {"database": False, "migrations": False, "evidence": state.store.available()}
    try:
        revision = current_revision(state.engine)
        checks |= {"database": True, "migrations": revision == head_revision()}
    except SQLAlchemyError as error:
        logger.warning("Not ready: %s", type(error).__name__)
    if all(checks.values()):
        return Readiness(status="ready", checks=checks)
    response.status_code = 503
    return Readiness(status="not_ready", checks=checks)
