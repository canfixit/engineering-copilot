# SPDX-License-Identifier: Apache-2.0
"""Structured C-grid around the NACA 0012, written as a blockMeshDict.

Two variants are kept. `original` targeted a wall-resolved boundary layer and
fails checkMesh. `revised` uses wall functions and is the baseline mesh. See
docs/engineering-methodology.md for the comparison.
"""
from dataclasses import dataclass
import math

from geometry.naca0012 import SURFACE_INTERVALS, surface

RADIUS = 20.       # farfield distance, m
WAKE_LENGTH = 30.  # trailing edge to outlet, m
OUTLET = 1. + WAKE_LENGTH


@dataclass(frozen=True)
class Variant:
    name: str
    wake: int             # intervals per wake side
    radial: int           # layers from wall to farfield
    arc_shape: float      # leading-edge fan distribution
    wall_k: str           # wall boundary entries matching the near-wall treatment
    wall_nut: str
    surface: int = SURFACE_INTERVALS

    @property
    def cells(self):
        return 2*(self.surface+self.wake)*self.radial


ORIGINAL = Variant('original', 96, 96, .25,
                   'fixedValue; value uniform 1e-12',
                   'nutLowReWallFunction; value uniform 0')
REVISED = Variant('revised', 200, 112, .32,
                  'kqRWallFunction; value uniform 0.00135',
                  'nutkWallFunction; value uniform 0')
VARIANTS = {v.name: v for v in (ORIGINAL, REVISED)}


def vec(values):
    return "(" + " ".join(f"{x:.15g}" for x in values) + ")"


def growth(n, first, length):
    """Geometric ratio so that n intervals starting at `first` span `length`."""
    lo, hi = 1., 2.
    for _ in range(64):
        q = (lo+hi)/2
        if first*sum(q**j for j in range(n)) < length:
            lo = q
        else:
            hi = q
    return (lo+hi)/2


def _original_wake(n):
    inner, outer = 1., 1.
    qi, qo = growth(n, .0002, WAKE_LENGTH), growth(n, .05, WAKE_LENGTH)
    for j in range(n):
        inner += .0002*qi**j
        outer += .05*qo**j
        if j == n-1:
            inner = outer = OUTLET
        yield (inner, 0.), (outer, RADIUS)


def _revised_wake(n):
    distance = 0.
    q = growth(n, .0004, WAKE_LENGTH)
    for j in range(1, n+1):
        distance += .0004*q**(j-1)
        if j == n:
            distance = WAKE_LENGTH
        # Spread the top edge of each wake strip at the farfield.
        outside = .55*distance + .45*WAKE_LENGTH*j/n
        yield (1.+distance, 0.), (1.+outside, RADIUS)


def stations(variant):
    """(wall or wake point, farfield point) pairs, leading edge to outlet."""
    n = variant.surface
    for i, (x, y) in enumerate(reversed(list(surface(n))[:n+1])):
        if i == 0:
            yield (0., 0.), (-RADIUS, 0.)
        elif i == n:
            yield (1., 0.), (1., RADIUS)
        else:
            a = math.atan2(math.sqrt(x), variant.arc_shape*math.sqrt(1-x))
            yield (x, y), (x-RADIUS*math.cos(a), y+RADIUS*math.sin(a))
    wake = _original_wake if variant.name == 'original' else _revised_wake
    yield from wake(variant.wake)


def first_height(variant, x):
    """Nominal first radial interval at streamwise position x, m."""
    if variant.name == 'original':
        return 1e-5
    return .0015 + .0016*max(0., x-1.)


def radial_expansion(variant, x):
    """blockMesh expansion ratio, last interval over first."""
    return growth(variant.radial, first_height(variant, x), RADIUS)**(variant.radial-1)


def _grading(variant, a, b):
    if variant.name == 'original':
        return f"simpleGrading (1 {radial_expansion(variant, a[0][0]):.15g} 1)"
    # Radial edges 4,5,6,7 start at local vertices 0,1,5,4.
    ra, rb = (radial_expansion(variant, line[0][0]) for line in (a, b))
    return f"edgeGrading {vec((1,1,1,1,ra,rb,rb,ra,1,1,1,1))}"


def block_mesh_dict(variant):
    points, blocks = {}, []
    faces = {key: [] for key in ('airfoil', 'farfield', 'outlet', 'frontBack')}
    lines = list(stations(variant))
    for sign in (1, -1):
        for i, (left, right) in enumerate(zip(lines, lines[1:])):
            a, b = (left, right) if sign == 1 else (right, left)
            quad = [(x, sign*y) for x, y in (a[0], b[0], b[1], a[1])]
            for j in range(4):
                x, y = quad[j]
                u, v = quad[(j+1) % 4]
                s, t = quad[j-1]
                if (u-x)*(t-y) <= (v-y)*(s-x):
                    raise ValueError(f"Invalid block {i}, side {sign}")
            ids = [points.setdefault((x, y, z), len(points))
                   for z in (0, 1) for x, y in quad]
            blocks.append(f"hex {vec(ids)} (1 {variant.radial} 1) {_grading(variant, a, b)}")

            def face(key, order):
                faces[key].append(vec(ids[j] for j in order))

            if i < variant.surface:
                face('airfoil', (0, 1, 5, 4))
            face('farfield', (3, 7, 6, 2))
            if i == variant.surface+variant.wake-1:
                face('outlet', (1, 2, 6, 5) if sign == 1 else (0, 4, 7, 3))
            face('frontBack', (0, 3, 2, 1))
            face('frontBack', (4, 5, 6, 7))
    kinds = dict(airfoil='wall', frontBack='empty')
    boundary = [f"{k} {{ type {kinds.get(k, 'patch')}; faces ( " +
                " ".join(v) + " ); }" for k, v in faces.items()]
    return ("scale 1;\nvertices (\n" + "\n".join(map(vec, points)) +
            "\n);\nblocks (\n" + "\n".join(blocks) +
            "\n);\nedges ();\nboundary (\n" + "\n".join(boundary) +
            "\n);\nmergePatchPairs ();")


def patch_faces(variant):
    n, w, r = variant.surface, variant.wake, variant.radial
    return dict(airfoil=2*n, farfield=2*(n+w), outlet=2*r, frontBack=2*variant.cells)
