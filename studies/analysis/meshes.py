# SPDX-License-Identifier: Apache-2.0
"""Recheck a mesh audit from its own files, for any size in the closed design."""
import math
import re

from meshing import polymesh
from meshing.cgrid import patch_faces
from meshing.quality import parse_check_mesh
from simulation import parameters
from validation.convergence import check

from studies.analysis import design, records

TYPES = dict(airfoil='wall', farfield='patch', outlet='patch', frontBack='empty')
GENERATE = [['foamDictionary', 'system/blockMeshDict', '-entry', 'scale', '-value'], ['blockMesh'],
            ['checkMesh', '-allTopology', '-allGeometry']]
# What a finished audit ran: the tool versions, one generation and the repeated one.
COMMANDS = [['dpkg-query', '-W', 'openfoam', 'libopenfoam'], *GENERATE, *GENERATE]
# Below payload/, one log for each command above.
LOGS = ('versions', *(prefix+name for prefix in ('', 'repeat-') for name in ('foamDictionary', 'blockMesh', 'checkMesh')))
REPORTS = ('logs/checkMesh.log', 'logs/repeat-checkMesh.log')
LENGTH = 1e-8    # m, coordinates are written with 12 digits
POSITION = 1e-9  # m, between a mesh point and its place in the design
BUCKET = 1e-6    # m, far below the smallest spacing of any design


class Mesh:
    """The lists of one ASCII polyMesh, read once."""

    def __init__(self, folder):
        self.folder = folder
        self.points, self.faces = polymesh.points(folder), polymesh.faces(folder)
        self.owner, self.neighbour = polymesh.labels(folder/'owner'), polymesh.labels(folder/'neighbour')


def faces_expected(spec):
    """Internal and total face counts of a one-cell-deep C-grid."""
    patches = patch_faces(design.variant(spec))
    sides = sum(n for name, n in patches.items() if name != 'frontBack')
    internal = (4*spec['cells']-sides)//2
    return internal, internal+sum(patches.values())


def check_topology(mesh, spec):
    """Counts, patches and leading dimensions, taken from the mesh and not from its labels."""
    internal, total = faces_expected(spec)
    check(len(mesh.faces) == total, f'The mesh lists {len(mesh.faces)} faces, expected {total}')
    check(len(mesh.owner) == total and len(mesh.neighbour) == internal and
          set(mesh.owner) == set(range(spec['cells'])), 'The mesh cells do not match the specification')
    boundary, start = polymesh.body(mesh.folder/'boundary'), internal
    for name, count in patch_faces(design.variant(spec)).items():
        entry = polymesh.patch_entry(boundary, name)
        check(re.search(rf"\btype\s+{TYPES[name]}\s*;", entry) and
              polymesh.patch_range(mesh.folder, name) == (start, count), f'Unexpected patch {name}')
        start += count
    x, y = ([p[i] for p in mesh.points] for i in (0, 1))
    for actual, target, name in ((min(x), -spec['radius_m'], 'radius'), (max(x), 1+spec['aft_m'], 'outlet'),
                                 (max(y), spec['radius_m'], 'radius'), (min(y), -spec['radius_m'], 'radius')):
        check(abs(actual-target) < LENGTH, f'The {name} is not where the specification puts it')
    plane = {(a, b) for a, b, c in mesh.points if c == 0}
    for (a, b), name in (((-spec['first_m'], 0.), 'first height at the leading edge'),
                         ((1., spec['first_m']), 'first height at the trailing edge'),
                         ((1+spec['wake_step_m'], 0.), 'first wake step')):
        check(any(abs(a-c) < LENGTH and abs(b-d) < LENGTH for c, d in plane), f'The {name} differs')
    return True


def _places(upper):
    """Number of each design point on both sides, and a lookup that allows for the written precision."""
    numbers, buckets = {}, {}
    for sign in (1, -1):
        for line in upper:
            for x, y in line:
                numbers.setdefault((x+0., sign*y+0.), len(numbers))
    for (x, y), n in numbers.items():
        buckets.setdefault((math.floor(x/BUCKET), math.floor(y/BUCKET)), []).append((x, y, n))

    def find(x, y):
        keys = {(math.floor((x+a)/BUCKET), math.floor((y+b)/BUCKET)) for a in (-POSITION, POSITION)
                for b in (-POSITION, POSITION)}
        near = [n for key in keys for u, v, n in buckets.get(key, ()) if math.dist((x, y), (u, v)) <= POSITION]
        return near[0] if len(near) == 1 else None
    return numbers, find


def check_extrusion(mesh, where=None):
    """The mesh is one cell deep: each cell has its own front and back, and every other face joins them.

    The other checks look at a flat view, which cannot tell the front from the back.
    `where` names the place of each point in that view. By default it is the rounded position.
    """
    where = where or [(round(x, 9), round(y, 9)) for x, y, _ in mesh.points]
    start, count = polymesh.patch_range(mesh.folder, 'frontBack')
    ends, sound = {}, True
    for i, (face, cell) in enumerate(zip(mesh.faces, mesh.owner)):
        front, back = (frozenset(where[p] for p in face if mesh.points[p][2] == z) for z in (0., parameters.SPAN))
        if start <= i < start+count:
            ends.setdefault(cell, []).append((front, back))
            sound = sound and len(face) == 4 and {len(front), len(back)} == {0, 4}
        else:
            sound = sound and len(face) == 4 and len(front) == 2 and front == back
    # With one face in each plane, both unions are the same four places.
    sound = sound and 2*len(ends) == count and all(
        len(pair) == 2 and pair[0][0] | pair[1][0] == pair[0][1] | pair[1][1] for pair in ends.values())
    check(sound, 'Not every cell has its own front and back face, with side faces that join the two planes')
    return True


def check_geometry(mesh, upper, surface):
    """Every point, cell and face against the design. `upper` holds its radial lines, wall to farfield.

    With all points in place and every cell on its own quadrilateral of the design, spacing, growth
    and overlap with another design follow. The order of the corners of a face is left to checkMesh.
    """
    numbers, find = _places(upper)
    where = [find(x, y) for x, y, _ in mesh.points]
    lost = where.count(None)
    check(not lost, f'{lost} points are not where the design puts them')
    ends = [z for *_, z in mesh.points]
    check(set(ends) == {0., parameters.SPAN} and len(set(zip(where, ends))) == len(where) == 2*len(numbers),
          'The mesh does not have every design point once in each plane')
    cells, edges = [], dict(airfoil=set(), farfield=set(), outlet=set())
    for sign in (1, -1):
        rows = [[numbers[x+0., sign*y+0.] for x, y in line] for line in upper]
        for i, (a, b) in enumerate(zip(rows, rows[1:])):
            cells += [frozenset(c) for c in zip(a, b, b[1:], a[1:])]
            edges['farfield'].add(frozenset((a[-1], b[-1])))
            if i < surface:
                edges['airfoil'].add(frozenset((a[0], b[0])))
        edges['outlet'].update(frozenset(e) for e in zip(rows[-1], rows[-1][1:]))
    corners = [set() for _ in cells]
    for cells_of in (mesh.owner, mesh.neighbour):
        for face, cell in zip(mesh.faces, cells_of):
            corners[cell].update(where[p] for p in face)
    check(len(set(cells)) == len(cells) and set(map(frozenset, corners)) == set(cells),
          'The cells are not those of the design')
    check_extrusion(mesh, where)
    internal = [frozenset(where[p] for p in face) for face in mesh.faces[:len(mesh.neighbour)]]
    sound = len(set(internal)) == len(internal) and all(
        len(pair) == 2 and pair <= corners[a] and pair <= corners[b] and a != b
        for pair, a, b in zip(internal, mesh.owner, mesh.neighbour))
    check(sound, 'The internal faces do not join the cells of the design')
    for name, expected in edges.items():
        start, count = polymesh.patch_range(mesh.folder, name)
        found = [frozenset(where[p] for p in face) for face in mesh.faces[start:start+count]]
        check(len(found) == len(expected) and set(found) == expected, f'Patch {name} is not on its design edges')
    return True


def cell_corners(mesh, cells):
    """In-plane corners per cell, as in validation.release.cell_keys but for any size."""
    corners = [set() for _ in range(cells)]
    for cells_of in (mesh.owner, mesh.neighbour):
        for face, cell in zip(mesh.faces, cells_of):
            corners[cell].update((round(mesh.points[i][0], 9), round(mesh.points[i][1], 9)) for i in face)
    return [frozenset(c) for c in corners]


def check_payload(folder, record):
    """One grid name for the folder, the record and its mesh, and every byte of the payload."""
    grid = folder.name
    others = {record['grid'], record['mesh']['grid']}-{grid}
    check(not others, f'The audit under grid {grid} names grid {", ".join(sorted(others))}')
    records.check_inventory(folder/'payload', record['mesh_manifest'])
    geometry, _ = records.read(folder/'payload/geometry.json', 'mesh-geometry')
    check(geometry['grid'] == grid, f'geometry.json under grid {grid} names grid {geometry["grid"]}')
    return folder/'payload'


def read_metrics(text):
    """The metrics of a checkMesh report. `wall_faces` is not in it."""
    parsed, volume = parse_check_mesh(text), re.search(r'Min volume = ([-+0-9.eE]+)', text)
    metrics = dict(cells=parsed['cells'], max_aspect=parsed['max_aspect_ratio'],
                   min_determinant=parsed['min_determinant'], max_skew=parsed['max_skewness'],
                   max_nonorth_deg=parsed['max_non_orthogonality_deg'], failed_checks=parsed['failed_checks'],
                   high_aspect_cells=parsed['high_aspect_ratio_cells'],
                   low_determinant_cells=parsed['small_determinant_cells'],
                   min_volume_m3=float(volume[1].rstrip('.')) if volume else None)
    return parsed['passed'], metrics


def check_quality(record, payload, spec):
    """The audit must have passed, and both of its checkMesh reports must still say so."""
    check(record['mesh'] == spec, 'The audit is for another mesh specification')
    check(record['passed'] is True and not record['reasons'], 'The mesh audit did not pass')
    check(record['commands'] == COMMANDS and record['exits'] == [0]*len(COMMANDS),
          'The mesh commands are not those of a finished audit, or one failed')
    missing = [name for name in LOGS if f'logs/{name}.log' not in record['mesh_manifest']]
    check(not missing, f'Mesh logs are missing: {", ".join(missing)}')
    metrics = record['metrics']
    for name in REPORTS:
        passed, found = read_metrics((payload/name).read_text(errors='replace'))
        wrong = sorted(k for k, v in found.items() if v is None or metrics[k] != v)
        check(not wrong, f'Mesh metrics disagree with {name}: {", ".join(wrong)}')
        check(passed and not (found['failed_checks'] or found['high_aspect_cells'] or
                              found['low_determinant_cells']) and found['min_volume_m3'] > 0,
              'checkMesh flags this mesh')
    check((metrics['cells'], metrics['wall_faces']) == (spec['cells'], spec['wall_faces']),
          'The mesh size does not match the specification')
