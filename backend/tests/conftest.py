# SPDX-License-Identifier: Apache-2.0
"""Every database test gets its own real PostgreSQL database, copied from a template."""

import itertools
import os
import tempfile
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import psycopg
import pytest
from fastapi.testclient import TestClient

from app import cli
from app.adapters.archive import archive_id
from app.adapters.storage import EvidenceStore
from app.core.config import Settings
from app.main import create_app
from app.persistence.database import make_engine, session_factory
from app.services.worker import Worker

HOST = os.environ["EC_DB_HOST"]
EVIDENCE = {"baseline": Path("/evidence/baseline"), "examples": Path("/evidence/examples")}
RUNS = {name: str(archive_id("run", name)) for name in ("aoa0", "aoa5", "aoa0-failed")}
counter = itertools.count(1)
# Test files can run at the same time on one server.
PREFIX = f"t{uuid.uuid4().hex[:8]}"


def admin(statement: str, database: str = "postgres") -> None:
    with psycopg.connect(
        host=HOST,
        user="postgres",
        password=os.environ["POSTGRES_PASSWORD"],
        dbname=database,
        autocommit=True,
    ) as connection:
        connection.execute(statement)


def settings_for(name: str, role: str = "app", evidence: dict | None = None) -> Settings:
    return Settings(
        db_host=HOST,
        db_name=name,
        db_user=f"ec_{role}",
        db_password=os.environ[f"EC_{role.upper()}_PASSWORD"],
        evidence_roots=evidence or EVIDENCE,
        reviewer="test-reviewer",
    )


def migrate(name: str) -> None:
    """Exactly what the migrate service does, including reading the environment."""
    settings = settings_for(name, "owner")
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("EC_DB_NAME", name)
        patch.setenv("EC_DB_USER", settings.db_user)
        patch.setenv("EC_DB_PASSWORD", settings.db_password)
        cli.migrate(settings)


def create_database(name: str, template: str = "template1") -> None:
    """With the same access rules as docker/postgres/10-roles.sh."""
    admin(f"CREATE DATABASE {name} TEMPLATE {template} OWNER ec_owner")
    admin(f"REVOKE ALL ON DATABASE {name} FROM PUBLIC")
    admin(f"GRANT CONNECT ON DATABASE {name} TO ec_app, ec_worker")


@pytest.fixture
def empty_database() -> Iterator[str]:
    name = f"{PREFIX}_empty_{next(counter)}"
    create_database(name)
    yield name
    admin(f"DROP DATABASE {name} WITH (FORCE)")


@pytest.fixture(scope="session")
def migrated() -> str:
    name = f"{PREFIX}_migrated"
    create_database(name)
    migrate(name)
    return name


@pytest.fixture(scope="session")
def imported(migrated: str) -> str:
    name = f"{PREFIX}_imported"
    create_database(name, migrated)
    cli.run_import(settings_for(name))
    return name


def environment(template: str) -> Iterator[SimpleNamespace]:
    with tempfile.TemporaryDirectory() as executions:
        yield from _environment(template, Path(executions))


def _environment(template: str, executions: Path) -> Iterator[SimpleNamespace]:
    name = f"{PREFIX}_{next(counter)}"
    create_database(name, template)
    settings = settings_for(name, evidence=EVIDENCE | {"executions": executions})
    engine = make_engine(settings)
    app = create_app(settings)
    worker_engine = make_engine(settings_for(name, "worker"))

    @contextmanager
    def worker() -> Iterator[Worker]:
        """Every step uses its own session, as each container does."""
        with session_factory(worker_engine)() as session:
            yield Worker(session, executions)

    with TestClient(app, base_url="http://localhost", raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            name=name,
            settings=settings,
            sessions=session_factory(engine),
            store=EvidenceStore(settings.evidence_roots),
            app=app,
            client=client,
            executions=executions,
            worker=worker,
        )
    engine.dispose()
    worker_engine.dispose()
    admin(f"DROP DATABASE {name} WITH (FORCE)")


@pytest.fixture
def env(migrated: str) -> Iterator[SimpleNamespace]:
    """A migrated, otherwise empty database."""
    yield from environment(migrated)


@pytest.fixture
def archive(imported: str) -> Iterator[SimpleNamespace]:
    """A database holding the imported baseline."""
    yield from environment(imported)


@pytest.fixture
def client(env: SimpleNamespace) -> TestClient:
    return env.client
