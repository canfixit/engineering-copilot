# SPDX-License-Identifier: Apache-2.0
"""Maintenance commands: python -m app.cli migrate | import-baseline"""

import argparse
import json
import sys
from collections.abc import Iterator
from contextlib import contextmanager

from alembic import command
from sqlalchemy.orm import Session

from app.adapters.storage import EvidenceStore
from app.core.config import Settings
from app.core.errors import AppError
from app.persistence.database import alembic_config, make_engine, session_factory
from app.services.importer import import_baseline
from app.services.templates import sync_templates


@contextmanager
def open_session(settings: Settings) -> Iterator[Session]:
    engine = make_engine(settings)
    try:
        with session_factory(engine)() as session:
            yield session
    finally:
        engine.dispose()


def migrate(settings: Settings) -> None:
    """Needs the schema owner's credentials."""
    command.upgrade(alembic_config(), "head")
    with open_session(settings) as session, session.begin():
        print(sync_templates(session))
    print("PASS: the schema is up to date.")


def run_import(settings: Settings) -> None:
    with open_session(settings) as session:
        counts = import_baseline(session, EvidenceStore(settings.evidence_roots))
    print(json.dumps(counts, indent=2))
    new = sum(c["created"] for c in counts.values())
    print(f"PASS: archived evidence verified, {new} records added. No solver was run.")


COMMANDS = {"migrate": migrate, "import-baseline": run_import}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    try:
        COMMANDS[parser.parse_args().command](Settings.from_env())
    except AppError as error:
        sys.exit("\n".join([f"FAILED: {error.message}", *map(str, error.details)]))


if __name__ == "__main__":
    main()
