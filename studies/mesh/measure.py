# SPDX-License-Identifier: Apache-2.0
"""What a generated polyMesh actually contains, read from its files and not from its design.

Lengths in metres. The mesh is one cell deep, so everything is measured in the plane z = 0.
"""
import hashlib
import math
import re
import struct
from statistics import median

from geometry.naca0012 import half_thickness
from meshing import polymesh
from simulation import parameters
from studies.mesh import designs

# Coordinates are written with 12 significant digits, so 1e-10 m at the outlet.
TOLERANCE_M = 1e-9
# Appended blocks must go on from the old ones: first new interval over last old one.
JOIN = (1., 1.1)
SAMPLES = 15  # inside each wall panel, equally spaced in the cosine angle


class MeshStructureError(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise MeshStructureError(message)


def spread(values):
    values = list(values)
    return dict(min=min(values), median=median(values), max=max(values))


def ratios(steps):
    return [b/a for a, b in zip(steps, steps[1:])]


def centroid(a, b, c, d):
    """Area centroid of a quadrilateral, which is where OpenFOAM puts the centre of its extrusion.

    The mean of the four corners is another point whenever the cell tapers.
    """
    parts = []
    for p, q in ((b, c), (c, d)):
        area = (p[0]-a[0])*(q[1]-a[1])-(p[1]-a[1])*(q[0]-a[0])
        parts.append((area, (p[0]-a[0]+q[0]-a[0])/3, (p[1]-a[1]+q[1]-a[1])/3))
    total = sum(area for area, _, _ in parts)
    require(total != 0, 'A cell has no area')
    return tuple(a[k]+sum(part[0]*part[k+1] for part in parts)/total for k in (0, 1))


def patches(mesh):
    """Patch name to (type, face count, first face)."""
    found = {}
    for name, entry in re.findall(r'(\w+)\s*\{([^}]*)\}', polymesh.body(mesh/'boundary')):
        value = {key: re.search(rf'\b{key}\s+(\w+)\s*;', entry) for key in ('type', 'nFaces', 'startFace')}
        require(all(value.values()), f'Incomplete patch {name}')
        found[name] = (value['type'][1], int(value['nFaces'][1]), int(value['startFace'][1]))
    return found


class Mesh:
    """The C-grid as radial lines of points, recovered from cell connectivity alone."""

    def __init__(self, folder):
        self.points, self.faces = polymesh.points(folder), polymesh.faces(folder)
        self.owner, neighbour = polymesh.labels(folder/'owner'), polymesh.labels(folder/'neighbour')
        self.patches = patches(folder)
        require(len(self.faces) == len(self.owner), 'Face count mismatch')
        self.cells = max(self.owner+neighbour)+1
        self.quads = {}
        for i in self._range('frontBack'):
            face = self.faces[i]
            if all(self.points[p][2] == 0 for p in face):
                require(len(face) == 4 and self.owner[i] not in self.quads, 'Not one quadrilateral per cell')
                self.quads[self.owner[i]] = face[::-1]
        require(len(self.quads) == self.cells, 'Not one quadrilateral per cell')
        self.plane = [p[:2] for p in self.points]
        self.centres = {}
        for cell, quad in self.quads.items():
            self.centres[cell] = centroid(*(self.plane[p] for p in quad))
        self.edges = {}
        for cell, quad in self.quads.items():
            for a, b in zip(quad, quad[1:]+quad[:1]):
                self.edges.setdefault(frozenset((a, b)), []).append(cell)
        self.sides = {'upper': self._side(1), 'lower': self._side(-1)}
        marched = [c for _, columns in self.sides.values() for column in columns for c in column]
        require(len(marched) == self.cells == len(set(marched)), 'Radial columns do not cover every cell once')

    def _range(self, name):
        require(name in self.patches, f'Missing patch {name}')
        _, count, start = self.patches[name]
        return range(start, start+count)

    def patch_edges(self, name):
        """The edges of a patch in the plane z = 0."""
        return {frozenset(p for p in self.faces[i] if self.points[p][2] == 0) for i in self._range(name)}

    def xy(self, point):
        return self.plane[point]

    def centre(self, cell):
        return self.centres[cell]

    def area(self, cell):
        # Half the cross product of the diagonals.
        (ax, ay), (bx, by), (cx, cy), (dx, dy) = (self.plane[p] for p in self.quads[cell])
        return ((cx-ax)*(dy-by)-(dx-bx)*(cy-ay))/2

    def _side(self, sign):
        starts = []
        wall = self.patch_edges('airfoil')
        for edge, cells in self.edges.items():
            wake = all(self.xy(p)[1] == 0 and self.xy(p)[0] >= 1 for p in edge)
            if edge in wall or wake:
                starts += [(edge, c) for c in cells if sign*self.centre(c)[1] > 0]
        starts.sort(key=lambda s: sum(self.xy(p)[0] for p in s[0]))
        lines, columns, far = [], [], self.patch_edges('farfield')
        for edge, cell in starts:
            left, right = sorted(edge, key=lambda p: self.xy(p)[0])
            chains, column = ([left], [right]), []
            while True:
                column.append(cell)
                quad = self.quads[cell]
                i = quad.index(left)
                # The neighbour of `left` that is not `right` is the next point outwards.
                step = -1 if quad[(i+1) % 4] == right else 1
                left, right = quad[(i+step) % 4], quad[(i+2) % 4]
                for chain, p in zip(chains, (left, right)):
                    chain.append(p)
                edge = frozenset((left, right))
                following = [c for c in self.edges[edge] if c != cell]
                if not following:
                    break
                cell = following[0]
            require(edge in far, 'A radial column does not end at the farfield')
            require(not lines or lines[-1] == chains[0], 'Neighbouring columns do not share a radial line')
            lines.append(chains[0])
            lines[len(columns)+1:] = [chains[1]]
            columns.append(column)
        return lines, columns

    def corner_hash(self, cells):
        """One hash of the corner coordinates of a set of cells, whatever their numbering."""
        # Adding zero makes -0 and 0 the same.
        flat = [(x+0., y+0.) for x, y in self.plane]
        rows = sorted(sorted(flat[p] for p in self.quads[c]) for c in cells)
        digest = hashlib.sha256()
        for a, b, c, d in rows:
            digest.update(struct.pack('<8d', *a, *b, *c, *d))
        return digest.hexdigest()

    def part(self, stations, layers, first=0):
        """The cells of the first `stations` columns and `layers` layers on both sides."""
        return [c for _, columns in self.sides.values() for column in columns[first:stations] for c in column[:layers]]

    def inward_faces(self):
        """Boundary faces whose normal does not point out of the cell that owns them."""
        wrong = 0
        for name in self.patches:
            for i in self._range(name):
                (ax, ay, az), (bx, by, bz), (cx, cy, cz), (dx, dy, dz) = (self.points[j] for j in self.faces[i])
                ux, uy, uz, vx, vy, vz = cx-ax, cy-ay, cz-az, dx-bx, dy-by, dz-bz
                x, y = self.centres[self.owner[i]]
                wrong += ((uy*vz-uz*vy)*((ax+bx+cx+dx)/4-x) + (uz*vx-ux*vz)*((ay+by+cy+dy)/4-y)
                          + (ux*vy-uy*vx)*((az+bz+cz+dz)/4-parameters.SPAN/2)) <= 0
        return wrong


def panel_deviation(panels):
    """Largest distance from the straight wall panels to the section, at SAMPLES points inside each.

    The true maximum can only be larger. Between samples nothing is known.
    """
    worst = 0.
    for (ax, ay), (bx, by) in panels:
        length = math.dist((ax, ay), (bx, by))
        ta, tb = (math.acos(1-2*min(1., max(0., x))) for x in (ax, bx))
        for k in range(1, SAMPLES+1):
            x = (1-math.cos(ta+(tb-ta)*k/(SAMPLES+1)))/2
            y = half_thickness(x)
            worst = max(worst, abs((bx-ax)*(y-ay)-(by-ay)*(x-ax))/length)
    return worst


def measure(mesh, design):
    """Measured geometry, and every reason why it is not the declared design."""
    spec, reasons = design.spec(), []

    def check(ok, message):
        if not ok:
            reasons.append(message)

    expected = design.patches()
    actual = {name: (kind, count) for name, (kind, count, _) in mesh.patches.items()}
    check(actual == expected, f'Patches are {actual}, expected {expected}')
    check(mesh.cells == spec['cells'], f'{mesh.cells} cells, expected {spec["cells"]}')
    inward = mesh.inward_faces()
    check(inward == 0, f'{inward} boundary faces point inwards')
    zs = sorted({p[2] for p in mesh.points})
    check(zs == [0., parameters.SPAN], f'Not one layer across the span: {zs[:4]}')

    intended = [designs.layers(design, line) for line in designs.stations(design)]
    sides = {}
    for name, (lines, _) in mesh.sides.items():
        sign = 1 if name == 'upper' else -1
        sides[name] = [[(x, sign*y) for x, y in map(mesh.xy, line)] for line in lines]
    shapes = [[len(line) for line in lines] for lines in (*sides.values(), intended)]
    check(shapes[0] == shapes[1] == shapes[2], 'The radial lines do not have the intended number of points')
    if reasons:
        return dict(patches=actual, cells=mesh.cells, inward_boundary_faces=inward), reasons

    def deviation(a, b):
        return max(math.dist(p, q) for la, lb in zip(a, b) for p, q in zip(la, lb))

    from_design = max(deviation(side, intended) for side in sides.values())
    check(from_design <= TOLERANCE_M, f'Points are up to {from_design:g} m from the design')
    mirror = deviation(sides['upper'], sides['lower'])
    check(mirror <= TOLERANCE_M, f'The two sides differ by up to {mirror:g} m')
    (upper, _), (lower, _) = mesh.sides.values()
    n = design.surface
    closed = upper[0][0] == lower[0][0] and upper[n][0] == lower[n][0]
    check(closed, 'The leading or trailing edge is not closed')
    lines = sides['upper']
    chord = lines[n][0][0]-lines[0][0][0]
    check(abs(chord-parameters.CHORD) <= TOLERANCE_M, f'The chord is {chord:g} m')
    wall = [line[0] for line in lines[:n+1]]
    offsets = max(abs(y-half_thickness(x)) for x, y in wall[1:-1])
    check(offsets <= TOLERANCE_M, f'Wall points are up to {offsets:g} m from the section')
    flat = [mesh.xy(p) for side in (upper, lower) for line in side for p in line]
    extent = dict(x_min_m=min(x for x, _ in flat), x_max_m=max(x for x, _ in flat),
                  y_min_m=min(y for _, y in flat), y_max_m=max(y for _, y in flat))
    size = spec['radius_m']
    limits = (-size, parameters.CHORD+spec['aft_m'], -size, size)
    check(all(abs(a-b) <= TOLERANCE_M for a, b in zip(extent.values(), limits)), f'The domain is {extent}')
    areas = [mesh.area(c) for c in mesh.quads]
    check(min(areas) > 0, f'{sum(a <= 0 for a in areas)} cells have no positive area')

    panels = list(zip(wall, wall[1:]))
    lengths = [math.dist(a, b) for a, b in panels]
    steps = [[math.dist(a, b) for a, b in zip(line, line[1:])] for line in lines]
    heights = [s[0] for s in steps]
    centres = []
    for (a, b), column in zip(panels, mesh.sides['upper'][1]):
        x, y = mesh.centre(column[0])
        centres.append(abs((b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]))/math.dist(a, b))
    wake = [b[0][0]-a[0][0] for a, b in zip(lines[n:], lines[n+1:])]
    outer = [b[-1][0]-a[-1][0] for a, b in zip(lines[n:], lines[n+1:])]
    # The appended part is reported on its own, so the join is not hidden in one range.
    radial, w = design.radial, design.wake
    result = dict(
        units='m', references=dict(chord_m=parameters.CHORD, span_m=parameters.SPAN, area_m2=parameters.AREA),
        patches=actual, cells=mesh.cells, inward_boundary_faces=inward, edges_closed=closed, extent=extent,
        chord_m=chord, max_distance_from_design_m=from_design, max_side_difference_m=mirror,
        section=dict(max_vertex_offset_m=offsets, max_sampled_panel_deviation_m=panel_deviation(panels),
                     samples_per_panel=SAMPLES),
        cell_area_m2=spread(areas), mean_cell_size_m=math.sqrt(sum(areas)/len(areas)),
        wall_panel_m=dict(leading_edge=lengths[0], trailing_edge=lengths[-1], **spread(lengths)),
        first_interval_m=dict(leading_edge=heights[0], trailing_edge=heights[n], outlet=heights[-1],
                              wall=spread(heights[:n+1]), wake=spread(heights[n:])),
        # From wall or wake to farfield. The nominal heights hold for 20 m and grow with a slanted line.
        line_length_m={k: spread(math.fsum(s) for s in part) for k, part in (('wall', steps[:n+1]), ('wake', steps[n:]))},
        # From the area centroid of the first cell to the straight wall panel below it.
        first_centre_normal_distance_m=dict(leading_edge=centres[0], trailing_edge=centres[-1], **spread(centres)),
        wake_step_m=dict(first=wake[0], last=wake[-1], over_last_panel=wake[0]/lengths[-1]),
        growth=dict(radial_wall=spread(r for s in steps[:n+1] for r in ratios(s[:radial])),
                    radial_wake=spread(r for s in steps[n:] for r in ratios(s[:radial])),
                    wake_inner=spread(ratios(wake[:w])), wake_farfield=spread(ratios(outer[:w]))))
    result['wake_join_turn_deg'], joins = None, {}
    if design.outer_layers:
        joins['radial'] = [s[radial]/s[radial-1] for s in steps]
        result['growth']['radial_appended'] = spread(r for s in steps for r in ratios(s[radial:]))
    if design.outer_strips:
        # The last old and first new step of every streamwise line, along x and as a real length.
        old, new = ([(b[0]-a[0], b[1]-a[1]) for a, b in zip(lines[n+i], lines[n+i+1])] for i in (w-1, w))
        joins['wake'] = [b[0]/a[0] for a, b in zip(old, new)]
        result['growth']['wake_join_length'] = spread(math.hypot(*b)/math.hypot(*a) for a, b in zip(old, new))
        result['wake_join_turn_deg'] = spread(
            math.degrees(abs(math.atan2(b[1], b[0])-math.atan2(a[1], a[0]))) for a, b in zip(old, new))
        for key, line in (('wake_inner_appended', wake), ('wake_farfield_appended', outer)):
            result['growth'][key] = spread(ratios(line[w:]))
    for name, values in joins.items():
        result['growth'][name+'_join'] = found = spread(values)  # of the wake, along x
        check(JOIN[0] <= found['min'] and found['max'] <= JOIN[1], f'The {name} join is not smooth: {found}')
    return result, reasons


def shared_part(mesh, design):
    """Hashes of the part of a grid that must be M's, by exact coordinates and by region.

    For M itself, every region that another design keeps.
    """
    base = designs.design('M')
    lines = mesh.sides['upper'][0]
    wake = next(i for i, line in enumerate(lines) if mesh.xy(line[0])[0] >= 2)
    regions = {'all of M': 0, 'x >= 2 m': wake}  # first column of the region
    kept = {'M': list(regions), 'H': ['x >= 2 m'], 'R': ['all of M'], 'D': ['all of M']}.get(design.grid, [])
    result = {}
    for region in kept:
        cells = mesh.part(base.surface+base.wake, base.radial, regions[region])
        result[region] = dict(cells=len(cells), sha256=mesh.corner_hash(cells))
    return result
