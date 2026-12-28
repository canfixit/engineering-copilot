# SPDX-License-Identifier: Apache-2.0
"""Bad meshes are rejected, keep their evidence and withhold their series.

Real tools run on deliberately wrong dictionaries. The short reports below are synthetic.
"""
from concurrent.futures import ProcessPoolExecutor
import json
import multiprocessing
from pathlib import Path
import tempfile
import unittest

from meshing import cgrid
from simulation.case_files import HEADER
from studies.mesh import audit, designs

STUDY, IMAGE = '00000000-0000-4000-8000-000000000000', 'sha256:'+'0'*64
SYNTHETIC = '''    cells:            80640
    Max aspect ratio = 23.8 OK.
    Min volume = 1.4e-07. Max volume = 0.6.
    Mesh non-orthogonality Max: 44.8 average: 9.2
    Max skewness = 1.04 OK.
    Cell determinant (wellposedness) : minimum: 0.0019 average: 0.19

Mesh OK.
'''


def moved_wall_point():
    """The dictionary of C with one upper wall point 0.1 mm higher. Still a sound mesh."""
    x, y = list(designs.surface(120))[60]
    old, new = (cgrid.vec((x, y+dy, 0))[:-3] for dy in (0, 1e-4))
    text = designs.dictionary(designs.design('C'))
    assert text.count(old+' ') == 2
    return text.replace(old+' ', new+' ')


class RejectedMeshTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.root = Path(folder.name)
        texts = dict(original=('M', HEADER+cgrid.block_mesh_dict(cgrid.ORIGINAL)+'\n'),
                     broken=('M', HEADER+'scale 1;\nvertices ();\n'),
                     moved=('C', moved_wall_point()),
                     # H's own dictionary against a medium mesh with other coordinates.
                     confounded=('H', designs.dictionary(designs.design('H'))))
        with ProcessPoolExecutor(audit.WORKERS, multiprocessing.get_context('spawn')) as pool:
            started = {name: pool.submit(audit.audit_text, designs.design(grid), text, cls.root/name, IMAGE,
                                         {'x >= 2 m': dict(cells=18816, sha256='0'*64)})
                       for name, (grid, text) in texts.items()}
            cls.results = {name: future.result()[0] for name, future in started.items()}

    def rejected(self, name):
        record = json.loads((self.root/name/'quality.json').read_text())
        self.assertFalse(record['passed'])
        self.assertEqual(record['mesh_manifest'], audit.inventory(self.root/name/'payload'))
        return record, '\n'.join(record['reasons'])

    def test_original_grid_still_fails(self):
        record, reasons = self.rejected('original')
        metrics = record['metrics']
        # results/baseline/summaries/mesh-quality.json
        self.assertEqual([metrics[k] for k in ('cells', 'failed_checks', 'high_aspect_cells', 'low_determinant_cells')],
                         [49152, 2, 2536, 10064])
        for text in ('Mesh OK', '49152 cells, expected 80640', '10064 low_determinant_cells', 'solved baseline'):
            self.assertIn(text, reasons)
        self.assertIn('constant/polyMesh/sets/underdeterminedCells', record['mesh_manifest'])
        flagged = json.loads((self.root/'original/payload/geometry.json').read_text())['flagged_cells']
        self.assertEqual(flagged['small_determinant']['flagged'], 10064)

    def test_failed_tool_keeps_its_log_and_invents_no_metric(self):
        record, reasons = self.rejected('broken')
        self.assertEqual(set(record['metrics'].values()), {None})
        self.assertIn('blockMesh exited with', reasons)
        self.assertIn('logs/blockMesh.log', record['mesh_manifest'])
        self.assertNotIn(['checkMesh', '-allTopology', '-allGeometry'], record['commands'])
        self.assertEqual(len(record['commands']), len(record['exits']))

    def test_sound_mesh_of_another_shape_is_rejected(self):
        record, reasons = self.rejected('moved')
        self.assertEqual((record['metrics']['failed_checks'], record['metrics']['cells']), (0, 45360))
        for text in ('from the design', 'sides differ', 'from the section'):
            self.assertIn(text, reasons)

    def test_changed_inner_mesh_is_rejected(self):
        self.assertEqual(self.rejected('confounded')[0]['reasons'], ['The mesh does not keep x >= 2 m'])


class JudgementTests(unittest.TestCase):
    def judge(self, report, wall=320):
        metrics, passed = audit.read_metrics(report)
        return audit.judge(designs.design('M').spec(), metrics | dict(wall_faces=wall), passed)

    def test_complete_report_passes(self):
        self.assertEqual(self.judge(SYNTHETIC), [])

    def test_missing_or_nonfinite_values_are_not_a_pass(self):
        for old, new, name in (('Min volume = 1.4e-07', '', 'min_volume_m3'), ('1.04', 'nan', 'max_skew'),
                               ('0.0019', '1e999', 'min_determinant'), ('44.8', 'inf', 'max_nonorth_deg'),
                               ('Mesh OK.', '', 'failed_checks')):
            with self.subTest(name=name):
                self.assertIn(f'No finite {name}', self.judge(SYNTHETIC.replace(old, new)))

    def test_wrong_size_or_volume(self):
        self.assertIn('45360 cells, expected 80640', self.judge(SYNTHETIC.replace('80640', '45360')))
        self.assertIn('300 wall_faces, expected 320', self.judge(SYNTHETIC, wall=300))
        self.assertIn('A cell has no positive volume', self.judge(SYNTHETIC.replace('1.4e-07', '-1.4e-07')))

    def test_one_bad_member_withholds_its_series(self):
        good, bad = dict(passed=True, metrics=dict(cells=100)), dict(passed=False, metrics=dict(cells=None))
        status = audit.series_status(dict(M=good, C=bad, F=good, H=good))
        self.assertEqual(status['grid'], dict(roles=('C', 'M', 'F'), status='withheld', reasons=['C was rejected'], size_ratios=None))
        self.assertEqual(status['height']['status'], 'mesh_passed')
        self.assertEqual((status['radius']['status'], status['radius']['reasons']), ('withheld', ['R was not audited']))
        failed_reference = audit.series_status(dict.fromkeys('CFHRD', good) | dict(M=bad))
        self.assertEqual({s['status'] for s in failed_reference.values()}, {'withheld'})

    def test_bad_requests_create_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            for grids, study, revision, image, parent in (
                    (['X'], STUDY, 1, IMAGE, None), (['M'], 'not-an-id', 1, IMAGE, None),
                    (['M'], STUDY, 0, IMAGE, None), (['M'], STUDY, 1, 'latest', None),
                    (['M'], STUDY, 2, IMAGE, None), (['M'], STUDY, 1, IMAGE, '0'*64)):
                with self.assertRaises(ValueError):
                    audit.audit(folder, grids, study, revision, image, parent)
            self.assertEqual(list(Path(folder).iterdir()), [])


if __name__ == '__main__':
    unittest.main()
