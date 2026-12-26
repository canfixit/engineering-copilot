# SPDX-License-Identifier: Apache-2.0
"""The execution plan: everything a person authorises, in one hashed document."""

import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from simulation import launch

from app.domain.configuration import solver_version
from app.domain.states import RunOrigin

PLAN_SCHEMA = 1
LIMITS = re.compile(r"--[a-z-]+=[0-9a-z.]+( --[a-z-]+=[0-9a-z.]+)*")
COMMIT = re.compile(r"[0-9a-f]{40}|unknown")
STATEMENTS = {
    RunOrigin.EXECUTED: "The installed solver matches its OpenFOAM package.",
    RunOrigin.SYNTHETIC: "TEST DATA. The installed solver is not the packaged OpenFOAM solver. "
    "The output is not CFD and is never compared.",
}


@dataclass(frozen=True)
class Host:
    """Facts only the coordinator on the host can see."""

    image: str
    limits: str
    commit: str = "unknown"
    modified_files: int = 0
    application_image: str = "unknown"

    def __post_init__(self) -> None:
        if not (
            launch.IMAGE_ID.fullmatch(self.image)
            and LIMITS.fullmatch(self.limits)
            and COMMIT.fullmatch(self.commit)
            and (
                self.application_image == "unknown"
                or launch.IMAGE_ID.fullmatch(self.application_image)
            )
        ):
            raise ValueError("The coordinator reported unusable host facts")


def origin(prepared: Mapping[str, Any]) -> RunOrigin:
    """Real only when proven. Anything else is synthetic."""
    genuine = prepared["solver"].get("matches_package") is True
    return RunOrigin.EXECUTED if genuine else RunOrigin.SYNTHETIC


def build_plan(
    *,
    execution_id: uuid.UUID,
    project: Mapping[str, Any],
    case: Mapping[str, Any],
    configuration: Mapping[str, Any],
    solver_name: str,
    prepared: Mapping[str, Any],
    host: Host,
    code_sha256: str,
) -> dict[str, Any]:
    angle = int(configuration["angle_of_attack_deg"])
    kind = origin(prepared)
    return {
        "schema": PLAN_SCHEMA,
        "execution_id": str(execution_id),
        "result_origin": kind.value,
        "result_statement": STATEMENTS[kind],
        "project": dict(project),
        "case": dict(case),
        "configuration": dict(configuration),
        "inputs": {"manifest_sha256": prepared["manifest_sha256"], "files": prepared["files"]},
        "mesh": {"sha256": prepared["mesh_sha256"], "quality": prepared["quality"]},
        "solver": {
            "name": solver_name,
            "version": solver_version(*re.split(r"[.-]", prepared["package"])[:2]),
            "package": prepared["package"],
            "binary": prepared["solver"],
        },
        "image": prepared["image"],
        "command": {
            "launcher": "scripts/run-case.sh",
            "container": launch.container_command(angle),
            "solver": list(launch.SOLVER),
            "limits": host.limits,
        },
        "code": {
            "sha256": code_sha256,
            "covers": list(launch.BOUND),
            # A record only. Launch does not compare the rest.
            "application_image": host.application_image,
            "git_commit": host.commit,
            "modified_files": host.modified_files,
        },
        "still_required": f"A person must type RUN {angle} at the terminal. Authorising this "
        "plan does not start or replace that.",
    }
