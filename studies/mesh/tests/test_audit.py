# SPDX-License-Identifier: Apache-2.0
"""One real audit of all six designs with blockMesh and checkMesh. No solver is involved."""
import json
from pathlib import Path
import re
import tempfile
import unittest

from simulation import integrity, launch
from studies.mesh import audit

STUDY, IMAGE = '00000000-0000-4000-8000-000000000000', 'sha256:'+'0'*64
PUBLISHED = json.loads(Path('/app/results/baseline/summaries/mesh-quality.json').read_text())['revised']
# (cells, wall, farfield, outlet, frontBack faces, x min, x max, y max, first wall interval)
EXPECTED = dict(M=(80640, 320, 720, 224, 161280, -20, 31, 20, .0015),
                C=(45360, 240, 540, 168, 90720, -20, 31, 20, .0015),
                F=(152460, 440, 990, 308, 304920, -20, 31, 20, .0015),
                H=(80640, 320, 720, 224, 161280, -20, 31, 20, .0012),
                R=(92160, 320, 720, 256, 184320, -40, 31, 40, .0015),
                D=(84672, 320, 756, 224, 169344, -20, 61, 20, .0015))
# Recorded from the first audit, to notice any later change of a design. Not an approval of these meshes.
RECORDED = dict(C='44450c20bb194e495e79150277721d3ef635fb524caebc87db66cdaff1c5ab90',
                D='2416dd714c5955289f2e13695adef54f00d705afa9147c19315ce36ece8ed6cc',
                F='be28954c3a2fa649a262d497fcc4603502e46346d1521781427cd2eae6529bef',
                H='4bc12faa7042e6824a067a80916f22c58643f2c80297fe1e05ff899599ccb5aa',
                M='a8edab814a5aa207e258ac9384ec99532a009fada933a3df117bb98c0d48b688',
                R='aea4cf75c8ee0b912510ff1f4148ba9800487b08935741dc51cefb10207187d3')


class AuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.output = Path(folder.name)
        cls.summary = audit.audit(cls.output, list(EXPECTED), STUDY, 1, IMAGE)
        cls.root = cls.output/'meshes'
        cls.quality = {g: json.loads((cls.root/g/'quality.json').read_text()) for g in EXPECTED}
        cls.record = {g: json.loads((cls.root/g/'payload/geometry.json').read_text()) for g in EXPECTED}

    def test_every_design_passes_with_the_intended_size(self):
        for grid, expected in EXPECTED.items():
            with self.subTest(grid=grid):
                self.assertEqual((self.quality[grid]['passed'], self.quality[grid]['reasons']), (True, []))
                geometry = self.record[grid]['geometry']
                self.assertEqual(geometry['patches'], dict(
                    airfoil=['wall', expected[1]], farfield=['patch', expected[2]],
                    outlet=['patch', expected[3]], frontBack=['empty', expected[4]]))
                self.assertEqual((geometry['cells'], self.quality[grid]['metrics']['cells']), (expected[0],)*2)
                extent = [expected[5], expected[6], -expected[7], expected[7]]
                self.assertEqual(list(geometry['extent'].values()), extent)
                self.assertEqual(geometry['references'], dict(chord_m=1, span_m=1, area_m2=1))
                self.assertTrue(geometry['edges_closed'])
                for end in ('min', 'max'):
                    self.assertAlmostEqual(geometry['first_interval_m']['wall'][end], expected[8], delta=1e-9)

    def test_medium_is_the_accepted_mesh(self):
        metrics = self.quality['M']['metrics']
        self.assertEqual(self.record['M']['baseline_identical'], dict(aoa0=True, aoa5=True))
        names = dict(max_aspect='max_aspect_ratio', min_determinant='min_determinant', max_skew='max_skewness',
                     max_nonorth_deg='max_non_orthogonality_deg', failed_checks='failed_checks')
        self.assertEqual({k: metrics[k] for k in names}, {k: PUBLISHED[v] for k, v in names.items()})

    def test_spacing_and_grading(self):
        geometry = {g: r['geometry'] for g, r in self.record.items()}
        # Cosine spacing puts the last wall point sin^2(pi/2n) before the edge. The surface slopes at 8.1 degrees there.
        for grid, n, step in (('C', 120, .0004*200/150), ('M', 160, .0004), ('F', 220, .0004*200/275)):
            panel = geometry[grid]['wall_panel_m']['trailing_edge']
            self.assertAlmostEqual(panel, {120: 1.73053e-4, 160: 9.73448e-5, 220: 5.14890e-5}[n], delta=1e-9)
            self.assertAlmostEqual(geometry[grid]['wake_step_m']['first'], step, delta=1e-9)
            self.assertAlmostEqual(geometry[grid]['first_interval_m']['outlet'], .0015+.0016*30, delta=1e-9)
        for grid in EXPECTED:
            growth = geometry[grid]['growth']
            self.assertGreaterEqual(min(v['min'] for v in growth.values()), 1)
            self.assertLess(max(v['max'] for v in growth.values()), 1.13)
        # The first centre is nearer along the wall normal than half the interval along the slanted line.
        self.assertLess(geometry['M']['first_centre_normal_distance_m']['min'], .00060)
        # Near 1.2/1.5, but not exactly: the centroid of a tapered cell does not scale with its height.
        self.assertAlmostEqual(geometry['H']['first_centre_normal_distance_m']['leading_edge']
                               / geometry['M']['first_centre_normal_distance_m']['leading_edge'], .8, delta=1e-3)
        self.assertGreater(geometry['C']['section']['max_sampled_panel_deviation_m'],
                           geometry['F']['section']['max_sampled_panel_deviation_m'])
        self.assertEqual(geometry['C']['section']['samples_per_panel'], 15)
        # Wall lines are 20 m long. Wake lines are slanted, so the nominal height stretches with them.
        for grid in 'CMFHRD':
            length = geometry[grid]['line_length_m']
            self.assertAlmostEqual(length['wall']['max'], 40 if grid == 'R' else 20, delta=1e-8)
            self.assertGreater(length['wake']['max'], length['wall']['max']+.1)
        self.assertEqual({g for g, v in geometry.items() if v['wake_join_turn_deg']}, {'D'})
        self.assertIn('wake_join_length', geometry['D']['growth'])

    def test_controls_keep_the_medium_mesh(self):
        shared = {g: r['shared_with_M'] for g, r in self.record.items()}
        whole, wake = shared['M']['all of M'], shared['M']['x >= 2 m']
        self.assertEqual(whole['cells'], 80640)
        self.assertEqual((shared['R'], shared['D']), ({'all of M': whole},)*2)
        self.assertEqual(shared['H'], {'x >= 2 m': wake})
        self.assertTrue(0 < wake['cells'] < 80640)
        self.assertEqual((shared['C'], shared['F']), ({}, {}))
        self.assertEqual({g: sorted(r['changed_from_M']) for g, r in self.record.items() if g in 'HRD'},
                         dict(H=['first_m'], R=['cells', 'radial', 'radius_m'], D=['aft_m', 'cells', 'wake']))

    def test_series_are_open_but_not_reviewed(self):
        self.assertEqual({k: v['status'] for k, v in self.summary['series'].items()},
                         dict.fromkeys(('grid', 'height', 'radius', 'downstream'), 'mesh_passed'))
        for found, expected in zip(self.summary['series']['grid']['size_ratios'], (4/3, 11/8), strict=True):
            self.assertAlmostEqual(found, expected, delta=1e-12)
        self.assertEqual(self.summary['design_review'], 'pending')
        self.assertEqual(self.summary['physical_validation'], 'not_validated')

    def test_nothing_can_be_launched(self):
        for grid in EXPECTED:
            payload = self.root/grid/'payload'
            files = {p.relative_to(payload).as_posix() for p in payload.rglob('*') if p.is_file()}
            rest = {f for f in files if not f.startswith(('constant/polyMesh/', 'logs/'))}
            self.assertEqual(rest, {'system/blockMeshDict', 'geometry.json'})
            self.assertEqual({c[0] for c in self.quality[grid]['commands']},
                             {'dpkg-query', 'foamDictionary', 'blockMesh', 'checkMesh'})
            with self.assertRaises(integrity.IntegrityError):
                integrity.verify(self.root/grid, 0)
        for path in self.output.rglob('*.json'):
            self.assertNotRegex(path.read_text(), r'simpleFoam|"executed"|authoris')

    def test_records_follow_the_contract(self):
        for grid, record in self.quality.items():
            self.assertEqual(set(record), {
                'schema', 'grid', 'mesh', 'image_id', 'commands', 'exits', 'mesh_manifest', 'metrics', 'reasons',
                'passed'})
            self.assertEqual(set(record['mesh']), {
                'grid', 'surface', 'wake', 'radial', 'cells', 'wall_faces', 'radius_m', 'aft_m', 'first_m',
                'wake_step_m', 'arc_shape'})
            self.assertEqual(set(record['metrics']), {
                'cells', 'wall_faces', 'min_volume_m3', 'max_aspect', 'min_determinant', 'max_nonorth_deg', 'max_skew',
                'failed_checks', 'high_aspect_cells', 'low_determinant_cells'})
            self.assertEqual((record['schema'], record['grid'], record['image_id']), ('m12/quality/1', grid, IMAGE))
            self.assertEqual(record['exits'], [0]*7)
            self.assertEqual(len(record['commands']), 7)
            self.assertEqual(record['mesh_manifest'], audit.inventory(self.root/grid/'payload'))

    def test_provenance_covers_every_file_and_costs_stay_apart(self):
        provenance = json.loads((self.root/'provenance.json').read_text())
        self.assertIn('openfoam\t1912.200626-1+b1', provenance['tool_versions'])
        self.assertEqual(provenance['files'], {
            k: v for k, v in audit.inventory(self.root).items() if k != 'provenance.json'})
        self.assertRegex(provenance['created_utc'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
        self.assertEqual((provenance['parent_sha256'], provenance['status']), (None, 'complete'))
        for record in self.record.values():
            self.assertEqual(set(record), {'schema', 'grid', 'changed_from_M', 'geometry', 'checkMesh_flags',
                                           'flagged_cells', 'shared_with_M', 'baseline_identical'})
        costs = json.loads((self.root/'costs.json').read_text())['grids']
        for grid in EXPECTED:
            self.assertEqual(len(costs[grid]['tools']), 7)
            self.assertGreater(costs[grid]['payload_bytes'], costs[grid]['mesh_bytes'])
            self.assertIsNone(re.search('elapsed|cpu_s', (self.root/grid/'quality.json').read_text()))

    def test_meshes_are_the_recorded_ones(self):
        found = {g: launch.tree_sha256({k: v for k, v in r['mesh_manifest'].items()
                                        if k.startswith(('constant/', 'system/'))}) for g, r in self.quality.items()}
        self.assertEqual(found, RECORDED)

    def test_existing_output_is_never_replaced(self):
        before = audit.inventory(self.root)
        with self.assertRaises(FileExistsError):
            audit.audit(self.output, ['M'], STUDY, 1, IMAGE)
        with self.assertRaises(FileExistsError):
            audit.write(self.root/'summary.json', {})
        self.assertEqual(audit.inventory(self.root), before)
        self.assertFalse([p for p in self.root.rglob('*') if p.is_file() and p.stat().st_mode & 0o222])


if __name__ == '__main__':
    unittest.main()
