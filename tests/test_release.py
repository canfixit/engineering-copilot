# SPDX-License-Identifier: Apache-2.0
"""Release regression tolerances, using the archived baseline as both sides."""
import copy
import json
from pathlib import Path
import unittest

from validation import release
from validation.convergence import Withheld

SUMMARIES = Path(__file__).parents[1]/'results/baseline/summaries'


class RegressionToleranceTests(unittest.TestCase):
    def setUp(self):
        self.reference = json.loads((SUMMARIES/'assessment.json').read_text())
        self.moments = json.loads((SUMMARIES/'moment.json').read_text())
        self.fresh = copy.deepcopy(self.reference)

    def failures(self, index=1):
        items = release.regression(self.reference[index], self.fresh[index], self.moments[index])
        return [i['name'] for i in items if not i['passed']]

    def test_baseline_reproduces_itself(self):
        self.assertEqual((self.failures(0), self.failures(1)), ([], []))

    def test_each_tolerance(self):
        final, sides = self.fresh[1]['final'], self.fresh[1]['sides']
        for target, key, small, large, name in (
                (final, 'Cl', 9e-6, 1.1e-5, 'Cl'), (final, 'Cd', 9e-7, 1.1e-6, 'Cd'),
                (sides['upper'], 'Cp_min', 9e-4, 1.1e-3, 'Minimum Cp'),
                (self.fresh[1]['wall_stats'], 2, .049, .050, 'Mean y+ (relative)'),
                (self.fresh[1]['pressure_integral'], 'Cd', 9e-6, 1.1e-5,
                 'Pressure force Cd, integral vs solver')):
            original = target[key]
            with self.subTest(name=name):
                target[key] = original+small
                self.assertEqual(self.failures(), [])
                target[key] = original-large
                self.assertEqual(self.failures(), [name])
            target[key] = original

    def test_near_zero_lift_uses_an_absolute_tolerance(self):
        self.fresh[0]['final']['Cl'] = -5e-6
        self.assertEqual(self.failures(0), [])

    def test_moment_sign_and_axis(self):
        self.moments[1]['independent']['Cm_z_pressure'] *= -1
        self.assertEqual(self.failures(), ['Pressure moment on -Z, integral vs solver'])
        self.moments[1]['openfoam']['axis'] = [0., 0., 1.]
        self.assertEqual(self.failures(), ['OpenFOAM pitch axis is -Z'])

    def test_convergence_limits_and_non_finite_values(self):
        self.fresh[1]['metrics']['Ux'] = 1e-5
        self.assertEqual(self.failures(), ['Final window Ux'])
        self.fresh[1]['final']['Cd'] = float('nan')
        self.assertIn('Cd', self.failures())


class FieldTests(unittest.TestCase):
    def test_symmetry(self):
        def cell(x, y):
            return frozenset((x+a, y+b) for a in (0., 1.) for b in (0., 1.))
        keys = [cell(0., 0.), cell(0., -1.)]
        self.assertEqual(release.symmetry(keys, [2., 2.], [(3., 1., 0.), (3., -1., 0.)]), (0, 0))
        dp, du = release.symmetry(keys, [2., 47.], [(3., 1., 0.), (3., 2., 0.)])
        self.assertAlmostEqual(dp, 45/450)
        self.assertAlmostEqual(du, 3/30)
        with self.assertRaisesRegex(Withheld, 'not symmetric'):
            release.symmetry([cell(0., 0.)], [1.], [(0., 0., 0.)])

    def test_continuity(self):
        def line(value):
            return f'time step continuity errors : sum local = {value}, global = 0, cumulative = 0\n'
        self.assertEqual(release.continuity(line('1')*1900+line('2e-9')*100), 2e-9)
        self.assertNotEqual(*[release.continuity(line('1e-9')*1999+line('nan'))]*2)
        self.assertRaises(Withheld, release.continuity, line('1e-9')*1999)

    def test_short_history(self):
        from postprocessing import plots
        rows = plots.read_csv(SUMMARIES.parent/'data/history-5.csv')
        self.assertTrue(release.short_history_withheld(rows, '', 5))


if __name__ == '__main__':
    unittest.main()
