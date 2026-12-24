# SPDX-License-Identifier: Apache-2.0
"""Import the archived baseline. Safe to repeat, and never updates a stored record."""

from collections import Counter

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.archive import Archive, Record
from app.adapters.storage import EvidenceStore
from app.core.errors import AppError, Conflict
from app.domain.configuration import TEMPLATE_KEY, TEMPLATE_VERSION
from app.persistence.models import (
    Artifact,
    Assessment,
    CaseRevision,
    CaseTemplate,
    Project,
    RunEvent,
    SimulationCase,
    SimulationRun,
)

MODELS = {
    "project": Project,
    "case": SimulationCase,
    "revision": CaseRevision,
    "run": SimulationRun,
    "event": RunEvent,
    "assessment": Assessment,
    "artifact": Artifact,
}
IMPORT_LOCK = 0x6E616361  # "naca", so two imports cannot interleave


def import_baseline(session: Session, store: EvidenceStore) -> dict[str, dict[str, int]]:
    """Verify all evidence first, then write everything or nothing."""
    records = Archive(store).records()
    created: Counter[str] = Counter()
    unchanged: Counter[str] = Counter()
    with session.begin():
        session.execute(select(func.pg_advisory_xact_lock(IMPORT_LOCK)))
        template_id = session.scalar(
            select(CaseTemplate.id).where(
                CaseTemplate.key == TEMPLATE_KEY, CaseTemplate.version == TEMPLATE_VERSION
            )
        )
        if template_id is None:
            raise AppError("The case template is missing. Apply the migrations first.")
        for record in records:
            values = dict(record.values)
            if record.kind == "case":
                values["template_id"] = template_id
            stored = session.get(MODELS[record.kind], values["id"])
            if stored is None:
                session.add(MODELS[record.kind](**values))
                session.flush()
                created[record.kind] += 1
            else:
                _require_same(stored, record, values)
                unchanged[record.kind] += 1
    return {k: {"created": created[k], "unchanged": unchanged[k]} for k in MODELS}


def _require_same(stored: object, record: Record, values: dict) -> None:
    changed = [name for name, value in values.items() if getattr(stored, name) != value]
    if changed:
        raise Conflict(
            f"Stored {record.kind} {values['id']} differs from the archive: {', '.join(changed)}"
        )
