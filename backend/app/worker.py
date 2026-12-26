# SPDX-License-Identifier: Apache-2.0
"""Single steps of the execution worker: python -m app.worker <step>

scripts/worker.sh runs each step in its own container, which can reach the database and
read the evidence, but has no Docker access and cannot start a solver. Output that the
script reads is one key=value per line, or one JSON document.
"""

import argparse
import json
import re
import select
import sys
import uuid

from simulation.integrity import IntegrityError
from sqlalchemy.exc import DBAPIError, OperationalError

from app.adapters.executions import ROOT, SUFFIX
from app.cli import open_session
from app.core.config import Settings
from app.core.errors import AppError
from app.domain.execution import Host
from app.domain.states import FINISHED
from app.persistence.models import Execution
from app.services.worker import Worker

HEARTBEAT = 10  # Seconds. claim_expired() in the database allows 120.


def _suffix(text: str) -> str:
    if not SUFFIX.fullmatch(text):
        raise argparse.ArgumentTypeError("unusable suffix")
    return text


def _name(text: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", text):
        raise argparse.ArgumentTypeError("unusable worker name")
    return text


def _print_claim(execution: Execution | None) -> None:
    if execution is None:
        return  # No output means there is nothing to do.
    print(f"id={execution.id}")
    print(f"token={execution.claim_token}")
    print(f"angle={execution.revision.angle_of_attack_deg:g}")
    print(f"image={execution.environment_image or ''}")
    print(f"status={execution.status}")


def _document(value: object) -> None:
    print(json.dumps(value, indent=2, sort_keys=True))


def monitor(worker: Worker, args: argparse.Namespace) -> None:
    """Keep the claim alive until standard input closes, which happens when the script
    on the host ends in any way, including being killed."""
    while True:
        try:
            if worker.beat(args.id, args.token) in FINISHED:
                return
        except OperationalError:
            # Missed beats are safe: at worst the claim expires and needs recovery.
            print("The database is unavailable. Trying again.", file=sys.stderr)
        if select.select([sys.stdin], [], [], HEARTBEAT)[0] and not sys.stdin.read(1):
            return


def run(args: argparse.Namespace, worker: Worker) -> None:
    host = None
    if "image" in args:
        host = Host(
            args.image, args.limits, args.commit, args.modified_files, args.application_image
        )
    match args.step:
        case "claim-preparation":
            _print_claim(worker.claim_preparation(args.worker, args.only))
        case "plan":
            plan = worker.plan(args.id, args.token, host)
            if plan is None:
                sys.exit("Preparation failed. The reason is recorded with the execution.")
            # Exact bytes: the SHA-256 of this output is the plan's identity.
            sys.stdout.buffer.write(plan)
        case "claim":
            _print_claim(worker.claim(args.worker, args.only))
        case "launch":
            _document(worker.launch(args.id, args.token, host))
        case "monitor":
            monitor(worker, args)
        case "provenance":
            _document(worker.provenance(args.id, args.token, args.suffix))
        case "finish":
            done = worker.finish(args.id, args.token, args.launcher_exit, args.suffix)
            detail = done.status_detail or {}
            print(f"Execution {done.id}: {done.status} ({detail.get('code')})")
            if detail.get("message"):
                print(detail["message"])
        case "fail":
            worker.fail(args.id, args.token, args.code, args.message)
        case "stale":
            print("\n".join(map(str, worker.stale())))
        case "take-over":
            _print_claim(worker.take_over(args.id, args.worker))


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description=__doc__)
    steps = result.add_subparsers(dest="step", required=True)
    for name in ("claim-preparation", "claim"):
        step = steps.add_parser(name)
        step.add_argument("--worker", type=_name, required=True)
        step.add_argument("--only", type=uuid.UUID)
    step = steps.add_parser("take-over")
    step.add_argument("--worker", type=_name, required=True)
    step.add_argument("--id", type=uuid.UUID, required=True)
    steps.add_parser("stale")
    names = ("plan", "launch", "monitor", "provenance", "finish", "fail")
    held = {name: steps.add_parser(name) for name in names}
    for step in held.values():
        step.add_argument("--id", type=uuid.UUID, required=True)
        step.add_argument("--token", type=uuid.UUID, required=True)
    for name in ("plan", "launch"):
        held[name].add_argument("--image", required=True)
        held[name].add_argument("--limits", required=True)
        held[name].add_argument("--commit", default="unknown")
        held[name].add_argument("--modified-files", type=int, default=0)
        held[name].add_argument("--application-image", default="unknown")
    for name in ("provenance", "finish"):
        held[name].add_argument("--suffix", type=_suffix, default="")
    held["finish"].add_argument("--launcher-exit", type=int)
    held["fail"].add_argument("--code", choices=("preparation_failed", "launch_refused"))
    held["fail"].add_argument("--message", default="")
    return result


def main() -> None:
    args = parser().parse_args()
    settings = Settings.from_env()
    try:
        with open_session(settings) as session:
            run(args, Worker(session, settings.evidence_roots[ROOT]))
    except (AppError, IntegrityError, ValueError) as error:
        sys.exit(f"FAILED: {error}")
    except DBAPIError as error:
        reason = getattr(getattr(error.orig, "diag", None), "message_primary", None)
        sys.exit(f"FAILED: {reason or 'the database is unavailable'}")


if __name__ == "__main__":
    main()
