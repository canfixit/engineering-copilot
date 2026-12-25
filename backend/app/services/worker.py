# SPDX-License-Identifier: Apache-2.0
"""The database side of the execution worker.

scripts/worker.sh on the host calls these steps in order and starts the containers in
between. Each function is one transaction. Whatever cannot be confirmed ends as a
failure, and nothing here ever puts an execution back in the queue.
"""

import uuid
from pathlib import Path
from typing import Any

from simulation import integrity, launch
from simulation.run import NOT_APPROVED
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.assessments import withheld
from app.adapters.executions import ROOT, ExecutionEvidence, File, Outcome
from app.core.errors import AppError, Conflict, EvidenceError, NotFound
from app.domain.configuration import canonical_json, sha256_json
from app.domain.execution import STATEMENTS, Host, build_plan
from app.domain.states import (
    FINISHED,
    HELD,
    WORKER_TRANSITIONS,
    Availability,
    Convergence,
    Decision,
    ExecutionStatus,
    ProposalStatus,
    RunOrigin,
    RunStatus,
    can_transition,
)
from app.persistence.models import (
    Approval,
    Artifact,
    Assessment,
    CaseRevision,
    Execution,
    ExecutionEvent,
    Project,
    Proposal,
    RunEvent,
    SimulationCase,
    SimulationRun,
)
from app.services import workflow

S = ExecutionStatus


class Worker:
    def __init__(self, session: Session, evidence_root: Path):
        self.session = session
        self.root = evidence_root

    # Preparation. Meshing only, so it needs no approval beyond the configuration's.

    def claim_preparation(self, worker: str, only: uuid.UUID | None) -> Execution | None:
        with self.session.begin():
            execution = self._next(S.PREPARING, only, Execution.claim_token.is_(None))
            if execution is not None:
                self._hold(execution, worker)
                self._save(execution)
            return execution

    def plan(self, execution_id: uuid.UUID, token: uuid.UUID, host: Host) -> bytes | None:
        """Verify the prepared case and store the plan. Returns its bytes, or None."""
        with self.session.begin():
            execution = self._held(execution_id, token, {S.PREPARING})
            try:
                values = self._plan_values(execution, host)
            except (AppError, integrity.IntegrityError) as error:
                self._move(execution, S.FAILED, _detail("preparation_failed", error))
                return None
            for name, value in values.items():
                setattr(execution, name, value)
            # The next claim is a new one, after a person has decided.
            execution.worker = execution.claim_token = None
            execution.claimed_at = execution.heartbeat_at = None
            self._move(
                execution,
                S.AWAITING_EXECUTION_APPROVAL,
                {"plan_sha256": execution.plan_sha256, "result_origin": execution.origin},
            )
            return canonical_json(execution.plan).encode()

    def _plan_values(self, execution: Execution, host: Host) -> dict[str, Any]:
        proposal, revision = self._current(execution)
        document = revision.configuration
        angle = int(revision.angle_of_attack_deg)
        prepared = self._evidence(execution).prepared(angle)
        self._require_approved_inputs(document, prepared)
        if prepared["image"] != host.image:
            raise EvidenceError("The case was not prepared in the image that would run it.")
        case = self.session.get_one(SimulationCase, revision.case_id)
        project = self.session.get_one(Project, case.project_id)
        approval = self.session.get_one(Approval, execution.configuration_approval_id)
        plan = build_plan(
            execution_id=execution.id,
            project={"id": str(project.id), "name": project.name},
            case={"id": str(case.id), "name": case.name},
            configuration={
                "proposal_id": str(proposal.id),
                "revision_id": str(revision.id),
                "revision_number": revision.revision_number,
                "sha256": revision.configuration_sha256,
                "approval_id": str(approval.id),
                "approved_by": approval.reviewer,
                "angle_of_attack_deg": angle,
                "freestream_velocity_m_s": revision.freestream_velocity_m_s,
                "reynolds_number": revision.reynolds_number,
                "iterations": document["solver"]["iterations"],
            },
            solver_name=document["solver"]["application"],
            prepared=prepared,
            host=host,
            code_sha256=launch.code_sha256(),
        )
        return {
            "plan": plan,
            "plan_sha256": sha256_json(plan),
            "origin": plan["result_origin"],
            "input_manifest_sha256": prepared["manifest_sha256"],
            "mesh_sha256": prepared["mesh_sha256"],
            "environment_image": prepared["image"],
            "solver_name": plan["solver"]["name"],
            "solver_version": plan["solver"]["version"],
        }

    # Launch

    def claim(self, worker: str, only: uuid.UUID | None) -> Execution | None:
        """Take one queued execution. Two workers can never take the same one."""
        with self.session.begin():
            execution = self._next(S.QUEUED, only)
            if execution is None:
                return None
            try:
                self._require_authorised(execution)
            except AppError as error:
                self._move(execution, S.FAILED, _detail("authorisation_invalid", error))
                refused = error
            else:
                self._hold(execution, worker)
                self._move(execution, S.CLAIMED, {})
                return execution
        raise Conflict(f"Execution {execution.id} was not claimed. {refused}")

    def launch(self, execution_id: uuid.UUID, token: uuid.UUID, host: Host) -> dict[str, Any]:
        """Check everything again. Only after this commits may the launcher start."""
        with self.session.begin():
            execution = self._held(execution_id, token, {S.CLAIMED})
            try:
                self._revalidate(execution, host)
            except (AppError, integrity.IntegrityError) as error:
                self._move(execution, S.FAILED, _detail("revalidation_failed", error))
                refused = error
            else:
                self._move(execution, S.LAUNCHING, {"typed_approval": "required"})
                return self._authorisation_record(execution)
        raise Conflict(f"Revalidation failed. No solver was launched. {refused}")

    def _revalidate(self, execution: Execution, host: Host) -> None:
        self._require_authorised(execution)
        plan, evidence = execution.plan or {}, self._evidence(execution)
        _, revision = self._current(execution)
        angle = int(revision.angle_of_attack_deg)
        prepared = evidence.prepared(angle)
        self._require_approved_inputs(revision.configuration, prepared)
        for name, matches in {
            "execution": plan["execution_id"] == str(execution.id),
            "plan file": evidence.sha256("plan.json") == execution.plan_sha256,
            "configuration": plan["configuration"]["sha256"] == revision.configuration_sha256,
            "input manifest": prepared["manifest_sha256"] == execution.input_manifest_sha256,
            "input files": prepared["files"] == plan["inputs"]["files"],
            "mesh": prepared["mesh_sha256"] == execution.mesh_sha256,
            "image": prepared["image"] == host.image == execution.environment_image,
            "solver": prepared["solver"] == plan["solver"]["binary"],
            "command": (
                plan["command"]["solver"] == list(launch.SOLVER)
                and plan["command"]["container"] == launch.container_command(angle)
                and plan["command"]["limits"] == host.limits
            ),
            "code": plan["code"]["sha256"] == launch.code_sha256(),
        }.items():
            if not matches:
                raise EvidenceError(f"The {name} differs from the authorised plan.")
        if evidence.exists("run"):
            raise EvidenceError("This execution was launched before.")

    def beat(self, execution_id: uuid.UUID, token: uuid.UUID) -> str:
        """Show that the worker is alive, and record when the typed approval was given."""
        with self.session.begin():
            execution = self._held(execution_id, token, {S.PREPARING, *HELD})
            execution.heartbeat_at = func.clock_timestamp()
            self._save(execution)
            evidence = self._evidence(execution)
            if execution.status == S.LAUNCHING and evidence.exists("run/approval.json"):
                self._started(execution, evidence)
            return execution.status

    def _started(self, execution: Execution, evidence: ExecutionEvidence) -> None:
        typed = evidence.approval()
        self._move(
            execution,
            S.RUNNING,
            {"typed_approval": typed.get("approved"), "typed_at": typed.get("at")},
        )

    # Outcome

    def provenance(self, execution_id: uuid.UUID, token: uuid.UUID, suffix: str) -> dict[str, Any]:
        """What is known about the attempt, and the origin of every file."""
        with self.session.begin():
            execution = self._held(execution_id, token, {S.LAUNCHING, S.RUNNING})
            evidence = self._evidence(execution)
            plan = execution.plan or {}
            outcome = evidence.outcome(plan, execution.plan_sha256 or "")
            launched = evidence.launch_attempted()
            missing = {
                "solver start time": outcome.started_at,
                "solver end time": outcome.completed_at,
                "exit code": outcome.exit_code,
                "typed approval": outcome.approval,
            }
            return {
                "schema": 1,
                "execution_id": str(execution.id),
                "result_origin": execution.origin,
                "result_statement": STATEMENTS[RunOrigin(execution.origin or "synthetic")],
                "physical_validation": "not_validated",
                "authorisation": self._authorisation_record(execution),
                "typed_approval": outcome.approval or None,
                "solver": plan["solver"],
                "image": execution.environment_image,
                "command": plan["command"],
                "code": plan["code"],
                "outcome": {
                    "status": outcome.status.value if launched else None,
                    "code": outcome.code if launched else "not_launched",
                    "failure": outcome.failure if launched else "No solver started.",
                    "exit_code": outcome.exit_code,
                    "started_at": _iso(outcome.started_at),
                    "completed_at": _iso(outcome.completed_at),
                },
                "not_recorded": [k for k, v in missing.items() if v is None or v == {}],
                "recovered": bool(suffix),
                "events": [
                    {
                        "sequence": e.sequence,
                        "to_status": e.to_status,
                        "actor": e.actor,
                        "worker": e.worker,
                        "detail": e.detail,
                        "occurred_at": _iso(e.occurred_at),
                    }
                    for e in self.session.scalars(
                        select(ExecutionEvent)
                        .where(ExecutionEvent.execution_id == execution.id)
                        .order_by(ExecutionEvent.sequence)
                    )
                ],
                "files": {
                    f.path: {"sha256": f.sha256, "size_bytes": f.size, "origin": f.origin}
                    for f in evidence.files()
                },
            }

    def finish(
        self,
        execution_id: uuid.UUID,
        token: uuid.UUID,
        launcher_exit: int | None = None,
        suffix: str = "",
    ) -> Execution:
        """Record the outcome that the evidence shows, all of it or nothing."""
        with self.session.begin():
            execution = self._held(execution_id, token, {S.LAUNCHING, S.RUNNING})
            evidence = self._evidence(execution)
            if execution.status == S.LAUNCHING:
                if not evidence.launch_attempted():
                    return self._not_launched(execution, launcher_exit)
                self._started(execution, evidence)
            outcome = evidence.outcome(execution.plan or {}, execution.plan_sha256 or "")
            self._record(execution, evidence, outcome, suffix)
            done = outcome.status is RunStatus.COMPLETED
            self._move(
                execution,
                S.COMPLETED if done else S.FAILED,
                {"code": outcome.code, "message": outcome.failure, "exit_code": outcome.exit_code},
            )
            return execution

    def _not_launched(self, execution: Execution, launcher_exit: int | None) -> Execution:
        if launcher_exit == NOT_APPROVED:
            detail = _detail("typed_approval_not_given", "Nobody typed the approval phrase.")
            return self._move(execution, S.CANCELLED, detail)
        message = "The launcher stopped before the solver started. See run/console.log."
        return self._move(execution, S.FAILED, _detail("refused_before_launch", message))

    def _record(
        self, execution: Execution, evidence: ExecutionEvidence, outcome: Outcome, suffix: str
    ) -> None:
        plan = execution.plan or {}
        angle = int(plan["configuration"]["angle_of_attack_deg"])
        files = evidence.files()
        source = f"provenance{suffix}.json"
        if evidence.sha256(source) is not None:
            evidence.check_provenance(source, files)
        run = SimulationRun(
            execution_id=execution.id,
            revision_id=execution.revision_id,
            origin=execution.origin,
            status=outcome.status.value,
            solver_name=execution.solver_name,
            solver_version=execution.solver_version,
            environment_image=execution.environment_image,
            input_manifest_sha256=execution.input_manifest_sha256,
            input_manifest=plan["inputs"]["files"],
            started_at=outcome.started_at,
            completed_at=outcome.completed_at,
            exit_code=outcome.exit_code,
            failure=outcome.failure,
            provenance={
                "statement": STATEMENTS[RunOrigin(execution.origin or "synthetic")],
                "source": f"{ROOT}/{execution.id}/{source}",
                "plan_sha256": execution.plan_sha256,
                "solver_package": plan["solver"]["package"],
                "code": plan["code"],
                "typed_approval": outcome.approval or None,
            },
        )
        self.session.add(run)
        self.session.flush()
        self._add_events(run, outcome)
        if outcome.status is RunStatus.COMPLETED:
            values = evidence.assessment(f"assessment{suffix}", angle)
        else:
            reason = outcome.failure or outcome.code
            values = withheld(Convergence.NOT_ASSESSABLE, [reason])
        assessment = Assessment(run_id=run.id, **values)
        self.session.add(assessment)
        self.session.flush()
        self.session.add_all(self._artifact(execution, run, assessment, f) for f in files)
        self.session.flush()

    def _add_events(self, run: SimulationRun, outcome: Outcome) -> None:
        events: list[tuple[str, Any, dict[str, Any]]] = []
        if outcome.typed_at:
            typed = {"approved": outcome.approval.get("approved")}
            events.append(("command_line_approval_recorded", outcome.typed_at, typed))
        if outcome.started_at:
            events.append(("solver_started", outcome.started_at, {}))
        if outcome.completed_at:
            detail = {"exit_code": outcome.exit_code, "failure": outcome.failure}
            events.append(("solver_exited", outcome.completed_at, detail))
        for sequence, (kind, at, detail) in enumerate(events, 1):
            self.session.add(
                RunEvent(
                    run_id=run.id, sequence=sequence, event_type=kind, occurred_at=at, detail=detail
                )
            )
        self.session.flush()

    @staticmethod
    def _artifact(
        execution: Execution, run: SimulationRun, assessment: Assessment, file: File
    ) -> Artifact:
        return Artifact(
            run_id=run.id,
            assessment_id=assessment.id if file.derived else None,
            name=file.path,
            artifact_type=file.kind,
            availability=Availability.AVAILABLE.value,
            storage_root=ROOT,
            relative_path=f"{execution.id}/{file.path}",
            sha256=file.sha256,
            content_type=file.content_type,
            size_bytes=file.size,
            provenance={"origin": file.origin, "result_origin": execution.origin},
        )

    def fail(self, execution_id: uuid.UUID, token: uuid.UUID, code: str, message: str) -> None:
        """End an attempt whose solver cannot have started. Harmless if it already ended."""
        with self.session.begin():
            execution = self._lock(execution_id)
            if execution.status in FINISHED:
                return
            execution = self._held(execution_id, token, {S.PREPARING, S.CLAIMED, S.LAUNCHING})
            if execution.status == S.LAUNCHING and self._evidence(execution).exists("run"):
                raise Conflict("The launcher ran. Use finish, which reads the evidence.")
            self._move(execution, S.FAILED, _detail(code, message))

    # Recovery

    def stale(self) -> list[uuid.UUID]:
        """Held executions whose worker has gone silent."""
        with self.session.begin():
            return list(
                self.session.scalars(
                    select(Execution.id)
                    .where(
                        Execution.status.in_({S.PREPARING, *HELD}),
                        func.claim_expired(Execution.heartbeat_at),
                    )
                    .order_by(Execution.id)
                )
            )

    def take_over(self, execution_id: uuid.UUID, worker: str) -> Execution:
        """Hold a silent worker's execution, only to record how it ended.

        The caller must first make sure that its solver container is gone. A new token
        means the old worker can no longer change anything.
        """
        with self.session.begin():
            execution = self._lock(execution_id)
            silent = self.session.scalar(select(func.claim_expired(execution.heartbeat_at)))
            if execution.status not in {S.PREPARING, *HELD} or not silent:
                raise Conflict("This execution is not held by a silent worker.")
            self._hold(execution, worker)
            self._save(execution)
            if execution.status in (S.PREPARING, S.CLAIMED):
                message = "The worker stopped before the launcher started. No solver ran."
                self._move(execution, S.FAILED, _detail("worker_lost", message))
            return execution

    # Shared

    def _evidence(self, execution: Execution) -> ExecutionEvidence:
        return ExecutionEvidence(self.root, execution.id)

    def _next(self, status: S, only: uuid.UUID | None, *conditions: Any) -> Execution | None:
        query = select(Execution).where(Execution.status == status, *conditions)
        if only is not None:
            query = query.where(Execution.id == only)
        return self.session.scalar(
            query.order_by(Execution.created_at, Execution.id)
            .limit(1)
            .with_for_update(of=Execution, skip_locked=True)
        )

    def _lock(self, execution_id: uuid.UUID) -> Execution:
        execution = self.session.scalar(
            select(Execution)
            .where(Execution.id == execution_id)
            .with_for_update(of=Execution)
            .execution_options(populate_existing=True)
        )
        if execution is None:
            raise NotFound(f"Execution {execution_id} does not exist.")
        return execution

    def _held(self, execution_id: uuid.UUID, token: uuid.UUID, expected: set[S]) -> Execution:
        execution = self._lock(execution_id)
        if execution.claim_token != token or execution.status not in expected:
            raise Conflict(
                f"This worker does not hold the execution, which is {execution.status}.",
                code="claim_lost",
            )
        return execution

    def _hold(self, execution: Execution, worker: str) -> None:
        execution.worker = worker
        execution.claim_token = uuid.uuid4()
        execution.claimed_at = execution.heartbeat_at = func.clock_timestamp()

    def _move(self, execution: Execution, target: S, detail: dict[str, Any]) -> Execution:
        current = S(execution.status)
        if not can_transition(WORKER_TRANSITIONS, current, target):
            raise Conflict(f"The worker cannot take an execution from {current} to {target}.")
        execution.status_detail = detail
        execution.status = target.value
        return self._save(execution)

    def _save(self, execution: Execution) -> Execution:
        self.session.flush()
        self.session.refresh(execution)
        return execution

    def _current(self, execution: Execution) -> tuple[Proposal, CaseRevision]:
        proposal = self.session.get_one(Proposal, execution.proposal_id)
        self.session.refresh(proposal)
        revision = self.session.get_one(CaseRevision, execution.revision_id)
        if proposal.status != ProposalStatus.APPROVED:
            raise Conflict(f"The configuration is not approved. Its proposal is {proposal.status}.")
        workflow.require_current(proposal, revision)
        return proposal, revision

    def _require_authorised(self, execution: Execution) -> None:
        decision = execution.authorisation
        if (
            decision is None
            or decision.decision != Decision.APPROVED
            or not decision.plan_sha256 == execution.plan_sha256 == sha256_json(execution.plan)
        ):
            raise Conflict("The execution has no valid authorisation for its plan.")
        self._current(execution)

    @staticmethod
    def _require_approved_inputs(document: dict[str, Any], prepared: dict[str, Any]) -> None:
        mesh = integrity.mesh_hashes(prepared["files"])
        inputs = {k: v for k, v in prepared["files"].items() if k not in mesh}
        if inputs != document["input_sha256"]:
            raise EvidenceError("The generated inputs are not the approved ones.")
        if prepared["quality"]["cells"] != document["mesh"]["cells"]:
            raise EvidenceError("The mesh does not have the approved size.")

    @staticmethod
    def _authorisation_record(execution: Execution) -> dict[str, Any]:
        decision = execution.authorisation
        if decision is None:
            raise Conflict("The execution has no authorisation.")
        return {
            "id": str(decision.id),
            "execution_id": str(execution.id),
            "plan_sha256": decision.plan_sha256,
            "decision": decision.decision,
            "scope": decision.scope,
            "reviewer": decision.reviewer,
            "identity_kind": decision.identity_kind,
            "comment": decision.comment,
            "decided_at": _iso(decision.created_at),
            "configuration_approval_id": str(execution.configuration_approval_id),
        }


def _detail(code: str, message: object) -> dict[str, Any]:
    return {"code": code, "message": str(message)}


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None else None
