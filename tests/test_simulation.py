"""Input regeneration, integrity, approval and execution. No CFD solver runs."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest

from meshing.cgrid import ORIGINAL, REVISED, block_mesh_dict
from simulation import case_files, integrity, parameters, prepare, run

MANIFEST = Path(__file__).parents[1]/'results/baseline/provenance/input-manifest.json'
GRID = block_mesh_dict(REVISED)


def rendered(angle):
    return case_files.render(REVISED, parameters.propose(angle), GRID)


class RegressionTests(unittest.TestCase):
    def test_inputs_match_solved_baseline(self):
        published = json.loads(MANIFEST.read_text())
        for angle in parameters.ANGLES:
            expected = {k: v for k, v in published[f'aoa{angle}'].items() if 'polyMesh' not in k}
            actual = {k: hashlib.sha256(v.encode()).hexdigest() for k, v in rendered(angle).items()}
            self.assertEqual(actual, expected)

    def test_original_mesh_definition(self):
        text = case_files.render(ORIGINAL, parameters.propose(0))['system/blockMeshDict']
        self.assertEqual(hashlib.sha256(text.encode()).hexdigest(),
                         json.loads(MANIFEST.read_text())['original_mesh']['system/blockMeshDict'])

    def test_published_runs_share_one_mesh(self):
        published = json.loads(MANIFEST.read_text())
        a, b = (integrity.mesh_hashes(published[k]) for k in ('aoa0', 'aoa5'))
        self.assertTrue(a)
        self.assertEqual(a, b)
        prepare.check_shared_inputs(published['aoa0'], published['aoa5'])


class RunTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        hashes = {}
        for angle in parameters.ANGLES:
            case = self.root/f'aoa{angle}'
            case_files.write(case, rendered(angle))
            mesh = case/'constant/polyMesh/points'
            mesh.parent.mkdir()
            mesh.write_text('placeholder mesh')
            hashes[case.name] = integrity.hashes(case)
        (self.root/'manifest.json').write_text(json.dumps(dict(cells=REVISED.cells, sha256=hashes)))

    def rehash(self, angle):
        """Record tampered inputs in the manifest, so only semantic checks remain."""
        path = self.root/'manifest.json'
        manifest = json.loads(path.read_text())
        manifest['sha256'][f'aoa{angle}'] = integrity.hashes(self.root/f'aoa{angle}')
        path.write_text(json.dumps(manifest))

    def assert_refused(self, angle, message):
        with self.assertRaisesRegex(integrity.IntegrityError, message):
            integrity.verify(self.root, angle)

    def test_valid_cases(self):
        for angle in parameters.ANGLES:
            self.assertEqual(integrity.verify(self.root, angle), integrity.digest(self.root/'manifest.json'))

    def test_changed_and_added_files(self):
        path = self.root/'aoa5/0/U'
        path.write_text(path.read_text()+' ')
        self.assert_refused(5, 'Input hash')
        (self.root/'aoa0/system/extra').write_text('')
        self.assert_refused(0, 'Input hash')

    def test_mesh_mismatch(self):
        (self.root/'aoa5/constant/polyMesh/points').write_text('another mesh')
        self.rehash(5)
        self.assert_refused(5, 'Mesh mismatch')

    def test_unexpected_case_difference(self):
        a, b = (integrity.hashes(self.root/f'aoa{x}') for x in (0, 5))
        prepare.check_shared_inputs(a, b)
        with self.assertRaises(RuntimeError):
            prepare.check_shared_inputs(a, b | {'0/k': 'changed'})

    def test_changed_settings_with_valid_hashes(self):
        for name, old, new, message in (
                ('system/controlDict', 'Aref 1;', 'Aref 2;', 'Aref'),
                ('0/p', 'freestreamPressure; freestreamValue uniform 0;', 'freestreamPressure;', 'freestreamValue')):
            path = self.root/'aoa0'/name
            text = path.read_text()
            self.assertIn(old, text)
            path.write_text(text.replace(old, new))
            self.rehash(0)
            self.assert_refused(0, message)
            path.write_text(text)

    def test_approval_requires_exact_phrase(self):
        fingerprint = integrity.verify(self.root, 5)
        for answer in ('', 'yes', 'RUN 0', 'run 5'):
            with self.assertRaises(run.NotApproved):
                run.approve(self.root, 5, fingerprint, run.SOLVER, ask=lambda _: answer)
        self.assertFalse((self.root/'approval.json').exists())
        run.approve(self.root, 5, fingerprint, run.SOLVER, ask=lambda _: 'RUN 5')
        self.assertEqual(json.loads((self.root/'approval.json').read_text())['manifest_sha256'], fingerprint)

    def test_change_during_approval(self):
        def ask(_):
            (self.root/'aoa5/0/k').write_text('changed while waiting')
            return 'RUN 5'
        with self.assertRaises(integrity.IntegrityError):
            run.approve(self.root, 5, integrity.verify(self.root, 5), run.SOLVER, ask=ask)
        self.assertFalse((self.root/'approval.json').exists())

    def test_failed_process_is_recorded(self):
        command = ('/bin/sh', '-c', 'echo "--> FOAM FATAL IO ERROR"; exit 1')
        with contextlib.redirect_stdout(io.StringIO()):
            status = run.execute(command, self.root/'aoa0', self.root)
        self.assertEqual((status, json.loads((self.root/'exit.json').read_text())['returncode']), (1, 1))
        self.assertIn('FOAM FATAL', (self.root/'simpleFoam.log').read_text())


if __name__ == '__main__':
    unittest.main()
