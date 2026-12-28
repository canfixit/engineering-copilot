# SPDX-License-Identifier: Apache-2.0
"""The closed mesh designs of docs/m12-protocol.md, written as blockMeshDict text.

Every grid is the accepted `revised` C-grid of src/meshing/cgrid.py with one declared change.
M is that grid, byte for byte. R and D keep it whole and append blocks outside it, because
changing the radius or wake length of the generator would also move the inner points.
"""
from dataclasses import dataclass, field
import math

from geometry.naca0012 import surface
from meshing import cgrid
from simulation.case_files import HEADER

BASE = cgrid.REVISED
WAKE_STEP = .0004          # first streamwise wake interval of the accepted grid, m
HEIGHT_CUT = .0003         # H lowers the first wall interval by this, m


@dataclass(frozen=True)
class Design:
    """`surface` and `wake` are intervals per side, `radial` layers, of the part inside M's outline."""
    grid: str
    factor: str
    surface: int = BASE.surface
    wake: int = BASE.wake
    radial: int = BASE.radial
    height_cut: float = 0.
    outer_layers: int = 0  # appended between radius 20 m and 40 m
    outer_strips: int = 0  # appended between 30 m and 60 m aft of the trailing edge
    allowed: frozenset = field(default=frozenset(), repr=False)  # mesh fields that may differ from M

    @property
    def wake_step(self):
        return WAKE_STEP*BASE.wake/self.wake

    def spec(self):
        """The `mesh` object of the interchange contract in ADR 0004."""
        wake, radial = self.wake+self.outer_strips, self.radial+self.outer_layers
        return dict(grid=self.grid, surface=self.surface, wake=wake, radial=radial,
                    cells=2*(self.surface+wake)*radial, wall_faces=2*self.surface,
                    radius_m=cgrid.RADIUS*(2 if self.outer_layers else 1),
                    aft_m=cgrid.WAKE_LENGTH*(2 if self.outer_strips else 1),
                    first_m=first_height(self, 0.), wake_step_m=self.wake_step, arc_shape=BASE.arc_shape)

    def patches(self):
        """Patch name to (type, face count)."""
        s = self.spec()
        return dict(airfoil=('wall', s['wall_faces']), farfield=('patch', 2*(s['surface']+s['wake'])),
                    outlet=('patch', 2*s['radial']), frontBack=('empty', 2*s['cells']))


_DERIVED = {'cells'}
_REFINED = frozenset({'surface', 'wake', 'radial', 'wall_faces', 'wake_step_m'} | _DERIVED)
DESIGNS = {d.grid: d for d in (
    Design('M', 'reference'),
    Design('C', 'grid', 120, 150, 84, allowed=_REFINED),
    Design('F', 'grid', 220, 275, 154, allowed=_REFINED),
    Design('H', 'height', height_cut=HEIGHT_CUT, allowed=frozenset({'first_m'})),
    Design('R', 'radius', outer_layers=16, allowed=frozenset({'radius_m', 'radial'} | _DERIVED)),
    Design('D', 'downstream', outer_strips=18, allowed=frozenset({'aft_m', 'wake'} | _DERIVED)),
)}


def design(grid):
    if grid not in DESIGNS:
        raise ValueError(f'Unknown grid {grid!r}. The designs are {", ".join(DESIGNS)}')
    return DESIGNS[grid]


def changed(d):
    """Mesh fields that differ from M. Anything undeclared is an error."""
    base, spec = DESIGNS['M'].spec(), d.spec()
    fields = {k for k in base if k != 'grid' and base[k] != spec[k]}
    if fields != d.allowed:
        raise ValueError(f'{d.grid} changes {sorted(fields)}, declared {sorted(d.allowed)}')
    return {k: dict(M=base[k], this=spec[k]) for k in base if k in fields}


def first_height(d, x):
    """First radial interval at streamwise position x, per 20 m of radial line, m.

    The cut fades to zero over the first wake chord, so H equals M from x = 2 m on.
    """
    t = min(1., max(0., x-1.))
    return cgrid.first_height(BASE, x) - d.height_cut*(1-3*t**2+2*t**3)


def _inner_expansion(d, x):
    return cgrid.growth(d.radial, first_height(d, x), cgrid.RADIUS)**(d.radial-1)


def geometric(n, expansion):
    """The n+1 fractions along an edge whose last interval is `expansion` times its first."""
    q = expansion**(1/(n-1))
    total, steps = 0., [q**j for j in range(n)]
    out = [0.]
    for step in steps:
        total += step
        out.append(total/sum(steps))
    out[-1] = 1.
    return out


def _wake(d):
    """(inner, farfield) points of the wake lines, trailing edge excluded."""
    n, length = d.wake, cgrid.WAKE_LENGTH
    q, distance, inner, outer = cgrid.growth(n, d.wake_step, length), 0., [1.], [1.]
    for j in range(1, n+1):
        distance += d.wake_step*q**(j-1)
        if j == n:
            distance = length
        inner.append(1.+distance)
        outer.append(1.+(.55*distance+.45*length*j/n))
    if d.outer_strips:
        for line, before in ((inner, inner[-1]-inner[-2]), (outer, outer[-1]-outer[-2])):
            start, m = line[-1], d.outer_strips
            # Both edges go on at the growth of the wake line, and are vertical again at the outlet.
            step = before*q
            ratio = cgrid.growth(m, step, length)
            for j in range(1, m+1):
                line.append(start+length if j == m else line[-1]+step*ratio**(j-1))
    return [((a, 0.), (b, cgrid.RADIUS)) for a, b in zip(inner[1:], outer[1:])]


def stations(d):
    """Radial lines from the leading edge to the outlet: (vertices, expansion of each segment)."""
    n, radius = d.surface, cgrid.RADIUS
    lines = []
    for i, (x, y) in enumerate(reversed(list(surface(n))[:n+1])):
        if i == 0:
            lines.append(((0., 0.), (-radius, 0.)))
        elif i == n:
            lines.append(((1., 0.), (1., radius)))
        else:
            a = math.atan2(math.sqrt(x), BASE.arc_shape*math.sqrt(1-x))
            lines.append(((x, y), (x-radius*math.cos(a), y+radius*math.sin(a))))
    result = []
    for inner, outer in lines+_wake(d):
        vertices, expansions = [inner, outer], [_inner_expansion(d, inner[0])]
        if d.outer_layers:
            # Each line goes straight on for its own length again. The first new interval
            # is the last old one times its growth.
            length, q = math.dist(inner, outer), expansions[0]**(1/(d.radial-1))
            last = length*(1-geometric(d.radial, expansions[0])[-2])
            vertices.append(tuple(2*b-a for a, b in zip(inner, outer)))
            expansions.append(cgrid.growth(d.outer_layers, last*q, length)**(d.outer_layers-1))
        result.append((vertices, expansions))
    return result


def layers(d, line):
    """Every mesh point that the design puts on one radial line."""
    vertices, expansions = line
    points = [vertices[0]]
    for a, b, n, r in zip(vertices, vertices[1:], (d.radial, d.outer_layers), expansions):
        points += [tuple(p+(q-p)*t for p, q in zip(a, b)) for t in geometric(n, r)[1:]]
    return points


def dictionary(d):
    """blockMeshDict text: one block per interval and segment, upper side first.

    The order of points and blocks is that of cgrid.block_mesh_dict, or M would not match the baseline.
    """
    vec, lines, counts = cgrid.vec, stations(d), (d.radial, d.outer_layers)
    points, blocks = {}, []
    faces = {key: [] for key in ('airfoil', 'farfield', 'outlet', 'frontBack')}
    for segment in range(len(lines[0][1])):
        for sign in (1, -1):
            for i, pair in enumerate(zip(lines, lines[1:])):
                (a, ra), (b, rb) = pair if sign == 1 else pair[::-1]
                quad = [(x, sign*y) for x, y in (a[segment], b[segment], b[segment+1], a[segment+1])]
                for j in range(4):
                    (x, y), (u, v), (s, t) = quad[j], quad[(j+1) % 4], quad[j-1]
                    if (u-x)*(t-y) <= (v-y)*(s-x):
                        raise ValueError(f'Invalid block {i}, side {sign}, segment {segment}')
                ids = [points.setdefault((x, y, z), len(points)) for z in (0, 1) for x, y in quad]
                ra, rb = ra[segment], rb[segment]
                # Radial edges 4,5,6,7 start at local vertices 0,1,5,4.
                blocks.append(f'hex {vec(ids)} (1 {counts[segment]} 1) '
                              f'edgeGrading {vec((1,1,1,1,ra,rb,rb,ra,1,1,1,1))}')

                def face(key, order, ids=ids):
                    faces[key].append(vec(ids[j] for j in order))

                if segment == 0 and i < d.surface:
                    face('airfoil', (0, 1, 5, 4))
                if segment == len(lines[0][1])-1:
                    face('farfield', (3, 7, 6, 2))
                if i == len(lines)-2:
                    face('outlet', (1, 2, 6, 5) if sign == 1 else (0, 4, 7, 3))
                face('frontBack', (0, 3, 2, 1))
                face('frontBack', (4, 5, 6, 7))
    boundary = [f'{k} {{ type {kind}; faces ( '+' '.join(faces[k])+' ); }'
                for k, (kind, _) in d.patches().items()]
    return (HEADER+'scale 1;\nvertices (\n'+'\n'.join(map(vec, points))+'\n);\nblocks (\n'
            + '\n'.join(blocks)+'\n);\nedges ();\nboundary (\n'+'\n'.join(boundary)
            + '\n);\nmergePatchPairs ();\n')
