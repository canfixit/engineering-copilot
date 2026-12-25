# SPDX-License-Identifier: Apache-2.0
"""One error format for every failure, without internal details."""

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError, IntegrityError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from starlette.exceptions import HTTPException

from app.core.errors import AppError

logger = logging.getLogger("app")
DUPLICATES = {
    "uq_projects_name": "A project with this name already exists.",
    "uq_executions_one_active": "This proposal already has an unfinished execution.",
    "uq_simulation_cases_project_id_name": "The project already has a case with this name.",
}


def body(status: int, code: str, message: str, details: list[Any] | None = None) -> JSONResponse:
    content = {"error": {"code": code, "message": message, "details": details or []}}
    return JSONResponse(content, status_code=status)


def _app_error(_: Request, error: AppError) -> JSONResponse:
    return body(error.status, error.code, error.message, error.details)


def _invalid_request(_: Request, error: RequestValidationError) -> JSONResponse:
    # The offending input is left out: it may be large, private or not valid JSON.
    details = [
        {"location": list(e["loc"]), "message": e["msg"], "type": e["type"]} for e in error.errors()
    ]
    return body(422, "invalid_request", "The request is not valid.", details)


def _http_error(_: Request, error: HTTPException) -> JSONResponse:
    response = body(error.status_code, f"http_{error.status_code}", str(error.detail))
    response.headers.update(error.headers or {})
    return response


def _integrity_error(_: Request, error: IntegrityError) -> JSONResponse:
    constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
    if constraint in DUPLICATES:
        return body(409, "already_exists", DUPLICATES[constraint])
    logger.error("Refused by database constraint %s", constraint)
    return body(409, "conflict", "The request conflicts with stored data.")


def _busy(_: Request, __: Exception) -> JSONResponse:
    return body(503, "database_unavailable", "The database is unavailable or busy. Try again.")


def _database_error(request: Request, error: DBAPIError) -> JSONResponse:
    logger.error("Database error %s", type(error.orig).__name__)
    if isinstance(error, OperationalError):
        return _busy(request, error)
    return body(500, "internal_error", "An internal error occurred.")


def _unexpected(_: Request, error: Exception) -> JSONResponse:
    # The server logs the traceback. The client gets no details.
    return body(500, "internal_error", "An internal error occurred.")


def install(app: FastAPI) -> None:
    app.add_exception_handler(AppError, _app_error)
    app.add_exception_handler(RequestValidationError, _invalid_request)
    app.add_exception_handler(HTTPException, _http_error)
    app.add_exception_handler(IntegrityError, _integrity_error)
    app.add_exception_handler(DBAPIError, _database_error)
    app.add_exception_handler(PoolTimeout, _busy)
    app.add_exception_handler(Exception, _unexpected)
