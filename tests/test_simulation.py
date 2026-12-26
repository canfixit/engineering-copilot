# SPDX-License-Identifier: Apache-2.0
"""Input regeneration, integrity, approval and execution. No CFD solver runs."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from meshing.cgrid import ORIGINAL, REVISED, block_mesh_dict
from simulation import case_files, integrity, parameters, prepare, run
from validation.convergence import Withheld, read_run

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


class RunTestCase(unittest.TestCase):
    """Two valid prepared cases with a placeholder mesh."""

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


class RunTests(RunTestCase):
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


class LaunchTestCase(RunTestCase):
    """The path from staging to exit record, with a stub in place of the solver."""

    def setUp(self):
        super().setUp()
        (self.root/'versions.log').write_text('stub versions\n')
        (self.root/'aoa0/checkMesh.log').write_text('Mesh OK.\n')
        self.work = self.root.parent/(self.root.name+'-run')
        self.work.mkdir()
        self.addCleanup(shutil.rmtree, self.work)

    def stub(self, body):
        path = self.work.parent/(self.work.name+'-stub.sh')
        path.write_text('#!/bin/sh\n'+body)
        self.addCleanup(path.unlink, missing_ok=True)
        return ('/bin/sh', str(path))

    def launch(self, command, answer='RUN 5', angle=5):
        self.assertNotIn(run.SOLVER[0], command)
        ask = answer if callable(answer) else lambda _: answer
        with contextlib.redirect_stdout(io.StringIO()):
            return run.review_and_run(self.root, self.work, angle, command, ask)

    def record(self, name):
        return json.loads((self.work/name).read_text())

    def assert_not_launched(self):
        for name in ('simpleFoam.log', 'exit.json'):
            self.assertFalse((self.work/name).exists(), name)


class ExecutionTests(LaunchTestCase):
    def test_approved_run(self):
        command = self.stub('pwd\ntest -f system/controlDict && echo End\n')
        self.assertEqual(self.launch(command), 0)
        self.assertEqual((self.work/'simpleFoam.log').read_text().splitlines(),
                         [str(self.work/'aoa5'), 'End'])
        self.assertEqual(self.record('exit.json')['returncode'], 0)
        approval = self.record('approval.json')
        self.assertEqual((approval['approved'], approval['command']), ('RUN 5', list(command)))
        self.assertEqual(approval['manifest_sha256'], integrity.digest(self.root/'manifest.json'))

    def test_refusal_launches_nothing(self):
        for answer in ('', 'RUN 0'):
            with self.subTest(answer=answer), self.assertRaises(run.NotApproved):
                self.launch(self.stub('echo launched\n'), answer)
            self.assert_not_launched()
            shutil.rmtree(self.work)
            self.work.mkdir()

    def test_input_changed_while_waiting(self):
        def ask(_):
            (self.work/'aoa5/system/fvSolution').write_text('changed after review')
            return 'RUN 5'
        with self.assertRaises(integrity.IntegrityError):
            self.launch(self.stub('echo launched\n'), ask)
        self.assertFalse((self.work/'approval.json').exists())
        self.assert_not_launched()

    def test_input_and_manifest_changed_while_waiting(self):
        """A consistent rewrite passes verification, but is not what was reviewed."""
        def ask(_):
            path = self.work/'aoa5/system/fvSolution'
            path.write_text(path.read_text().replace('p 0.3;', 'p 0.9;'))
            manifest = self.record('manifest.json')
            manifest['sha256']['aoa5'] = integrity.hashes(self.work/'aoa5')
            (self.work/'manifest.json').write_text(json.dumps(manifest))
            integrity.verify(self.work, 5)
            return 'RUN 5'
        with self.assertRaisesRegex(integrity.IntegrityError, 'Manifest changed'):
            self.launch(self.stub('echo launched\n'), ask)
        self.assert_not_launched()

    def test_approval_is_invalid_after_later_changes(self):
        command = self.stub('echo launched\n')
        fingerprint = run.stage(self.root, self.work, 5)
        run.approve(self.work, 5, fingerprint, command, ask=lambda _: 'RUN 5')
        run.check_approval(self.work, 5, command)
        with self.assertRaises(run.NotApproved):
            run.execute(('/bin/echo', 'another command'), self.work, 5)
        with self.assertRaises((run.NotApproved, integrity.IntegrityError)):
            run.execute(command, self.work, 0)
        (self.work/'aoa5/0/U').write_text('changed after approval')
        with self.assertRaises(integrity.IntegrityError):
            run.execute(command, self.work, 5)
        self.assert_not_launched()

    def test_execution_needs_approval_record(self):
        run.stage(self.root, self.work, 5)
        with self.assertRaisesRegex(run.NotApproved, 'No approval recorded'):
            run.execute(self.stub('echo launched\n'), self.work, 5)
        self.assert_not_launched()

    def test_solver_failures_are_recorded_and_withheld(self):
        for body, status in (('echo "--> FOAM FATAL IO ERROR"\nexit 1\n', 1),
                             ('echo "Time = 1"\nkill -9 $$\n', -9)):
            with self.subTest(status=status):
                self.assertEqual(self.launch(self.stub(body)), status)
                self.assertEqual(self.record('exit.json')['returncode'], status)
                self.assertTrue((self.work/'simpleFoam.log').read_text())
                with self.assertRaisesRegex(Withheld, 'Incomplete solver exit'):
                    read_run(self.work)
            shutil.rmtree(self.work)
            self.work.mkdir()

    def test_solver_that_cannot_start(self):
        self.assertEqual(self.launch(('/nonexistent/solver',)), 127)
        self.assertIn('could not run', self.record('exit.json')['error'])
        self.assertRaises(Withheld, read_run, self.work)

    def test_interruption_is_recorded(self):
        with mock.patch.object(run, 'print', create=True, side_effect=[None]*3+[KeyboardInterrupt]):
            with self.assertRaises(KeyboardInterrupt):
                self.launch(self.stub('echo line\nexec sleep 30\n'))
        record = self.record('exit.json')
        self.assertEqual((record['returncode'], record['error']), (None, 'Interrupted: KeyboardInterrupt'))
        self.assertRaises(Withheld, read_run, self.work)

    def test_output_that_cannot_be_written_is_not_a_success(self):
        def full(text='', *more, **options):
            if text == 'line\n':
                raise OSError('No space left on device')
        with mock.patch('builtins.print', full), self.assertRaises(OSError):
            self.launch(self.stub('echo line\nexec sleep 30\n'))
        record = self.record('exit.json')
        self.assertEqual((record['returncode'], record['error']), (None, 'Interrupted: OSError'))
        self.assertRaises(Withheld, read_run, self.work)


if __name__ == '__main__':
    unittest.main()
