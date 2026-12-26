# SPDX-License-Identifier: Apache-2.0
"""Evidence directories as the scripts would leave them, and ways to reach a state.

SYNTHETIC. No solver or mesher runs here. The mesh is a placeholder, and converged
results are copies of the published baseline tables. All of it lives in a temporary
directory and a throwaway database.
"""

import csv
import hashlib
import json
import shutil
import uuid
from functools import lru_cache
from pathlib import Path

from meshing.cgrid import REVISED
from simulation import case_files, integrity, launch, parameters

from app.domain.execution import Host
from tests.conftest import EVIDENCE
from tests.helpers import awaiting, decide, new_case, ok

IMAGE = "sha256:" + "a" * 64
LIMITS = "--memory=4g --cpus=2"
HOST = Host(IMAGE, LIMITS, "c" * 40, 0)
AT = "2026-12-26T01:00:00+00:00"
STARTED, FINISHED = "2026-12-26T01:00:01+00:00", "2026-12-26T01:10:00+00:00"


@lru_cache(maxsize=1)
def rendered():
    return {a: case_files.render(REVISED, parameters.propose(a), None) for a in parameters.ANGLES}


def write_json(path: Path, data) -> None:
    path.write_text(json.dumps(data))


def prepare(folder: Path, genuine=True, image=IMAGE) -> Path:
    """What generate-mesh.sh --execution and simulation.launch write."""
    root = folder / "prepared"
    root.mkdir(parents=True)
    hashes = {}
    for angle, files in rendered().items():
        case = root / f"aoa{angle}"
        case_files.write(case, files)
        mesh = case / "constant/polyMesh"
        mesh.mkdir()
        (mesh / "points").write_text("placeholder mesh, not OpenFOAM output")
        hashes[case.name] = integrity.hashes(case)
    (root / "aoa0/checkMesh.log").write_text("Mesh OK.\n")
    write_json(root / "manifest.json", {"cells": REVISED.cells, "sha256": hashes})
    write_json(root / "mesh-quality.json", {"passed": True, "cells": REVISED.cells})
    (root / "versions.log").write_text("openfoam\t1912.200626-1+b1\n")
    (root / "prepare.log").write_text("PASS\n")
    (root / "image.txt").write_text(image + "\n")
    write_json(
        root / "solver.json",
        {"path": launch.SOLVER[0], "sha256": "b" * 64, "matches_package": genuine},
    )
    return root


def solve(folder: Path, angle: int, returncode=0, log="End\n", **exit_changes) -> Path:
    """What an approved run-case.sh leaves behind."""
    root = folder / "run"
    root.mkdir()
    shutil.copytree(folder / f"prepared/aoa{angle}", root / f"aoa{angle}")
    for name in ("manifest.json", "image.txt"):
        shutil.copyfile(folder / "prepared" / name, root / name)
    plan = (folder / "plan.json").read_bytes()
    command = list(launch.SOLVER)
    write_json(
        root / "approval.json",
        {
            "approved": f"RUN {angle}",
            "at": AT,
            "manifest_sha256": integrity.digest(root / "manifest.json"),
            "command": command,
            "execution_id": folder.name,
            "plan_sha256": hashlib.sha256(plan).hexdigest(),
        },
    )
    (root / "simpleFoam.log").write_text(log)
    record = {
        "command": command,
        "returncode": returncode,
        "started": STARTED,
        "finished": FINISHED,
    }
    write_json(root / "exit.json", record | exit_changes)
    return root


def assess(folder: Path, angle: int, state="converged", reasons=(), suffix="") -> Path:
    """What validation.assess_run writes. Converged tables are the published ones."""
    root = folder / f"assessment{suffix}"
    root.mkdir()
    data = {
        "angle": angle,
        "numerical_convergence": state,
        "reasons": list(reasons),
        "metrics": None,
        "summary": None,
        "moment": None,
    }
    if state == "converged":
        base = EVIDENCE["baseline"]
        for name, key in (("assessment", "summary"), ("moment", "moment")):
            published = json.loads((base / f"summaries/{name}.json").read_text())
            data[key] = next(item for item in published if item["angle"] == angle)
        data["metrics"] = data["summary"]["metrics"]
        for name in ("history", "wall"):
            file = f"{name}-{angle}.csv"
            shutil.copyfile(base / "data" / file, root / file)
    elif state == "not_converged":
        data["metrics"] = {"p": 1e-3, "Cl": 0.02, "Cd": 0.001}
        with (root / f"history-{angle}.csv").open("w", newline="") as out:
            csv.writer(out).writerows([["iteration", "Cl"], [1, 0.5]])
    write_json(root / "assessment.json", data)
    return root


# Workflow states, through the public API and the worker's own steps


def approved(env, angle=5, case=None):
    case = case or new_case(env.client)
    return ok(decide(env.client, awaiting(env.client, case, angle)))


def requested(env, angle=5, case=None):
    proposal = approved(env, angle, case)
    data = {"proposal_id": proposal["id"]}
    return ok(env.client.post("/api/v1/executions", json=data), 201)


def get(env, execution):
    return ok(env.client.get(f"/api/v1/executions/{execution['id']}"))


def act(env, execution, action, **body):
    return env.client.post(f"/api/v1/executions/{execution['id']}/{action}", json=body)


def folder_of(env, execution) -> Path:
    return env.executions / execution["id"]


def planned(env, angle=5, case=None, genuine=True):
    execution = requested(env, angle, case)
    folder = folder_of(env, execution)
    with env.worker() as worker:
        claim = worker.claim_preparation("w1", uuid.UUID(execution["id"]))
        prepare(folder, genuine)
        plan = worker.plan(claim.id, claim.claim_token, HOST)
    assert plan is not None, get(env, execution)["status_detail"]
    (folder / "plan.json").write_bytes(plan)
    return get(env, execution)


def authorised(env, *args, **kwargs):
    execution = planned(env, *args, **kwargs)
    return ok(act(env, execution, "authorise", plan_sha256=execution["plan_sha256"]))


def queued(env, *args, **kwargs):
    return ok(act(env, authorised(env, *args, **kwargs), "queue"))


def claimed(env, execution, name="w1"):
    with env.worker() as worker:
        claim = worker.claim(name, uuid.UUID(execution["id"]))
    return claim.id, claim.claim_token


def launching(env, *args, **kwargs):
    execution = queued(env, *args, **kwargs)
    held = claimed(env, execution)
    with env.worker() as worker:
        worker.launch(*held, HOST)
    return execution, held


def finish(env, held, **options):
    folder = env.executions / str(held[0])
    suffix = options.get("suffix", "")
    with env.worker() as worker:
        write_json(folder / f"provenance{suffix}.json", worker.provenance(*held, suffix))
    with env.worker() as worker:
        worker.finish(*held, **options)


def completed(env, angle=5, case=None, genuine=True, **assessment):
    execution, held = launching(env, angle, case, genuine)
    folder = folder_of(env, execution)
    solve(folder, angle)
    assess(folder, angle, **assessment)
    finish(env, held)
    return get(env, execution)


def expire(env, execution):
    """Age a claim past the limit, as if its worker had been silent."""
    from sqlalchemy import text

    with env.worker() as worker, worker.session.begin():
        worker.session.execute(
            text(
                "UPDATE executions SET heartbeat_at = now() - interval '121 seconds' WHERE id = :id"
            ),
            {"id": execution["id"]},
        )
