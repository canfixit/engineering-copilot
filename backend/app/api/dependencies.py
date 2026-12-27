# SPDX-License-Identifier: Apache-2.0
"""Objects that endpoints receive. `reviewer` is where authentication would plug in."""

import json
from collections.abc import Iterator
from typing import Annotated, Any

from fastapi import Depends, Header, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.adapters.storage import EvidenceStore
from app.api.origin import is_json
from app.core.errors import Unprocessable


def get_session(request: Request) -> Iterator[Session]:
    with request.app.state.sessions() as session:
        yield session


def get_store(request: Request) -> EvidenceStore:
    return request.app.state.store


def get_reviewer(request: Request) -> str:
    """The configured local label. Clients cannot choose it, and it proves nothing.

    A deployment with real users would replace this with an authenticated principal and
    record a different `identity_kind`.
    """
    return request.app.state.settings.reviewer


async def no_fields(request: Request) -> None:
    """For an action without a body. `{}` is accepted, and anything more is not ignored."""
    data = await request.body()
    if not data:
        return
    try:
        empty = is_json(request.headers) and json.loads(data) == {}
    except (ValueError, RecursionError):
        empty = False
    if not empty:
        message = "This action takes no fields. Send no body, or {} as application/json."
        raise Unprocessable(message, code="invalid_request")


class Paging(BaseModel):
    limit: int = 20
    offset: int = 0

    def of(self, session: Session, query: Select[Any]) -> dict[str, Any]:
        total = session.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
        items = session.scalars(query.limit(self.limit).offset(self.offset)).unique().all()
        return {"items": items, "total": total, "limit": self.limit, "offset": self.offset}


def get_paging(
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> Paging:
    return Paging(limit=limit, offset=offset)


SessionDep = Annotated[Session, Depends(get_session)]
StoreDep = Annotated[EvidenceStore, Depends(get_store)]
ReviewerDep = Annotated[str, Depends(get_reviewer)]
PagingDep = Annotated[Paging, Depends(get_paging)]
IdempotencyKeyDep = Annotated[
    str | None,
    Header(
        alias="Idempotency-Key",
        min_length=8,
        max_length=200,
        pattern=r"^[A-Za-z0-9._:-]+$",
        description="Optional. Repeating a request with the same key returns the first "
        "response instead of acting twice.",
    ),
]


def mark_replay(response: Response, replayed: bool) -> None:
    if replayed:
        response.headers["Idempotency-Replayed"] = "true"
