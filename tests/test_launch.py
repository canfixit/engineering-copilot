# SPDX-License-Identifier: Apache-2.0
"""Execution plans at the last gate, and the assessment of a single run. No solver runs."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import runpy
import shutil
import sys
import tempfile
import unittest
from unittest import mock

from simulation import integrity, launch, run
from validation import assess_run
from tests.test_simulation import LaunchTestCase
from tests.test_validation import history, step, FOOTER

STUB = Path(__file__).parent/'fixtures/stub-worker/simpleFoam.py'


class PlannedRunTests(LaunchTestCase):
    """--plan adds conditions. The typed approval stays."""

    def plan(self, solver, **changes):
        plan = dict(execution_id='e1', configuration=dict(angle_of_attack_deg=5.0),
                    inputs=dict(manifest_sha256=integrity.digest(self.root/'manifest.json')),
                    command=dict(solver=list(solver), container=launch.container_command(5)),
                    code=dict(sha256=launch.code_sha256()))
        return json.dumps(plan | changes).encode()

    def decision(self, plan, **changes):
        return json.dumps(dict(decision='approved', scope='execution', execution_id='e1',
                               plan_sha256=hashlib.sha256(plan).hexdigest()) | changes).encode()

    def launch(self, command, plan, answer='RUN 5', angle=5, decision=None):
        self.assertNotIn(run.SOLVER[0], command)
        with contextlib.redirect_stdout(io.StringIO()) as shown:
            status = run.review_and_run(self.root, self.work, angle, command, answer if callable(answer) else lambda _: answer,
                                        plan, decision or self.decision(plan))
        return status, shown.getvalue()

    def test_matching_plan_is_recorded_with_the_typed_approval(self):
        command = self.stub('echo End\n')
        plan = self.plan(command)
        digest = hashlib.sha256(plan).hexdigest()
        status, shown = self.launch(command, plan)
        self.assertEqual(status, 0)
        self.assertIn(digest, shown)
        approval, record = self.record('approval.json'), self.record('exit.json')
        self.assertEqual((approval['approved'], approval['execution_id'], approval['plan_sha256']),
                         ('RUN 5', 'e1', digest))
        self.assertLessEqual(record['started'], record['finished'])

    def test_plan_does_not_replace_the_phrase(self):
        command = self.stub('echo launched\n')
        for answer in ('', 'yes', 'RUN 0'):
            with self.subTest(answer=answer), self.assertRaises(run.NotApproved):
                self.launch(command, self.plan(command), answer)
            self.assert_not_launched()
            shutil.rmtree(self.work)
            self.work.mkdir()

    def test_any_difference_from_the_plan_stops_before_the_prompt(self):
        command = self.stub('echo launched\n')
        for name, changes in {
                'angle of attack': dict(configuration=dict(angle_of_attack_deg=0)),
                'input manifest': dict(inputs=dict(manifest_sha256='0'*64)),
                'solver command': dict(command=dict(solver=['/bin/other'], container=[])),
                'container command': dict(command=dict(solver=list(command), container=['sh'])),
                'code': dict(code=dict(sha256='0'*64))}.items():
            with self.subTest(name=name), \
                    self.assertRaisesRegex(integrity.IntegrityError, f'The {name} differs'):
                self.launch(command, self.plan(command, **changes), lambda _: self.fail('prompted'))
            self.assertFalse((self.work/'approval.json').exists())
            self.assert_not_launched()
            shutil.rmtree(self.work)
            self.work.mkdir()

    def test_plan_needs_its_own_authorisation(self):
        command = self.stub('echo launched\n')
        plan = self.plan(command)
        for changes in (dict(decision='rejected'), dict(scope='configuration'),
                        dict(execution_id='e2'), dict(plan_sha256='0'*64)):
            with self.subTest(changes=changes), \
                    self.assertRaisesRegex(integrity.IntegrityError, 'not authorised for this plan'):
                self.launch(command, plan, lambda _: self.fail('prompted'),
                            decision=self.decision(plan, **changes))
            self.assert_not_launched()
            shutil.rmtree(self.work)
            self.work.mkdir()
        for option in ('--plan', '--authorisation'):
            with mock.patch.object(sys, 'argv', ['run', '5', option, 'x']), \
                    contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                run.main()

    def test_closed_by_recovery_before_or_during_the_prompt(self):
        command = self.stub('echo launched\n')

        def ask(_):
            (self.work/launch.CLOSED).write_text('closed')
            return 'RUN 5'
        with self.assertRaisesRegex(integrity.IntegrityError, 'Recovery has closed'):
            self.launch(command, self.plan(command), ask)
        self.assertFalse((self.work/'approval.json').exists())
        self.assert_not_launched()

    def test_exit_status_separates_no_approval_from_refusal(self):
        for error, status in ((run.NotApproved('no'), run.NOT_APPROVED), (EOFError(), run.NOT_APPROVED),
                              (integrity.IntegrityError('changed'), 'changed')):
            with mock.patch.object(run, 'review_and_run', side_effect=error), \
                    mock.patch.object(sys, 'argv', ['run', '5']), \
                    contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
                run.main()
            self.assertEqual(raised.exception.code, status)


class SolverIdentityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_replaced_or_unlisted_solver_is_not_genuine(self):
        solver = self.root/'simpleFoam'
        solver.write_bytes(b'original')
        listed = hashlib.md5(b'original', usedforsecurity=False).hexdigest()
        name = str(solver).lstrip('/')
        sums = self.root/'openfoam.md5sums'
        sums.write_text(f'{listed}  {name}\n')
        self.assertTrue(launch.solver_identity(solver, self.root)['matches_package'])
        solver.write_bytes(b'stub')
        self.assertFalse(launch.solver_identity(solver, self.root)['matches_package'])
        sums.write_text(f'{listed}  another/file\n')
        self.assertFalse(launch.solver_identity(solver, self.root)['matches_package'])

    def test_installed_solver_is_the_packaged_one(self):
        self.assertTrue(launch.solver_identity()['matches_package'])

    def test_code_identity_follows_every_source_file(self):
        files = ['src/a.py', 'cases/b', 'backend/app/worker.py', 'compose.yaml', 'scripts/common.sh',
                 'scripts/generate-mesh.sh', 'scripts/run-case.sh', 'scripts/worker.sh']
        for name in files:
            (self.root/name).parent.mkdir(parents=True, exist_ok=True)
            (self.root/name).write_text('1')
        before = launch.code_sha256(self.root)
        (self.root/'src/__pycache__').mkdir()
        (self.root/'src/__pycache__/a.pyc').write_text('x')
        self.assertEqual(launch.code_sha256(self.root), before)
        (self.root/'scripts/test.sh').write_text('starts nothing')
        self.assertEqual(launch.code_sha256(self.root), before)
        for name in files:
            with self.subTest(name=name):
                (self.root/name).write_text('2')
                self.assertNotEqual(launch.code_sha256(self.root), before)
                (self.root/name).unlink()
                with self.assertRaisesRegex(integrity.IntegrityError, 'Cannot identify the code'):
                    launch.code_sha256(self.root)
                (self.root/name).write_text('1')
        self.assertEqual(launch.code_sha256(self.root), before)


class SingleAssessmentTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root, self.out = Path(tmp.name)/'run', Path(tmp.name)/'out'
        self.root.mkdir()
        self.out.mkdir()

    def assess(self, log, returncode=0):
        if log is not None:
            (self.root/'simpleFoam.log').write_text(log)
        (self.root/'exit.json').write_text(json.dumps(dict(returncode=returncode)))
        with contextlib.redirect_stdout(io.StringIO()):
            result = assess_run.assess_run(self.root, 5, self.out)
        self.assertEqual(json.loads((self.out/'assessment.json').read_text()), result)
        return result

    def test_unconverged(self):
        result = self.assess(history(p='1e-3', cl='0.6'))
        self.assertEqual(result['numerical_convergence'], 'not_converged', result)
        self.assertIn('failed the final window', result['reasons'][0])
        self.assertAlmostEqual(result['metrics']['Cl'], .1)
        self.assertIsNone(result['summary'])
        self.assertTrue((self.out/'history-5.csv').is_file())

    def test_not_assessable(self):
        for name, log, status in (
                ('solver failed', history(), 1), ('no log', None, 0),
                ('short', history(150), 0), ('very short', history(20), 0),
                ('no residual', ''.join(step(i) for i in range(1, 2001)).replace('Solving for omega', 'x')+FOOTER, 0),
                ('no forces', ''.join(step(i) for i in range(1, 2001)).replace('    Cl ', 'x')+FOOTER, 0),
                ('no iterations', 'End\n', 0),
                # The iterations pass, but there are no fields to check them against.
                ('no fields', history(cl='0.5001'), 0)):
            with self.subTest(name=name):
                result = self.assess(log, status)
                self.assertEqual(result['numerical_convergence'], 'not_assessable')
                self.assertTrue(result['reasons'])
                self.assertEqual('Unreadable' in result['reasons'][0], name == 'no fields')
                self.assertIsNone(result['summary'])
            shutil.rmtree(self.root)
            self.root.mkdir()

    def test_stub_run_passes_every_check(self):
        """The end-to-end test relies on this stub, so it has to satisfy the real rules."""
        case = self.root/'aoa5'
        mesh = case/'constant/polyMesh'
        mesh.mkdir(parents=True)
        n = 320
        header = 'FoamFile { format ascii; }\n'
        from geometry.naca0012 import upper_wall
        wall = upper_wall()
        points = [(x, s*y, z) for s in (1, -1) for x, y in wall for z in (0, 1)]
        faces = [(o+2*i, o+2*i+1, o+2*i+3, o+2*i+2) for o in (0, 2*len(wall)) for i in range(len(wall)-1)]
        self.assertEqual(len(faces), n)

        def rows(items):
            return header+f'{len(items)}\n(\n'+'\n'.join('('+' '.join(map(str, p))+')' for p in items)+'\n)\n'
        (mesh/'points').write_text(rows(points))
        (mesh/'faces').write_text(rows(faces))
        (mesh/'owner').write_text(header+f'{n}\n(\n'+'\n'.join(map(str, range(n)))+'\n)\n')
        (mesh/'boundary').write_text(header+f'1 ( airfoil {{ nFaces {n}; startFace 0; }} )')
        for mode, expected in (('converged', 'converged'), ('unconverged', 'not_converged'),
                               ('no-residuals', 'not_assessable')):
            with self.subTest(mode=mode), contextlib.chdir(case), \
                    mock.patch.dict('os.environ', STUB_MODE=mode), \
                    contextlib.redirect_stdout(io.StringIO()) as log:
                runpy.run_path(str(STUB), run_name='__main__')
            result = self.assess(log.getvalue())
            self.assertEqual(result['numerical_convergence'], expected, result['reasons'])
            self.assertIn('STUB SOLVER', log.getvalue())


if __name__ == '__main__':
    unittest.main()
