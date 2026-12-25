# SPDX-License-Identifier: Apache-2.0
"""Publish the template definitions that the code supports. Runs with migrations."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict
from app.domain.configuration import template_definition
from app.persistence.models import CaseTemplate


def template_id(key: str, version: str) -> uuid.UUID:
    """The same in every database, so documentation can refer to it."""
    path = f"canfixit/engineering-copilot/templates/{key}/{version}"
    return uuid.uuid5(uuid.NAMESPACE_URL, f"https://github.com/{path}")


def sync_templates(session: Session) -> str:
    """Add the current template version. A published version never changes."""
    definition = template_definition()
    stored = session.scalar(
        select(CaseTemplate).where(
            CaseTemplate.key == definition["key"], CaseTemplate.version == definition["version"]
        )
    )
    name = f"{definition['key']} {definition['version']}"
    if stored is None:
        session.add(
            CaseTemplate(id=template_id(definition["key"], definition["version"]), **definition)
        )
        return f"Template {name} added"
    if any(getattr(stored, key) != value for key, value in definition.items()):
        raise Conflict(f"Template {name} differs from its published definition. Use a new version.")
    return f"Template {name} unchanged"
