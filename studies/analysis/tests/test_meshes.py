# SPDX-License-Identifier: Apache-2.0
"""Mesh rechecks on a hand-made C-grid of twelve cells. Synthetic, and far too coarse for any use."""
from pathlib import Path
import tempfile
import unittest

from geometry.naca0012 import half_thickness
from meshing import polymesh
from studies.analysis import meshes, runs
from validation import release
from validation.convergence import Withheld

SPEC = dict(grid='T', surface=2, wake=1, radial=2, cells=12, wall_faces=4, radius_m=20., aft_m=30.,
            first_m=.1, wake_step_m=30.)
HEAD = 'FoamFile\n{\n format ascii;\n}\n'


def stations(sign):
    """Three points per line, wall to farfield, from the leading edge to the outlet."""
    for x, y, out in ((0., 0., (-20., 0.)), (.5, half_thickness(.5), (.5, 20.)), (1., 0., (1., 20.)),
                      (31., 0., (31., 20.))):
        near = (-.1, 0.) if x == 0 else (x, y+.1)
        yield [(a, sign*b+0.) for a, b in ((x, y), near, out)]


def write_mesh(folder, upper=None, surface=2):
    """The C-grid on these upper radial lines, wall to farfield, or on the twelve cells of `stations`."""
    upper, cells = upper or list(stations(1)), []
    for sign in (1, -1):
        lines = [[(x+0., sign*y+0.) for x, y in line] for line in upper]
        for i, (a, b) in enumerate(zip(lines, lines[1:])):
            last = len(a)-2
            for j in range(last+1):
                quad = [a[j], b[j], b[j+1], a[j+1]]
                outer = {0: 'airfoil' if i < surface and j == 0 else None, 1: 'outlet' if i == len(lines)-2 else None,
                         2: 'farfield' if j == last else None}
                cells.append((quad, outer))
    points, sides = {}, {}
    index = [[points.setdefault((x, y, z), len(points)) for z in (0, 1) for x, y in quad] for quad, _ in cells]
    listed = dict(airfoil=[], farfield=[], outlet=[], frontBack=[])
    for c, (ids, (_, outer)) in enumerate(zip(index, cells)):
        listed['frontBack'] += [(ids[:4], c), (ids[4:], c)]
        for k in range(4):
            m = (k+1) % 4
            face = [ids[k], ids[m], ids[m+4], ids[k+4]]
            if outer.get(k):
                listed[outer[k]].append((face, c))
            else:
                sides.setdefault(frozenset(face), []).append((face, c))
    internal = [(both[0][0], both[0][1], both[1][1]) for both in sides.values()]
    faces, owner = [f for f, _, _ in internal], [c for _, c, _ in internal]
    boundary, kinds = '4\n(\n', dict(airfoil='wall', frontBack='empty')
    for name, rows in listed.items():
        boundary += f"{name} {{ type {kinds.get(name, 'patch')}; nFaces {len(rows)}; startFace {len(faces)}; }}\n"
        faces += [f for f, _ in rows]
        owner += [c for _, c in rows]

    def listing(rows):
        return HEAD+f'{len(rows)}\n(\n'+'\n'.join(
            f"({' '.join(map(repr, r))})" if isinstance(r, (list, tuple)) else str(r) for r in rows)+'\n)\n'

    for name, rows in dict(points=list(points), faces=faces, owner=owner, neighbour=[n for *_, n in internal]).items():
        (folder/name).write_text(listing(rows))
    (folder/'boundary').write_text(HEAD+boundary+')\n')


class TopologyTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        write_mesh(self.folder)

    def check(self, **changes):
        meshes.check_topology(meshes.Mesh(self.folder), {**SPEC, **changes})

    def test_published_counts(self):
        # From the baseline checkMesh report: 160,648 internal and 323,192 faces in total.
        self.assertEqual(meshes.faces_expected(dict(grid='M', surface=160, wake=200, radial=112, cells=80640)),
                         (160648, 323192))

    def test_accepts_the_matching_specification(self):
        self.check()

    def test_a_declared_size_is_not_believed(self):
        with self.assertRaisesRegex(Withheld, 'faces, expected'):
            self.check(radial=3, cells=18)
        for change, reason in ((dict(radius_m=40.), 'radius'), (dict(aft_m=60.), 'outlet'),
                               (dict(first_m=.08), 'first height'), (dict(wake_step_m=.0004), 'wake step')):
            with self.subTest(change=change), self.assertRaisesRegex(Withheld, reason):
                self.check(**change)

    def test_wrong_patch_type(self):
        path = self.folder/'boundary'
        path.write_text(path.read_text().replace('type wall', 'type patch'))
        with self.assertRaisesRegex(Withheld, 'airfoil'):
            self.check()

    def geometry(self, change=None):
        mesh = meshes.Mesh(self.folder)
        if change:
            change(mesh)
        meshes.check_geometry(mesh, list(stations(1)), 2)

    def test_geometry_of_the_design_passes(self):
        self.geometry()
        self.geometry(lambda m: m.points.__setitem__(0, tuple(x+5e-10 for x in m.points[0][:2])+m.points[0][2:]))

    def test_every_point_cell_and_face_counts(self):
        def move(m):
            # An inner point that no count, extent or landmark of check_topology looks at.
            i = m.points.index((.5, half_thickness(.5)+.1, 0.))
            m.points[i] = (.5, half_thickness(.5)+.1001, 0.)

        def swap_owner(m):
            m.owner[0], m.owner[-1] = m.owner[-1], m.owner[0]

        def swap_neighbour(m):
            m.neighbour[0], m.neighbour[-1] = m.neighbour[-1], m.neighbour[0]

        def swap_patches(m):
            wall, far = (polymesh.patch_range(m.folder, n)[0] for n in ('airfoil', 'farfield'))
            for rows in (m.faces, m.owner):
                rows[wall], rows[far] = rows[far], rows[wall]
        for change, reason in ((move, '1 points are not where'), (swap_owner, 'cells are not'),
                               (swap_neighbour, 'cells are not'), (swap_patches, 'Patch airfoil'),
                               (lambda m: m.points.__setitem__(0, m.points[1]), 'every design point once')):
            with self.subTest(change=change.__name__), self.assertRaisesRegex(Withheld, reason):
                self.geometry(change)
        for change in (swap_owner, swap_patches):
            mesh = meshes.Mesh(self.folder)
            change(mesh)
            meshes.check_topology(mesh, SPEC)  # the counts alone do not show it

    def test_front_and_back_are_two_different_faces_of_every_cell(self):
        """Flat views of these meshes all look like the design, and so do the counts."""
        start = len(meshes.Mesh(self.folder).faces)-2*SPEC['cells']  # frontBack is the last patch

        def back_for_front(m):
            m.faces[start] = m.faces[start+1]

        def back_for_every_front(m):
            m.faces[start::2] = m.faces[start+1::2]

        def across_the_planes(m):
            front, back = m.faces[start:start+2]
            m.faces[start:start+2] = (*front[:2], *back[2:]), (*back[:2], *front[2:])

        def repeated_corner(m):
            m.faces[start] = (*m.faces[start][:3], m.faces[start][0])

        def flat_side(m):
            a, b, *_ = m.faces[0]
            m.faces[0] = (a, b, b, a)

        def side_in_one_plane(m):
            wall = polymesh.patch_range(m.folder, 'airfoil')[0]
            a, b, *_ = m.faces[wall]
            m.faces[wall] = (a, b, a, b)
        for change in (back_for_front, back_for_every_front, across_the_planes, repeated_corner, flat_side,
                       side_in_one_plane):
            with self.subTest(change=change.__name__):
                mesh = meshes.Mesh(self.folder)
                change(mesh)
                meshes.check_topology(mesh, SPEC)  # the counts alone do not show it
                with self.assertRaisesRegex(Withheld, 'front and back'):
                    self.geometry(change)

    def fields(self, p, u):
        """One case at 0 degrees with a final p and U."""
        final = self.folder/'case/2000'
        final.mkdir(parents=True, exist_ok=True)
        (final/'p').write_text(HEAD+'internalField nonuniform List<scalar> 12('+' '.join(map(str, p))+');\n')
        (final/'U').write_text(HEAD+'internalField nonuniform List<vector> 12('+
                               ' '.join(f'({a} {b} 0)' for a, b in u)+');\n')
        return self.folder/'case'

    def test_mirrored_fields_at_zero_degrees(self):
        # Cells 0 to 5 are above the chord line and 6 to 11 are their mirror images.
        p, u = [1, 2, 3, 4, 5, 6]*2, [(30, 1)]*6+[(30, -1)]*6
        mesh = meshes.Mesh(self.folder)
        runs.check_symmetry(self.fields(p, u), mesh, dict(Cl=0.), SPEC)
        for bad_p, bad_u, lift, reason in ((p[:-1]+[7], u, 0., 'not symmetric'), (p, u[:-1]+[(30, 1)], 0., 'not symmetric'),
                                           (p, u, 2*release.CL, 'Lift')):
            with self.assertRaisesRegex(Withheld, reason):
                runs.check_symmetry(self.fields(bad_p, bad_u), mesh, dict(Cl=lift), SPEC)


if __name__ == '__main__':
    unittest.main()
