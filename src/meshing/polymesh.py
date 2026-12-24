# SPDX-License-Identifier: Apache-2.0
"""Minimal reader for ASCII OpenFOAM polyMesh and field files."""
import math
import re


class FoamFormatError(ValueError):
    pass


def body(path):
    """File content after the FoamFile header, comments removed."""
    text = path.read_text()
    if not re.search(r'format\s+ascii\s*;', text):
        raise FoamFormatError(f'Expected ASCII in {path}')
    return re.sub(r'/\*.*?\*/|//[^\n]*', '', text, flags=re.S).split('}', 1)[1]


def list_data(text):
    match = re.search(r'\b(\d+)\s*\(', text)
    if match is None:
        raise FoamFormatError('Missing OpenFOAM list')
    return int(match[1]), text[match.end():text.rfind(')')]


def scalars(text):
    n, raw = list_data(text)
    values = list(map(float, raw.split()))
    if len(values) != n or not all(map(math.isfinite, values)):
        raise FoamFormatError('Invalid scalar list')
    return values


def labels(path):
    n, raw = list_data(body(path))
    values = list(map(int, raw.split()))
    if len(values) != n:
        raise FoamFormatError(f'Unexpected label count in {path}')
    return values


def _rows(path):
    n, raw = list_data(body(path))
    rows = re.findall(r'\(([^()]*)\)', raw)
    if len(rows) != n:
        raise FoamFormatError(f'Unexpected entry count in {path}')
    return rows


def points(mesh):
    return [tuple(map(float, row.split())) for row in _rows(mesh/'points')]


def faces(mesh):
    return [tuple(map(int, row.split())) for row in _rows(mesh/'faces')]


def patch_entry(text, name):
    match = re.search(r'\b'+name+r'\s*\{([^}]*)\}', text)
    if match is None:
        raise FoamFormatError(f'Missing patch {name}')
    return match[1]


def patch_range(mesh, name):
    entry = patch_entry(body(mesh/'boundary'), name)
    return tuple(int(re.search(key+r'\s+(\d+)', entry)[1]) for key in ('startFace', 'nFaces'))
