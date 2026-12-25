# SPDX-License-Identifier: Apache-2.0
"""NACA 0012 configurations: validation, derived quantities, hashing and differences.

The supported cases, reference values, mesh and solver inputs all come from the
command-line workflow in src/. This module describes and checks them. It does not
define a second set.
"""

import hashlib
import json
import math
from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass, field
from enum import StrEnum
from functools import lru_cache
from typing import Any

from meshing.cgrid import REVISED, VARIANTS, block_mesh_dict
from simulation import case_files, parameters
from simulation.run import SOLVER

TEMPLATE_KEY = "naca0012"
TEMPLATE_VERSION = "1.0.0"
CONFIGURATION_SCHEMA = 1
SOLVER_NAME = SOLVER[0].rsplit("/", 1)[-1]
OPENFOAM_VERSION = "v1912"

UNITS = {
    "angle_of_attack": "deg",
    "freestream_velocity": "m/s",
    "density": "kg/m^3",
    "kinematic_viscosity": "m^2/s",
    "chord": "m",
    "span": "m",
    "reference_area": "m^2",
    "reynolds_number": "1",
}
SUPPORTED: dict[str, tuple[float, ...]] = {
    "angle_of_attack": tuple(map(float, parameters.ANGLES)),
    "freestream_velocity": (float(parameters.SPEED),),
    "density": (parameters.RHO,),
    "kinematic_viscosity": (parameters.NU,),
    "chord": (parameters.CHORD,),
    "span": (parameters.SPAN,),
}
DEFAULTS = {name: values[0] for name, values in SUPPORTED.items() if name != "angle_of_attack"}
# These must be positive for the governing equations and coefficients to have meaning.
# This is arithmetic, not an engineering validity range.
POSITIVE = tuple(DEFAULTS)


class Category(StrEnum):
    PHYSICALLY_INVALID = "physically_invalid"
    INCONSISTENT = "inconsistent"
    UNSUPPORTED = "unsupported_configuration"
    WARNING = "engineering_warning"


@dataclass(frozen=True)
class Issue:
    category: Category
    code: str
    field: str | None
    message: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "category": self.category.value,
            "code": self.code,
            "field": self.field,
            "message": self.message,
        }


@dataclass(frozen=True)
class Requested:
    """Requested values in the units above. None means the template default."""

    angle_of_attack: float
    freestream_velocity: float | None = None
    density: float | None = None
    kinematic_viscosity: float | None = None
    chord: float | None = None
    span: float | None = None
    mesh: str = REVISED.name
    # Optional statements by the requester, checked against the derived values.
    reference_area: float | None = None
    reynolds_number: float | None = None


@dataclass(frozen=True)
class Validation:
    issues: list[Issue]
    warnings: list[Issue]
    defaulted: list[str]
    derived: dict[str, Any] = field(default_factory=dict)
    configuration: dict[str, Any] | None = None

    @property
    def valid(self) -> bool:
        return self.configuration is not None


# Limits of every configuration this template can produce. See docs/known-limitations.md.
TEMPLATE_WARNINGS = [
    Issue(
        Category.WARNING,
        "mesh_independence_unverified",
        "mesh",
        "Mesh independence is unverified. Sensitivity to resolution has not been measured.",
    ),
    Issue(
        Category.WARNING,
        "experimental_validation_outstanding",
        None,
        "There is no comparison with experiment. Numerical convergence is not physical validation.",
    ),
    Issue(
        Category.WARNING,
        "fully_turbulent_assumption",
        None,
        "The flow is assumed fully turbulent. Transition is not modelled.",
    ),
]
SUCTION_PEAK_WARNING = Issue(
    Category.WARNING,
    "suction_peak_low_yplus",
    "mesh",
    "Near-wall resolution at the suction peak is unsuitable for the intended wall-function "
    "treatment, which affects lift and pressure drag by an unknown amount.",
)


def solver_version(version: str, patch: str) -> str:
    """One spelling for archived and new runs, so that they can be compared."""
    return f"OpenFOAM v{version} patch {patch}"


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def sha256_json(value: Any) -> str:
    return hashlib.sha256(canonical_json(value).encode()).hexdigest()


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


@lru_cache(maxsize=1)
def _grid() -> str:
    return block_mesh_dict(REVISED)


@lru_cache(maxsize=1)
def template_sha256() -> str:
    """Identity of the dictionaries and mesh definition behind this template version."""
    files = {
        p.relative_to(case_files.TEMPLATE).as_posix(): _sha256(p.read_text())
        for p in sorted(case_files.TEMPLATE.rglob("*"))
        if p.is_file()
    }
    return sha256_json({"files": files, "mesh": _sha256(_grid())})


def template_definition() -> dict[str, Any]:
    return {
        "key": TEMPLATE_KEY,
        "version": TEMPLATE_VERSION,
        "name": "NACA 0012 aerofoil, steady incompressible flow",
        "solver": SOLVER_NAME,
        "parameters": {
            "angle_of_attack": {
                "unit": "deg",
                "required": True,
                "supported": list(SUPPORTED["angle_of_attack"]),
            },
            **{
                name: {
                    "unit": UNITS[name],
                    "required": False,
                    "default": default,
                    "supported": list(SUPPORTED[name]),
                }
                for name, default in DEFAULTS.items()
            },
            "mesh": {"required": False, "default": REVISED.name, "supported": [REVISED.name]},
        },
        "capabilities": {
            "configuration_review": True,
            "archived_results": True,
            "comparison": True,
            "execution_through_api": False,
        },
        "definition_sha256": template_sha256(),
    }


@lru_cache(maxsize=len(parameters.ANGLES))
def _rendered_hashes(angle: int) -> dict[str, str]:
    files = case_files.render(REVISED, parameters.propose(angle), _grid())
    return {name: _sha256(text) for name, text in files.items()}


def rendered_input_hashes(angle: float) -> dict[str, str]:
    """SHA-256 of every solver input the command-line workflow would write.

    The mesh itself is generated later by blockMesh, so its files are not included.
    """
    return dict(_rendered_hashes(int(angle)))


def _physical_issues(values: Mapping[str, float]) -> list[Issue]:
    issues = [
        Issue(Category.PHYSICALLY_INVALID, "non_finite", name, f"{name} must be a finite number.")
        for name, value in values.items()
        if not math.isfinite(value)
    ]
    issues += [
        Issue(
            Category.PHYSICALLY_INVALID,
            "not_positive",
            name,
            f"{name} must be greater than 0 {UNITS[name]}.",
        )
        for name in POSITIVE
        if math.isfinite(values[name]) and values[name] <= 0
    ]
    return issues


def _scalars(values: Mapping[str, float]) -> dict[str, float]:
    speed = values["freestream_velocity"]
    try:
        return {
            "reynolds_number": parameters.reynolds(
                speed, values["chord"], values["kinematic_viscosity"]
            ),
            "reference_area": values["chord"] * values["span"],
            "dynamic_pressure": values["density"] * speed**2 / 2,
            "kinematic_dynamic_pressure": speed**2 / 2,
        }
    except OverflowError:
        return {"reynolds_number": math.inf}


def _inconsistencies(requested: Requested, derived: Mapping[str, float]) -> list[Issue]:
    issues = []
    for name in ("reference_area", "reynolds_number"):
        stated = getattr(requested, name)
        if stated is not None and not math.isclose(stated, derived[name], rel_tol=1e-9):
            issues.append(
                Issue(
                    Category.INCONSISTENT,
                    f"{name}_mismatch",
                    name,
                    f"Stated {name} {stated:g} differs from {derived[name]:g}, "
                    "calculated from the other parameters.",
                )
            )
    return issues


def _unsupported(values: Mapping[str, float], mesh: str) -> list[Issue]:
    issues = [
        Issue(
            Category.UNSUPPORTED,
            "unsupported_value",
            name,
            f"Template {TEMPLATE_KEY} {TEMPLATE_VERSION} supports {name} of "
            f"{' or '.join(f'{v:g}' for v in SUPPORTED[name])} {UNITS[name]} only.",
        )
        for name, value in values.items()
        if value not in SUPPORTED[name]
    ]
    if mesh != REVISED.name:
        reason = (
            "It is kept as a documented example that checkMesh rejects."
            if mesh in VARIANTS
            else "It is not part of the template."
        )
        issues.append(
            Issue(
                Category.UNSUPPORTED,
                "unsupported_mesh",
                "mesh",
                f"Only the '{REVISED.name}' mesh is supported. {reason}",
            )
        )
    return issues


def _configuration(values: Mapping[str, float], derived: dict[str, Any]) -> dict[str, Any]:
    """The immutable document that a reviewer approves. Its hash covers every field."""
    return {
        "schema": CONFIGURATION_SCHEMA,
        "template": {
            "key": TEMPLATE_KEY,
            "version": TEMPLATE_VERSION,
            "definition_sha256": template_sha256(),
        },
        "physical": {
            # Adding 0.0 turns -0.0 into 0.0, which JSON and PostgreSQL treat differently.
            name: {"value": float(value) + 0.0, "unit": UNITS[name]}
            for name, value in values.items()
        },
        "derived": derived,
        "solver": {
            "application": SOLVER_NAME,
            "openfoam_version": OPENFOAM_VERSION,
            "algorithm": "steady SIMPLE",
            "iterations": parameters.ITERATIONS,
            "turbulence_model": "kOmegaSST",
        },
        "mesh": {
            "variant": REVISED.name,
            "cells": REVISED.cells,
            "surface_intervals_per_side": REVISED.surface,
            "wake_intervals_per_side": REVISED.wake,
            "radial_layers": REVISED.radial,
        },
        "boundary_conditions": {
            "airfoil": "no slip, wall functions for k, omega and nut",
            "farfield": "freestream velocity and turbulence, freestreamPressure of 0",
            "outlet": "zero gradient, fixed pressure of 0",
            "frontAndBack": "empty, two-dimensional",
        },
        "assumptions": [
            "steady, incompressible, two-dimensional flow",
            "fully turbulent, transition is not modelled",
            "freestream turbulence of 0.1% intensity and 0.01 m length scale",
        ],
        "conventions": {
            "aerofoil": "fixed; the freestream, lift and drag axes rotate together",
            "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, "
            "positive nose up",
        },
        "input_sha256": rendered_input_hashes(values["angle_of_attack"]),
    }


def validate(requested: Requested) -> Validation:
    """Classify a request. Only a supported, consistent request gets a configuration."""
    given = {name: getattr(requested, name) for name in SUPPORTED}
    defaulted = [name for name, value in given.items() if value is None]
    values = {n: DEFAULTS[n] if v is None else float(v) for n, v in given.items()}

    issues = _physical_issues(values)
    if issues:
        return Validation(issues, [], defaulted)
    scalars = _scalars(values)
    if not all(map(math.isfinite, scalars.values())):
        issue = Issue(
            Category.PHYSICALLY_INVALID,
            "non_finite_derived",
            None,
            "The parameters give a non-finite derived quantity.",
        )
        return Validation([issue], [], defaulted)
    issues = _inconsistencies(requested, scalars) + _unsupported(values, requested.mesh)
    if issues:
        return Validation(issues, [], defaulted, dict(scalars))

    plan = parameters.propose(int(values["angle_of_attack"]))
    derived = scalars | {
        "velocity_components": [x + 0.0 for x in plan["U_m_s"]],
        "drag_direction": [x + 0.0 for x in plan["dragDir"]],
        "lift_direction": [x + 0.0 for x in plan["liftDir"]],
    }
    warnings = list(TEMPLATE_WARNINGS)
    if values["angle_of_attack"] == 5:
        warnings.append(SUCTION_PEAK_WARNING)  # Demonstrated by the archived 5 degree run.
    return Validation([], warnings, defaulted, derived, _configuration(values, derived))


def archived_failed_configuration() -> dict[str, Any]:
    """The 0 degree configuration of the archived failed run.

    Its farfield pressure condition lacked `freestreamValue`. The input files were not
    published, so their hashes are recorded as unknown.
    """
    result = validate(Requested(angle_of_attack=0.0))
    configuration = deepcopy(result.configuration)
    if configuration is None:  # pragma: no cover
        raise RuntimeError("The baseline configuration must be valid")
    configuration["boundary_conditions"]["farfield"] = (
        "freestream velocity and turbulence, freestreamPressure without the required "
        "freestreamValue"
    )
    configuration["input_sha256"] = None
    return configuration


def revision_columns(document: dict[str, Any]) -> dict[str, Any]:
    """Searchable columns, taken from the configuration document itself."""
    physical, derived = document["physical"], document["derived"]
    return {
        "angle_of_attack_deg": physical["angle_of_attack"]["value"],
        "freestream_velocity_m_s": physical["freestream_velocity"]["value"],
        "density_kg_m3": physical["density"]["value"],
        "kinematic_viscosity_m2_s": physical["kinematic_viscosity"]["value"],
        "chord_m": physical["chord"]["value"],
        "span_m": physical["span"]["value"],
        "reference_area_m2": derived["reference_area"],
        "reynolds_number": derived["reynolds_number"],
        "mesh_cells": document["mesh"]["cells"],
        "configuration": document,
        "configuration_sha256": sha256_json(document),
    }


def _flatten(value: Any, prefix: str = "") -> dict[str, Any]:
    if isinstance(value, Mapping):
        return {
            k: v
            for key, item in value.items()
            for k, v in _flatten(item, f"{prefix}{key}/").items()
        }
    return {prefix.rstrip("/"): value}


def differences(previous: Mapping[str, Any] | None, proposed: Mapping[str, Any]) -> list[dict]:
    """Every field that differs, as slash-separated paths into the configuration."""
    old, new = _flatten(previous or {}), _flatten(proposed)
    return [
        {"field": key, "previous": old.get(key), "proposed": new.get(key)}
        for key in sorted(old.keys() | new.keys())
        if old.get(key) != new.get(key)
    ]
