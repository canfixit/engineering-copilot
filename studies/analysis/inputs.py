# SPDX-License-Identifier: Apache-2.0
"""The inputs of a case, generated again from the closed design. Writes no file and runs no mesh tool.

Every text that a case may change has one exact form, so a value that is merely close is refused.
blockMesh does not run here, so the polyMesh files have no digest of this module. `points` gives
the coordinates instead, and `meshes.check_geometry` compares them with the lists of a mesh.
This is separate from studies/mesh on purpose. Both follow docs/m12-protocol.md.
"""
from dataclasses import replace
import functools
import hashlib
from itertools import islice

from meshing import cgrid
from meshing.cgrid import RADIUS, REVISED, WAKE_LENGTH, vec
from simulation import case_files, parameters
from validation.convergence import check

from studies.analysis import design

# The perturbed literals have the write precision of the case. This also gives the literals of M.
PRECISION = 12
OUTLET = 'outlet { type zeroGradient; }'
LITERALS = {'0/k': ('0.00135', 'k_m2_s2'), '0/omega': ('6.7082039325', 'omega_s_inv')}


def reference_text(name, angle):
    """One rendered case file of the reference. The mesh dictionary is not generated here."""
    return case_files.render(REVISED, parameters.propose(angle), 'not generated')[name]


def text(name, role, angle):
    """The only accepted content of a file that this role may change."""
    if name == 'system/blockMeshDict':
        return dictionary(role)
    reference = reference_text(name, angle)
    if role == 'B':
        value = 'uniform '+(vec(parameters.propose(angle)['U_m_s']) if name == '0/U' else LITERALS[name][0])
        return reference.replace(OUTLET, f'outlet {{ type inletOutlet; inletValue {value}; value {value}; }}')
    literal, key = LITERALS[name]
    return reference.replace(literal, f'{design.turbulence(role)[key]:.{PRECISION}g}')


def check_rendered(files, role, angle):
    """`files` is an input manifest. The changed files must have the digests of the exact texts."""
    if design.GRID_OF[role] in design.OPEN:
        return  # no counts to generate from, and refused for that reason
    wrong = [name for name in sorted(design.allowed_changes(role))
             if files.get(name) != hashlib.sha256(text(name, role, angle).encode()).hexdigest()]
    check(not wrong, f'{", ".join(wrong)} differs from the exact text of the declared change')


def _first_height(grid, x):
    t = min(1., max(0., x-1.))
    return cgrid.first_height(REVISED, x)-(design.HEIGHT_CUT*(1-3*t**2+2*t**3) if grid == 'H' else 0.)


@functools.cache
def lines(grid):
    """Upper radial lines, leading edge to outlet: (wall or wake point, farfield point, growth per layer)."""
    surface, wake, radial = design.COUNTS.get(grid, design.COUNTS['M'])
    ends = list(islice(cgrid.stations(replace(REVISED, surface=surface)), surface+1))
    step, distance = design.WAKE_STEP*REVISED.wake/wake, 0.
    ratio = cgrid.growth(wake, step, WAKE_LENGTH)
    for j in range(1, wake+1):
        distance = WAKE_LENGTH if j == wake else distance+step*ratio**(j-1)
        ends.append(((1.+distance, 0.), (1.+(.55*distance+.45*WAKE_LENGTH*j/wake), RADIUS)))
    return [(inner, outer, cgrid.growth(radial, _first_height(grid, inner[0]), RADIUS)) for inner, outer in ends]


@functools.cache
def points(grid):
    """Every mesh point of the upper side, by radial line and then outwards. The lower side mirrors it."""
    radial = design.COUNTS.get(grid, design.COUNTS['M'])[2]
    result = []
    for (x, y), (u, v), q in lines(grid):
        part = [(q**j-1)/(q**radial-1) for j in range(radial+1)]
        result.append([(x+(u-x)*t, y+(v-y)*t) for t in part])
    return result


@functools.cache
def dictionary(grid):
    """blockMeshDict in the layout of meshing.cgrid, which has the wake step and first height of M built in."""
    surface, _, radial = design.COUNTS.get(grid, design.COUNTS['M'])
    numbers, blocks, patches = {}, [], dict(airfoil=[], farfield=[], outlet=[], frontBack=[])
    edges = [(inner, outer, q**(radial-1)) for inner, outer, q in lines(grid)]
    for sign in (1, -1):
        for i, pair in enumerate(zip(edges, edges[1:])):
            (a, d, ra), (b, c, rb) = pair[::sign]
            ids = [numbers.setdefault((x, sign*y, z), len(numbers)) for z in (0, 1) for x, y in (a, b, c, d)]
            blocks.append(f'hex {vec(ids)} (1 {radial} 1) edgeGrading {vec((1, 1, 1, 1, ra, rb, rb, ra, 1, 1, 1, 1))}')
            faces = dict(farfield=[(3, 7, 6, 2)], frontBack=[(0, 3, 2, 1), (4, 5, 6, 7)])
            if i < surface:
                faces['airfoil'] = [(0, 1, 5, 4)]
            if i == len(edges)-2:
                faces['outlet'] = [(1, 2, 6, 5) if sign == 1 else (0, 4, 7, 3)]
            for name, orders in faces.items():
                patches[name] += [vec(ids[j] for j in order) for order in orders]
    kinds = dict(airfoil='wall', frontBack='empty')
    boundary = [f'{name} {{ type {kinds.get(name, "patch")}; faces ( {" ".join(rows)} ); }}'
                for name, rows in patches.items()]
    parts = (('vertices (', map(vec, numbers)), ('blocks (', blocks))
    body = ''.join(f'{title}\n'+'\n'.join(rows)+'\n);\n' for title, rows in parts)
    return (f'{case_files.HEADER}scale 1;\n{body}edges ();\nboundary (\n'+'\n'.join(boundary)
            + '\n);\nmergePatchPairs ();\n')
