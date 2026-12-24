# SPDX-License-Identifier: Apache-2.0
"""Alembic environment. Runs online as the schema owner."""

from alembic import context

from app.core.config import Settings
from app.persistence.database import make_engine
from app.persistence.models import Base

if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported.")

engine = make_engine(Settings.from_env())
with engine.connect() as connection:
    context.configure(
        connection=connection, target_metadata=Base.metadata, compare_server_default=True
    )
    with context.begin_transaction():
        context.run_migrations()
engine.dispose()
