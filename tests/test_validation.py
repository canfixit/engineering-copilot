"""Convergence and comparison rules, using synthetic logs and published data."""
import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest

from postprocessing import plots
from validation import assess, convergence, pressure
from validation.convergence import Withheld

BASELINE = Path(__file__).parents[1]/'results/baseline'


def step(i, p='1e-6', other='1e-7', cl='0.5', cd='0.01'):
    lines = [f'Time = {i}', '']
    lines += [f'smoothSolver:  Solving for {f}, Initial residual = {other}, Final residual = 1e-9, No Iterations 2'
              for f in ('Ux', 'Uy')]
    lines += [f'GAMG:  Solving for p, Initial residual = {r}, Final residual = 1e-9, No Iterations 3'
              for r in (p, '1e-8')]
    lines += [f'smoothSolver:  Solving for {f}, Initial residual = {other}, Final residual = 1e-9, No Iterations 2'
              for f in ('omega', 'k')]
    lines += [f'    Cd       : {cd}\t(pressure: 0.004\tviscous: 0.006)',
              f'    Cl       : {cl}\t(pressure: 0.5\tviscous: 0)', '']
    return '\n'.join(lines)


FOOTER = '\n    patch airfoil y+ : min = 1.5, max = 60, average = 45\nEnd\n\n'


def history(n=2000, **last):
    """n converged iterations, with `last` applied to the final one."""
    return ''.join(step(i, **(last if i == n else {})) for i in range(1, n+1))+FOOTER


class ConvergenceTests(unittest.TestCase):
    def assess(self, log):
        return convergence.assess(convergence.parse_history(log), log, 0)

    def test_converged_run(self):
        result = self.assess(history())
        self.assertEqual(result['stable_from'], 100)
        self.assertEqual(result['metrics']['p'], 1e-6)

    def test_each_limit(self):
        for change in (dict(p='2e-4'), dict(other='2e-5'), dict(cl='0.502'), dict(cd='0.0102')):
            with self.subTest(change=change), self.assertRaisesRegex(Withheld, 'final window'):
                self.assess(history(**change))

    def test_incomplete_history(self):
        with self.assertRaisesRegex(Withheld, 'Expected 2,000'):
            self.assess(history(1999))
        self.assertEqual(convergence.window(convergence.parse_history(history(99))), (False, {}))

    def test_missing_iteration(self):
        with self.assertRaisesRegex(Withheld, 'Missing iteration 3'):
            convergence.parse_history(step(1)+step(2)+step(4))

    def test_missing_or_non_finite_values(self):
        for bad in ('nan', 'inf', '-1', 'garbage'):
            for field in ('p', 'other', 'cl'):
                if (bad, field) == ('-1', 'cl'):
                    continue  # negative lift is valid
                with self.subTest(bad=bad, field=field), self.assertRaises(Withheld):
                    convergence.parse_history(step(1, **{field: bad}))
        for name in ('Solving for omega', '    Cd '):
            with self.subTest(missing=name), self.assertRaises(Withheld):
                convergence.parse_history(step(1).replace(name, 'removed'))


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def make_run(self, name, log, returncode=0):
        path = self.root/name
        path.mkdir()
        (path/'simpleFoam.log').write_text(log)
        (path/'exit.json').write_text(json.dumps(dict(returncode=returncode)))
        return path

    def assert_withheld(self, five, message):
        zero = self.make_run('zero', history())
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(Withheld, message):
            assess.assess_runs([(0, zero), (5, five)], self.root)
        self.assertFalse((self.root/'summary.json').exists())

    def test_failed_solver(self):
        self.assert_withheld(self.make_run('five', history(), 1), '5 degrees: Incomplete solver exit')

    def test_fatal_error_in_log(self):
        self.assert_withheld(self.make_run('five', history()+'--> FOAM FATAL ERROR'), 'Incomplete solver exit')

    def test_never_ran(self):
        (self.root/'five').mkdir()
        self.assert_withheld(self.root/'five', 'No solver exit record')

    def test_unconverged_run(self):
        self.assert_withheld(self.make_run('five', history(p='1e-3')), '5 degrees failed the final window')

    def test_comparison_needs_two_accepted_runs(self):
        summaries = json.loads((BASELINE/'summaries/assessment.json').read_text())
        self.assertRaises(Withheld, assess.compare, summaries[:1])
        self.assertRaises(Withheld, assess.compare, [summaries[0], dict(angle=5)])


class PublishedBaselineTests(unittest.TestCase):
    """The published numbers must follow from the published histories."""

    @classmethod
    def setUpClass(cls):
        cls.summaries = json.loads((BASELINE/'summaries/assessment.json').read_text())

    def test_headline_values(self):
        for summary, cl, cd, stable in zip(self.summaries, (6.00465653565e-10, 0.527213642142),
                                           (0.00880579891091, 0.0116358902154), (563, 715)):
            self.assertEqual((summary['final']['Cl'], summary['final']['Cd'], summary['stable_from']),
                             (cl, cd, stable))

    def test_histories_reproduce_assessment(self):
        for summary in self.summaries:
            rows = plots.read_csv(BASELINE/f"data/history-{summary['angle']}.csv")
            passed, metrics = convergence.window(rows)
            self.assertTrue(passed)
            self.assertEqual(metrics, summary['metrics'])
            self.assertEqual(convergence.stable_from(rows), summary['stable_from'])
            self.assertEqual(rows[-1], summary['final'])

    def test_wall_data_reproduce_pressure_force(self):
        # The CSV stores face centres and lengths, so recover the face vectors
        # from the geometry used to build the mesh.
        from geometry.naca0012 import upper_wall
        wall = upper_wall()
        for summary in self.summaries:
            rows = plots.read_csv(BASELINE/f"data/wall-{summary['angle']}.csv")
            for side, sign in (('upper', 1), ('lower', -1)):
                part = sorted((r for r in rows if r['side'] == side), key=lambda r: r['xc'])
                for r, (x0, y0), (x1, y1) in zip(part, wall, wall[1:]):
                    self.assertAlmostEqual(r['xc'], (x0+x1)/2, places=9)
                    r.update(dx=x1-x0, dy=sign*(y1-y0))
            result = pressure.assess(rows, summary['angle'], summary['final'])
            for key, value in summary['pressure_integral'].items():
                self.assertAlmostEqual(result['pressure_integral'][key], value, places=8)

    def test_pressure_mismatch_is_withheld(self):
        final = dict(self.summaries[0]['final'], Cd_pressure=0.002)
        rows = [dict(r, dx=0, dy=0) for r in plots.read_csv(BASELINE/'data/wall-0.csv')]
        with self.assertRaisesRegex(Withheld, 'Pressure integral mismatch'):
            pressure.assess(rows, 0, final)

    def test_figures_reproduce_from_data(self):
        histories = {a: plots.read_csv(BASELINE/f'data/history-{a}.csv') for a in (0, 5)}
        walls = {a: plots.read_csv(BASELINE/f'data/wall-{a}.csv') for a in (0, 5)}
        self.assertEqual(plots.convergence(histories), (BASELINE/'figures/convergence.svg').read_text())
        self.assertEqual(plots.surface(walls), (BASELINE/'figures/surface.svg').read_text())

    def test_published_file_hashes(self):
        from simulation.integrity import digest
        files = json.loads((BASELINE/'provenance/provenance.json').read_text())['files']
        present = {p.relative_to(BASELINE).as_posix() for p in BASELINE.rglob('*')
                   if p.is_file() and p.parent.name != 'provenance'}
        self.assertEqual(present, set(files))
        for name, record in files.items():
            self.assertEqual(digest(BASELINE/name), record['sha256'], name)


if __name__ == '__main__':
    unittest.main()
