# SPDX-License-Identifier: Apache-2.0
from fastapi import APIRouter

from app.api.v1 import executions, projects, proposals, runs
from app.schemas.responses import ErrorResponse

router = APIRouter(
    prefix="/api/v1",
    responses={
        404: {"model": ErrorResponse, "description": "Not found"},
        409: {"model": ErrorResponse, "description": "Conflicts with the current state"},
        422: {"model": ErrorResponse, "description": "Invalid request"},
    },
)
for module in (projects, proposals, executions, runs):
    router.include_router(module.router)
