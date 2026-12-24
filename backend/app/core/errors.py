# SPDX-License-Identifier: Apache-2.0
"""Errors that are safe to show to an API client."""

from typing import Any


class AppError(Exception):
    status = 400
    code = "bad_request"

    def __init__(self, message: str, *, code: str | None = None, details: list[Any] | None = None):
        super().__init__(message)
        self.message = message
        self.code = code or self.code
        self.details = details or []


class NotFound(AppError):
    status = 404
    code = "not_found"


class Conflict(AppError):
    status = 409
    code = "conflict"


class Unprocessable(AppError):
    status = 422
    code = "unprocessable"


class EvidenceError(AppError):
    """Evidence is missing, changed or inconsistent. Never treated as success."""

    status = 409
    code = "evidence_integrity"
