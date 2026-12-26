# SPDX-License-Identifier: Apache-2.0
"""Turn an assessment by the engineering code into a database record.

Archived and new runs go through the same recalculation, so they carry the same method
version and can be compared.
"""

import math
from typing import Any

from simulation import parameters
from validation import convergence, moment, pressure
from validation.convergence import Withheld

from app.core.errors import EvidenceError
from app.domain import configuration
from app.domain.states import Convergence, PhysicalValidation

METHOD_VERSION = "1"


def require(ok: bool, message: str) -> None:
    if not ok:
        raise EvidenceError(message)


def criteria() -> dict[str, Any]:
    return {
        "window": convergence.WINDOW,
        "iterations": parameters.ITERATIONS,
        "limits": convergence.LIMITS,
        "coefficient_limits_are": "peak-to-peak over the window",
    }


def recalculated(
    angle: int, published: dict[str, Any], reported: dict[str, Any], rows: list, wall: list
) -> dict[str, Any]:
    """The record for a converged run, only if the summaries follow from the data."""
    where = f"at {angle} degrees"
    require(len(rows) == parameters.ITERATIONS, f"Incomplete history {where}")
    passed, metrics = convergence.window(rows)
    require(
        metrics == published["metrics"]
        and convergence.stable_from(rows) == published["stable_from"]
        and rows[-1] == published["final"],
        f"The published assessment does not follow from the history {where}",
    )
    final = published["final"]
    try:
        faces = pressure.with_face_vectors(wall)
        recalculated = pressure.assess(faces, angle, final)
    except Withheld as error:
        raise EvidenceError(str(error)) from None
    yplus = [r["yPlus"] for r in wall]
    cm_z = moment.moment_z(faces)
    close = [
        (min(yplus), published["wall_stats"][0], 1e-5),
        (max(yplus), published["wall_stats"][1], 1e-5),
        (sum(yplus) / len(yplus), published["wall_stats"][2], 1e-5),
        (cm_z, reported["independent"]["Cm_z_pressure"], pressure.TOLERANCE),
        *(
            (recalculated["pressure_integral"][k], v, pressure.TOLERANCE)
            for k, v in published["pressure_integral"].items()
        ),
    ]
    require(
        all(math.isclose(a, b, rel_tol=0, abs_tol=tol) for a, b, tol in close)
        and reported["agrees"],
        f"The published wall data and summaries disagree {where}",
    )
    integral = published["pressure_integral"]
    return {
        "method_version": METHOD_VERSION,
        "numerical_convergence": (
            Convergence.CONVERGED if passed else Convergence.NOT_CONVERGED
        ).value,
        "physical_validation_status": PhysicalValidation.NOT_VALIDATED.value,
        "reasons": [] if passed else ["The final window exceeds the acceptance limits"],
        "criteria": criteria(),
        "stable_from_iteration": published["stable_from"],
        "final_window": metrics,
        "cl": final["Cl"],
        "cd": final["Cd"],
        "cl_peak_to_peak": metrics["Cl"],
        "cd_peak_to_peak": metrics["Cd"],
        "yplus_min": published["wall_stats"][0],
        "yplus_max": published["wall_stats"][1],
        "yplus_mean": published["wall_stats"][2],
        "pressure_integration": {
            "independent": integral,
            "solver": {k: final[f"{k}_pressure"] for k in integral},
            "absolute_difference": {
                k: abs(v - final[f"{k}_pressure"]) for k, v in integral.items()
            },
            "tolerance": pressure.TOLERANCE,
            "agrees": True,
        },
        "surface": published["sides"],
        "pitching_moment": reported
        | {
            "convention": "OpenFOAM v1912 reports CmPitch about -Z, positive nose up. "
            "Cm_z is about +Z, positive nose down. Both use the quarter chord."
        },
        "warnings": _warnings(wall, published["sides"]),
    }


def withheld(
    convergence_state: Convergence, reasons: list[str], final_window: dict | None = None
) -> dict[str, Any]:
    """The record for a run without accepted results. It carries no lift or drag."""
    return {
        "method_version": METHOD_VERSION,
        "numerical_convergence": convergence_state.value,
        "physical_validation_status": PhysicalValidation.NOT_VALIDATED.value,
        "reasons": reasons,
        "criteria": criteria(),
        "final_window": final_window,
        "warnings": [w.as_dict() for w in configuration.TEMPLATE_WARNINGS],
    }


def _warnings(wall: list[dict], sides: dict[str, dict]) -> list[dict[str, Any]]:
    warnings = [w.as_dict() for w in configuration.TEMPLATE_WARNINGS]
    low = {side: values["faces_below_30"] for side, values in sides.items()}
    if any(low.values()):
        issue = configuration.Issue(
            configuration.Category.WARNING,
            "near_wall_low_yplus",
            "mesh",
            f"y+ is below {pressure.LOW_YPLUS} on {low['upper']} upper and {low['lower']} "
            f"lower wall faces, where the wall functions are unsuitable.",
        )
        warnings.append(issue.as_dict())
    peak = min(wall, key=lambda r: r["Cp"])
    if peak["yPlus"] < pressure.LOW_YPLUS:
        warnings.append(
            configuration.SUCTION_PEAK_WARNING.as_dict()
            | {
                "values": {
                    "cp_min": peak["Cp"],
                    "x_over_c": peak["xc"],
                    "yplus": peak["yPlus"],
                }
            }
        )
    return warnings
