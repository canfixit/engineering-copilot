# SPDX-License-Identifier: Apache-2.0
"""Runs, assessments, evidence files and comparisons. Read-only."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.storage import EvidenceStore
from app.core.errors import EvidenceError, NotFound, Unprocessable
from app.domain import comparison
from app.domain.configuration import sha256_json
from app.domain.states import Availability
from app.persistence.models import Artifact, Assessment, SimulationRun
from app.services.workflow import get_or_404

# A comparison needs every one of these for both runs, unchanged on disk.
REQUIRED_EVIDENCE = (
    "residual_force_history",
    "wall_data",
    "assessment_summary",
    "input_manifest",
    "provenance",
)


def latest_assessment(session: Session, run_id: uuid.UUID) -> Assessment | None:
    return session.scalar(
        select(Assessment)
        .where(Assessment.run_id == run_id)
        .order_by(Assessment.created_at.desc(), Assessment.id)
        .limit(1)
    )


def get_assessment(session: Session, run_id: uuid.UUID) -> Assessment:
    get_or_404(session, SimulationRun, run_id, "Run")
    assessment = latest_assessment(session, run_id)
    if assessment is None:
        raise NotFound(f"Run {run_id} has not been assessed.", code="not_assessed")
    return assessment


def read_artifact(
    session: Session, store: EvidenceStore, artifact_id: uuid.UUID
) -> tuple[Artifact, bytes]:
    artifact = get_or_404(session, Artifact, artifact_id, "Artifact")
    if artifact.availability != Availability.AVAILABLE:
        raise NotFound(
            f"This evidence is unavailable. {artifact.unavailable_reason}",
            code="evidence_unavailable",
        )
    return artifact, _read(store, artifact)


def _read(store: EvidenceStore, artifact: Artifact) -> bytes:
    if artifact.storage_root is None or artifact.relative_path is None or artifact.sha256 is None:
        raise EvidenceError("The evidence record is incomplete")
    return store.read(artifact.storage_root, artifact.relative_path, artifact.sha256)


def _evidence_problems(store: EvidenceStore, artifacts: list[Artifact]) -> list[str]:
    problems = []
    for kind in REQUIRED_EVIDENCE:
        found = [
            a
            for a in artifacts
            if a.artifact_type == kind and a.availability == Availability.AVAILABLE
        ]
        if not found:
            problems.append(f"required evidence is unavailable: {kind}")
        for artifact in found:
            try:
                _read(store, artifact)
            except EvidenceError as error:
                problems.append(error.message)
    return problems


def compare_runs(
    session: Session, store: EvidenceStore, reference_id: uuid.UUID, other_id: uuid.UUID
) -> dict[str, Any]:
    if reference_id == other_id:
        raise Unprocessable("Choose two different runs.", code="same_run")
    candidates, described, warnings = [], [], {}
    for label, run_id in (("reference", reference_id), ("other", other_id)):
        run = get_or_404(session, SimulationRun, run_id, "Run")
        assessment = latest_assessment(session, run_id)
        artifacts = list(
            session.scalars(
                select(Artifact).where(Artifact.run_id == run_id).order_by(Artifact.name)
            )
        )
        candidates.append(
            comparison.Candidate(
                label=f"{label} run {run.archive_reference or run.id}",
                status=run.status,
                exit_code=run.exit_code,
                convergence=assessment.numerical_convergence if assessment else None,
                assessment_reasons=assessment.reasons if assessment else [],
                method_version=assessment.method_version if assessment else None,
                cl=assessment.cl if assessment else None,
                cd=assessment.cd if assessment else None,
                pressure_integral=(assessment.pressure_integration or {}).get("independent")
                if assessment
                else None,
                solver=(run.solver_name, run.solver_version),
                configuration=run.revision.configuration,
                input_manifest=run.input_manifest,
                evidence_problems=_evidence_problems(store, artifacts),
                origin=run.origin,
            )
        )
        for warning in assessment.warnings if assessment else []:
            # Grouped by content, not code: the same warning can carry different values.
            entry = warnings.setdefault(sha256_json(warning), {"warning": warning, "run_ids": []})
            entry["run_ids"].append(run.id)
        described.append(
            {
                "role": label,
                "run_id": run.id,
                "origin": run.origin,
                "archive_reference": run.archive_reference,
                "case_id": run.revision.case_id,
                "revision_id": run.revision_id,
                "revision_number": run.revision.revision_number,
                "configuration_sha256": run.revision.configuration_sha256,
                "reynolds_number": run.revision.reynolds_number,
                "angle_of_attack_deg": run.revision.angle_of_attack_deg,
                "execution_status": run.status,
                "numerical_convergence": assessment.numerical_convergence if assessment else None,
                "physical_validation_status": assessment.physical_validation_status
                if assessment
                else None,
                "cl": assessment.cl if assessment else None,
                "cd": assessment.cd if assessment else None,
                "evidence": [
                    {"artifact_id": a.id, "name": a.name, "sha256": a.sha256}
                    for a in artifacts
                    if a.artifact_type in REQUIRED_EVIDENCE
                ],
            }
        )
    result = comparison.compare(*candidates)
    if result["status"] == "withheld":
        # Without a comparison, coefficients side by side would still invite one.
        for item in described:
            item["cl"] = item["cd"] = None
    return result | {"runs": described, "warnings": list(warnings.values())}
