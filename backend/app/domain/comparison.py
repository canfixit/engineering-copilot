# SPDX-License-Identifier: Apache-2.0
"""Compare two assessed runs, or withhold the comparison with explicit reasons."""

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from simulation import integrity, prepare
from validation import assess, release
from validation.convergence import Withheld

from app.domain.states import Convergence, RunOrigin, RunStatus

# Below these the release check treats a coefficient as zero, so a ratio has no meaning.
NEAR_ZERO = {"cl": release.CL, "cd": release.CD}


@dataclass(frozen=True)
class Candidate:
    """What the comparison needs to know about one run."""

    label: str
    status: str
    exit_code: int | None
    convergence: str | None  # None when there is no assessment
    assessment_reasons: list[str]
    method_version: str | None
    cl: float | None
    cd: float | None
    pressure_integral: Mapping[str, float] | None
    solver: tuple[str, str]
    configuration: Mapping[str, Any]
    input_manifest: Mapping[str, str] | None
    evidence_problems: list[str] = field(default_factory=list)
    origin: str = RunOrigin.ARCHIVED


def ineligible(run: Candidate) -> list[str]:
    """Reasons this run cannot take part in any comparison."""
    reasons = []
    if run.origin not in (RunOrigin.ARCHIVED, RunOrigin.EXECUTED):
        reasons.append(f"{run.label}: the result is {run.origin} test data, not CFD")
    if run.status != RunStatus.COMPLETED:
        reasons.append(f"{run.label}: execution status is {run.status}, not COMPLETED")
    if run.exit_code != 0:
        reasons.append(f"{run.label}: solver exit code is {run.exit_code}, not 0")
    if run.convergence is None:
        reasons.append(f"{run.label}: no assessment is recorded")
    elif run.convergence != Convergence.CONVERGED:
        detail = "; ".join(run.assessment_reasons) or "no reason recorded"
        reasons.append(f"{run.label}: numerical convergence is {run.convergence} ({detail})")
    elif run.cl is None or run.cd is None or run.pressure_integral is None:
        reasons.append(f"{run.label}: force coefficients are incomplete")
    reasons += [f"{run.label}: {problem}" for problem in run.evidence_problems]
    return reasons


def compatibility(a: Candidate, b: Candidate) -> list[dict[str, Any]]:
    """Everything except the flow direction must match."""

    def physical(run: Candidate) -> dict[str, Any]:
        items = run.configuration["physical"].items()
        return {k: v for k, v in items if k != "angle_of_attack"}

    checks = [
        ("same_template", a.configuration["template"] == b.configuration["template"]),
        ("same_solver", a.solver == b.solver),
        ("same_solver_settings", a.configuration["solver"] == b.configuration["solver"]),
        ("same_reference_quantities", physical(a) == physical(b)),
        ("same_mesh_definition", a.configuration["mesh"] == b.configuration["mesh"]),
        (
            "same_boundary_conditions",
            a.configuration["boundary_conditions"] == b.configuration["boundary_conditions"],
        ),
        (
            "same_assessment_method",
            a.method_version is not None and a.method_version == b.method_version,
        ),
    ]
    first, second = a.input_manifest, b.input_manifest
    if first is None or second is None:
        detail = "An input manifest is missing"
        inputs = [(n, False, detail) for n in ("same_mesh_files", "only_flow_direction_differs")]
    else:
        meshes = integrity.mesh_hashes(first), integrity.mesh_hashes(second)
        inputs = [
            ("same_mesh_files", bool(meshes[0]) and meshes[0] == meshes[1], None),
            ("only_flow_direction_differs", *_only_direction_differs(first, second)),
        ]
    return [{"check": n, "passed": ok, "detail": None} for n, ok in checks] + [
        {"check": n, "passed": ok, "detail": detail} for n, ok, detail in inputs
    ]


def _only_direction_differs(a: Mapping[str, str], b: Mapping[str, str]) -> tuple[bool, str | None]:
    if a == b:
        return True, None
    try:
        prepare.check_shared_inputs(a, b)
    except RuntimeError as error:
        return False, str(error)
    return True, None


def change(name: str, reference: float, other: float, difference: float) -> dict[str, Any]:
    """Absolute difference, and a relative one only when the reference is not near zero."""
    meaningful = abs(reference) > NEAR_ZERO[name]
    return {
        "reference": reference,
        "other": other,
        "absolute_difference": difference,
        "relative_difference": difference / abs(reference) if meaningful else None,
        "relative_difference_note": None
        if meaningful
        else f"Not reported. The reference {name.capitalize()} is zero within {NEAR_ZERO[name]:g}.",
    }


def compare(a: Candidate, b: Candidate) -> dict[str, Any]:
    """`a` is the reference. Coefficients are compared only if every check passes."""
    reasons = ineligible(a) + ineligible(b)
    checks = compatibility(a, b)
    reasons += [
        f"Runs are not comparable: {c['check']} failed"
        + (f" ({c['detail']})" if c["detail"] else "")
        for c in checks
        if not c["passed"]
    ]
    differences = None
    if not reasons:
        try:
            # The command-line workflow's own rule and arithmetic.
            result = assess.compare(
                [
                    {
                        "final": {"Cl": run.cl, "Cd": run.cd},
                        "pressure_integral": run.pressure_integral,
                    }
                    for run in (a, b)
                ]
            )
            differences = {
                "cl": change("cl", *result["Cl"], result["delta_Cl"]),
                "cd": change("cd", *result["Cd"], result["delta_Cd"]),
            }
        except Withheld as error:
            reasons.append(str(error))
    return {
        "status": "withheld" if reasons else "compared",
        "reasons": reasons,
        "compatibility": checks,
        "differences": differences,
    }
