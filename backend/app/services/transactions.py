# SPDX-License-Identifier: Apache-2.0
"""One transaction per mutation, with optional protection against repeated requests."""

from collections.abc import Callable
from typing import Any, NamedTuple

from pydantic import BaseModel
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.errors import Conflict
from app.domain.configuration import sha256_json
from app.persistence.models import IdempotencyKey


class Outcome(NamedTuple):
    body: dict[str, Any]
    replayed: bool


def mutate(
    session: Session,
    operation: str,
    key: str | None,
    request: dict[str, Any],
    action: Callable[[], BaseModel],
) -> Outcome:
    """Run `action` and commit, or return the first response for a repeated key.

    A second request with the same key waits for the first to finish. If the first
    fails, everything rolls back, including the key, so it can be tried again.
    """
    with session.begin():
        if key is None:
            return Outcome(action().model_dump(mode="json"), False)
        digest = sha256_json(request)
        reserve = insert(IdempotencyKey).values(key=key, operation=operation, request_sha256=digest)
        reserved = session.scalar(reserve.on_conflict_do_nothing().returning(IdempotencyKey.key))
        stored = session.get_one(IdempotencyKey, key)
        if reserved is None:
            if (stored.operation, stored.request_sha256) != (operation, digest):
                raise Conflict(
                    "This Idempotency-Key was already used for a different request.",
                    code="idempotency_key_reused",
                )
            if stored.response is None:  # pragma: no cover - rolled back with its transaction
                raise Conflict("The original request has no stored response.")
            return Outcome(stored.response, True)
        stored.response = action().model_dump(mode="json")
        return Outcome(stored.response, False)
