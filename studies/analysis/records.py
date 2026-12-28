# SPDX-License-Identifier: Apache-2.0
"""Strict reader for the version 1 study records of docs/adr/0004-study-isolation.md.

A record that parses is well formed. It is not yet trusted: digests show that bytes did
not change, never who produced them.
"""
import csv
import hashlib
import json
import math
import os
from pathlib import Path, PurePosixPath
import re

from simulation.integrity import digest
from validation.convergence import Withheld


# RecursionError comes from deeply nested JSON. csv.Error is not a ValueError.
DAMAGED = (OSError, ValueError, LookupError, TypeError, AttributeError, ArithmeticError, RecursionError, csv.Error)


class Rejected(Withheld):
    """A study record or its files do not follow the contract."""


def require(ok, reason):
    if not ok:
        raise Rejected(reason)


# A shape is a dict (exact keys), a one-item list (array of that shape) or a predicate.
def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _matches(pattern):
    compiled = re.compile(pattern)
    return lambda value: isinstance(value, str) and bool(compiled.fullmatch(value))


def _one_of(*allowed):
    return lambda value: any(type(value) is type(a) and value == a for a in allowed)


def _integer(value):
    return type(value) is int


def _count(value):
    return type(value) is int and value >= 0


def _positive_integer(value):
    return type(value) is int and value > 0


def _number(value):
    return type(value) in (int, float) and math.isfinite(value)


def _positive(value):
    return _number(value) and value > 0


def _any(value):
    return True


def _optional(shape):
    return lambda value: value is None or shape(value)


def _triple(value):
    return isinstance(value, list) and len(value) == 3 and all(map(_number, value))


def _path(value):
    return (isinstance(value, str) and bool(value) and '\\' not in value and '\0' not in value and
            not value.startswith('/') and PurePosixPath(value).as_posix() == value and
            not {'..', '.'} & set(value.split('/')))


class Map:
    """An object with free keys of one shape and values of another."""

    def __init__(self, key, value, name):
        self.key, self.value, self.name = key, value, name


SHA = _matches('[0-9a-f]{64}')
UUID = _matches('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}')
IMAGE = _matches('sha256:[0-9a-f]{64}')
UTC = _matches(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z')
ANGLE = _one_of(0, 5)
FACTOR = _one_of('grid', 'height', 'radius', 'downstream', 'return', 'intensity', 'scale')
ROLE = _one_of(*'CMFHRDBIL')
GRID = _one_of(*'CMFHRD')
MANIFEST = Map(_path, SHA, 'path')
COMMANDS = [[_text]]

MESH = dict(grid=GRID, surface=_positive_integer, wake=_positive_integer, radial=_positive_integer,
            cells=_positive_integer, wall_faces=_positive_integer, radius_m=_positive, aft_m=_positive,
            first_m=_positive, wake_step_m=_positive, arc_shape=_positive)
PHYSICS = dict(section=_one_of('naca0012'), chord_m=_positive, span_m=_positive, area_m2=_positive,
               speed_m_s=_positive, rho_kg_m3=_positive, nu_m2_s=_positive, re=_positive,
               intensity=_positive, scale_m=_positive, k_m2_s2=_positive, omega_s_inv=_positive,
               outlet=_one_of('baseline', 'return'))
NUMERICS = dict(solver=_text, iterations=_positive_integer, write_interval=_positive_integer, settings_sha256=SHA)
AXES = dict(U_m_s=_triple, dragDir=_triple, liftDir=_triple, centre_m=_triple, pitch_axis=_triple)
METRICS = dict(cells=_optional(_count), wall_faces=_optional(_count), min_volume_m3=_optional(_number),
               max_aspect=_optional(_number), min_determinant=_optional(_number),
               max_nonorth_deg=_optional(_number), max_skew=_optional(_number),
               failed_checks=_optional(_count), high_aspect_cells=_optional(_count),
               low_determinant_cells=_optional(_count))

SHAPES = dict(
    protocol=dict(study_id=UUID, revision=_positive_integer, parent_sha256=_optional(SHA),
                  protocol_doc_sha256=SHA, method_version=_text, code_sha256=SHA, image_id=IMAGE,
                  solver_version=_text, template_sha256=SHA, reference_sha256=SHA, targets_sha256=SHA,
                  series=[dict(factor=FACTOR, angle_deg=ANGLE, roles=[ROLE])],
                  specs=Map(_matches('[CMFHRDBIL][05]'), SHA, 'case')),
    spec=dict(role=ROLE, angle_deg=ANGLE, mesh=MESH, physics=PHYSICS, numerics=NUMERICS, axes=AXES,
              expected_inputs=MANIFEST),
    quality=dict(grid=GRID, mesh=MESH, image_id=IMAGE, commands=COMMANDS, exits=[_integer],
                 mesh_manifest=MANIFEST, metrics=METRICS, reasons=[_text], passed=_one_of(True, False)),
    members=dict(protocol_sha256=SHA, factor=FACTOR, angle_deg=ANGLE,
                 members=[dict(role=ROLE, spec_sha256=SHA, run_id=UUID, assessment_id=UUID,
                               evidence_sha256=SHA, assessment_sha256=SHA)]),
    evidence=dict(run_id=UUID, protocol_sha256=SHA, spec_sha256=SHA, quality_sha256=SHA, origin=_text,
                  execution=_text, plan_sha256=SHA, authorisation_id=UUID, code_sha256=SHA, image_id=IMAGE,
                  solver_version=_text, commands=COMMANDS, exits=[_integer], input_manifest=MANIFEST,
                  raw_manifest=MANIFEST),
    assessment=dict(assessment_id=UUID, run_id=UUID, evidence_sha256=SHA, method_version=_text,
                    numerical_convergence=_text, physical_validation=_text, reasons=[_text],
                    derived_manifest=MANIFEST),
    result=dict(members_sha256=SHA, status=_one_of('withheld', 'sensitive', 'inconclusive', 'within_screen'),
                reasons=[_text],
                quantities=Map(_text, dict(unit=_text, status=_text, values=[_number], differences=[_number],
                                           diagnostics=[_text]), 'quantity'),
                physical_validation=_text),
    rejection=dict(study_id=UUID, revision=_positive_integer, factor=FACTOR, angle_deg=ANGLE,
                   provenance_sha256=SHA, status=_one_of('withheld'), reasons=[_text],
                   physical_validation=_one_of('not_validated')),
    # The records of the mesh stage. studies/mesh writes them and nothing here imports it.
    **{'mesh-geometry': dict(grid=GRID, changed_from_M=_any, geometry=_any, checkMesh_flags=_any, flagged_cells=_any,
                             shared_with_M=_any, baseline_identical=_any),
       'mesh-summary': dict(study_id=UUID, revision=_positive_integer, scope=_text,
                            grids=Map(GRID, dict(passed=_one_of(True, False), reasons=[_text],
                                                 quality_sha256=_optional(SHA)), 'grid'),
                            series=Map(FACTOR, dict(roles=[ROLE], status=_one_of('mesh_passed', 'withheld'),
                                                    reasons=[_text], size_ratios=_any), 'factor'),
                            design_review=_one_of('pending'), physical_validation=_one_of('not_validated')),
       'mesh-costs': dict(study_id=UUID, revision=_positive_integer, measured=_text, workers=_positive_integer,
                          elapsed_s=_number, grids=_any),
       'mesh-provenance': dict(study_id=UUID, revision=_positive_integer, status=_one_of('complete', 'incomplete'),
                               parent_sha256=_optional(SHA), created_utc=UTC, image_id=IMAGE, code_sha256=SHA,
                               tool_versions=[_text], protocol_doc_sha256=SHA, baseline_manifest_sha256=SHA,
                               commands=COMMANDS, files=MANIFEST),
       # Written by studies.analysis.stage.
       'mesh-check': dict(study_id=UUID, revision=_positive_integer, provenance_sha256=SHA,
                          producer_sha256=_optional(SHA), reasons=[_text],
                          grids=Map(GRID, dict(status=_one_of('consistent', 'open', 'rejected'), reasons=[_text]), 'grid'),
                          design_review=_one_of('pending'), physical_validation=_one_of('not_validated'))},
    provenance=dict(study_id=UUID, revision=_positive_integer, protocol_sha256=SHA, created_utc=UTC,
                    producer_sha256=SHA, commands=COMMANDS, files=MANIFEST,
                    origins=Map(_path, MANIFEST, 'path')),
    reference=dict(template_manifest=MANIFEST, physics=PHYSICS, numerics=NUMERICS),
    targets=dict(intended_use=_text, rules_sha256=SHA,
                 budgets=Map(_one_of('Cl', 'Cd', 'Cp_min', 'xc_Cp_min'),
                             dict(unit=_text, angles_deg=[ANGLE], absolute_budget=_positive,
                                  screen_limit=_positive), 'observable')),
)


def check_shape(value, shape, where):
    """Reject anything but the exact shape. No default, coercion or extra key."""
    if isinstance(shape, Map):
        require(isinstance(value, dict), f'{where} is not an object')
        for key, item in value.items():
            require(shape.key(key), f'{where} has an invalid {shape.name}: {key!r}')
            check_shape(item, shape.value, f'{where}[{key}]')
    elif isinstance(shape, dict):
        require(isinstance(value, dict), f'{where} is not an object')
        for label, keys in (('missing', shape.keys()-value.keys()), ('unknown', value.keys()-shape.keys())):
            require(not keys, f'{where} has {label} {", ".join(sorted(keys))}')
        for key, item in shape.items():
            check_shape(value[key], item, f'{where}.{key}')
    elif isinstance(shape, list):
        require(isinstance(value, list), f'{where} is not an array')
        for i, item in enumerate(value):
            check_shape(item, shape[0], f'{where}[{i}]')
    else:
        require(shape(value), f'{where} is not valid')


def _unique(pairs):
    keys = [k for k, _ in pairs]
    require(len(set(keys)) == len(keys), 'repeated key '+', '.join(sorted({k for k in keys if keys.count(k) > 1})))
    return dict(pairs)


def _finite(text):
    value = float(text)
    require(math.isfinite(value), 'a number is not finite')
    return value


def read(path, kind):
    """The record of one kind, and the SHA-256 of its exact bytes."""
    name = path.name
    require(path.is_file() and not path.is_symlink(), f'{name} is missing')
    data = path.read_bytes()
    try:
        record = json.loads(data.decode('utf-8'), object_pairs_hook=_unique, parse_float=_finite,
                            parse_constant=_finite)
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        raise Rejected(f'{name} is not valid JSON') from None
    except Rejected as error:
        raise Rejected(f'{name}: {error}') from None
    require(isinstance(record, dict), f'{name} is not an object')
    require(record.get('schema') == f'm12/{kind}/1', f'{name} has an unknown schema')
    check_shape(record, {'schema': _text, **SHAPES[kind]}, name)
    return record, hashlib.sha256(data).hexdigest()


def inventory(folder):
    """Every regular file below a directory. Links and special files are refused."""
    files, pending = {}, [('', folder)]
    while pending:
        prefix, path = pending.pop()
        with os.scandir(path) as entries:
            for entry in entries:
                name = prefix+entry.name
                require(not entry.is_symlink(), f'{folder.name} contains a link: {name}')
                if entry.is_dir(follow_symlinks=False):
                    pending.append((name+'/', entry.path))
                else:
                    require(entry.is_file(follow_symlinks=False),
                            f'{folder.name} contains a special file: {name}')
                    files[name] = digest(Path(entry.path))
    return files


def differences(expected, actual):
    """Paths that changed, disappeared or were added, as text. Empty when identical."""
    parts = [('missing', expected.keys()-actual.keys()), ('unexpected', actual.keys()-expected.keys()),
             ('changed', {k for k in expected.keys() & actual.keys() if expected[k] != actual[k]})]
    return '; '.join(f'{label}: {", ".join(sorted(names))}' for label, names in parts if names)


def check_inventory(folder, manifest):
    require(folder.is_dir() and not folder.is_symlink(), f'{folder.name} is missing')
    found = differences(manifest, inventory(folder))
    require(not found, f'{folder.name} does not match its inventory. {found}')
    return True


class Reasons(list):
    """Runs checks one by one, so that one defect does not hide the next."""

    def attempt(self, label, function, *args):
        try:
            return function(*args)
        except Withheld as error:
            self.append(f'{label}: {error}' if label else str(error))
        except DAMAGED as error:
            self.append(f'{label or "Study"}: Unreadable evidence, {type(error).__name__}')
        return None
