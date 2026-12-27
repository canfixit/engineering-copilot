# SPDX-License-Identifier: Apache-2.0
"""HTTP application."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.adapters.storage import EvidenceStore
from app.api import errors, health, v1
from app.api.limits import BodyLimit
from app.api.origin import WriteOrigin
from app.core.config import VERSION, Settings
from app.persistence.database import make_engine, session_factory

DESCRIPTION = """
Review NACA 0012 simulation configurations, authorise single executions and inspect results.

For local, single-user development. There is no authentication: decisions are recorded
under a configured local label.

This API cannot start a solver. An authorised, queued execution waits for
`scripts/worker.sh run`, which still requires a person to type the approval at a terminal.

Numerical convergence is not physical validation. No result here has been compared with
experiment.
"""


def create_app(settings: Settings) -> FastAPI:
    engine = make_engine(settings)  # Connects on first use.

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        engine.dispose()

    app = FastAPI(
        title="Engineering Copilot API",
        version=VERSION,
        description=DESCRIPTION,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.sessions = session_factory(engine)
    app.state.store = EvidenceStore(settings.evidence_roots)
    app.add_middleware(BodyLimit)
    # Stops another website from changing records through the browser of the person here.
    app.add_middleware(WriteOrigin)
    # Stops another website from reaching the API through a DNS name it controls.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    errors.install(app)
    app.include_router(health.router)
    app.include_router(v1.router)
    return app


app = create_app(Settings.from_env())
