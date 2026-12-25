# SPDX-License-Identifier: Apache-2.0
"""Settings from the environment. Nothing here is read from a request."""

import os
from dataclasses import dataclass, field
from pathlib import Path

from sqlalchemy import URL

VERSION = "0.2.0"


@dataclass(frozen=True)
class Settings:
    db_host: str = "db"
    db_name: str = "engineering_copilot"
    db_user: str = "ec_app"
    db_password: str = field(default="", repr=False)
    # Storage root name -> directory. Artifacts can only refer to these names.
    evidence_roots: dict[str, Path] = field(default_factory=dict)
    # An unauthenticated label for the person at this computer, not a login.
    reviewer: str = "local-developer"

    @classmethod
    def from_env(cls) -> "Settings":
        env = os.environ
        return cls(
            db_host=env.get("EC_DB_HOST", cls.db_host),
            db_name=env.get("EC_DB_NAME", cls.db_name),
            db_user=env.get("EC_DB_USER", cls.db_user),
            db_password=env.get("EC_DB_PASSWORD", ""),
            evidence_roots={
                "baseline": Path(env.get("EC_EVIDENCE_BASELINE", "/evidence/baseline")),
                "examples": Path(env.get("EC_EVIDENCE_EXAMPLES", "/evidence/examples")),
                "executions": Path(env.get("EC_EVIDENCE_EXECUTIONS", "/evidence/executions")),
            },
            reviewer=env.get("EC_REVIEWER") or cls.reviewer,
        )

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+psycopg",
            username=self.db_user,
            password=self.db_password,
            host=self.db_host,
            database=self.db_name,
        )
