# SPDX-License-Identifier: Apache-2.0
"""Series arithmetic and refusal rules, on labelled synthetic numbers. None of this is evidence."""
import math
import unittest

from studies.analysis import uncertainty as u
from validation.convergence import Withheld

LIMITS = dict(Cl=.005, Cd=.0002, Cp_min=.05, xc_Cp_min=.002)


def observe(noise=0., **values):
    return dict(origin='synthetic', values=values, indicators={k: noise for k in values},
                peak=dict(bracketed=True, bracket_xc=[.008, .009]), active=True)


def level(surface, wake, radial, first=.0015):
    return dict(surface=surface, wake=wake, radial=radial, first_m=first)


# Every direction and the first height refined by exactly two at each step.
SIMILAR = [level(20*n, 25*n, 14*n, .008/n) for n in (1, 2, 4, 8)]


class StationarityTests(unittest.TestCase):
    def test_range_and_drift(self):
        rows = [dict(Cl=1., Cd=.1)]*100+[dict(Cl=1.5, Cd=.1)]*99+[dict(Cl=1.7, Cd=.1)]
        result = u.stationarity(rows)
        self.assertAlmostEqual(result['Cl']['window_range'], .2)
        self.assertAlmostEqual(result['Cl']['drift'], .502)
        self.assertEqual(result['Cd'], dict(window_range=0., drift=0.))

    def test_short_history(self):
        with self.assertRaisesRegex(Withheld, '200'):
            u.stationarity([dict(Cl=1., Cd=.1)]*199)


class ClassificationTests(unittest.TestCase):
    def grid(self, *cl, **kw):
        return u.classify('grid', 5, [observe(Cl=x, **kw) for x in cl], LIMITS)['quantities']['Cl']

    def control(self, *cl, **kw):
        return u.classify('height', 5, [observe(Cl=x, **kw) for x in cl], LIMITS)['quantities']['Cl']

    def test_differences_are_successive_and_signed(self):
        result = self.grid(.52, .53, .528)
        self.assertEqual(result['values'], [.52, .53, .528])
        self.assertAlmostEqual(result['differences'][0], .01)
        self.assertAlmostEqual(result['differences'][1], -.002)

    def test_grid_statuses(self):
        self.assertEqual(self.grid(.52, .53, .533)['status'], 'within_screen')
        self.assertEqual(self.grid(.50, .52, .53)['status'], 'sensitive')
        # Inside the limit, but the change grows with refinement.
        self.assertEqual(self.grid(.529, .530, .533)['status'], 'inconclusive')

    def test_control_statuses(self):
        self.assertEqual(self.control(.53, .534)['status'], 'within_screen')
        self.assertEqual(self.control(.53, .54)['status'], 'sensitive')

    def test_iteration_noise_decides_nothing(self):
        # A tenth of the .005 limit is allowed.
        self.assertEqual(self.control(.53, .534, noise=.0004)['status'], 'within_screen')
        self.assertEqual(self.control(.53, .534, noise=.0006)['status'], 'inconclusive')
        self.assertEqual(self.control(.53, .54, noise=None)['status'], 'inconclusive')

    def test_inactive_control(self):
        members = [observe(Cl=.53), dict(observe(Cl=.53), active=False)]
        result = u.classify('return', 5, members, LIMITS)
        self.assertEqual(result['quantities']['Cl']['status'], 'inconclusive')

    def test_unresolved_peak_location(self):
        wide = dict(bracketed=True, bracket_xc=[.007, .0101])
        members = [dict(observe(xc_Cp_min=.0087), peak=wide)]*2
        result = u.classify('height', 5, members, LIMITS)['quantities']['xc_Cp_min']
        self.assertEqual(result['status'], 'inconclusive')
        self.assertIn('bracket', ' '.join(result['diagnostics']))
        tied = [dict(observe(xc_Cp_min=.0087), peak=dict(bracketed=False, bracket_xc=[]))]*2
        self.assertEqual(u.classify('height', 5, tied, LIMITS)['quantities']['xc_Cp_min']['status'],
                         'inconclusive')

    def test_lift_must_vanish_at_zero_angle(self):
        members = [observe(Cl=0.), observe(Cl=2e-5)]
        self.assertEqual(u.classify('height', 0, members, LIMITS)['quantities']['Cl']['status'], 'inconclusive')

    def test_most_conservative_status_wins(self):
        members = [observe(Cl=.53, Cd=.0116), observe(Cl=.531, Cd=.0119)]
        self.assertEqual(u.classify('height', 5, members, LIMITS)['status'], 'sensitive')
        members = [observe(Cl=.53, Cd=.0116), observe(Cl=.531, Cd=.0117, noise=None)]
        self.assertEqual(u.classify('height', 5, members, LIMITS)['status'], 'inconclusive')

    def test_mathematics_is_never_presented_as_evidence(self):
        result = u.classify('height', 5, [observe(Cl=.53)]*2, LIMITS)
        self.assertEqual(result['origins'], ['synthetic', 'synthetic'])
        self.assertIs(result['evidence'], False)
        self.assertEqual(result['physical_validation'], 'not_validated')

    def test_refuses_incomplete_series(self):
        for factor, members in (('grid', [observe(Cl=1.)]*2), ('height', [observe(Cl=1.)]*3), ('mesh', [])):
            with self.subTest(factor=factor), self.assertRaises(Withheld):
                u.classify(factor, 5, members, LIMITS)
        for bad in (observe(Cd=.01), observe(Cl=math.nan)):
            with self.assertRaises(Withheld):
                u.classify('height', 5, [observe(Cl=1.), bad], LIMITS)
        with self.assertRaisesRegex(Withheld, 'limit'):
            u.classify('height', 5, [observe(Cl=1.)]*2, {})


class OrderTests(unittest.TestCase):
    def test_manufactured_orders_with_unequal_ratios(self):
        # f = 1 + h at h = 4, 3, 2, and f = 1 + h^2 at h = 3, 2, 1.
        self.assertAlmostEqual(u.observed_order((4, 3, 2), (5, 4, 3)), 1, places=9)
        self.assertAlmostEqual(u.observed_order((3, 2, 1), (10, 5, 2)), 2, places=9)

    def test_no_order(self):
        for values, reason in (((1, 2, 1.5), 'oscillat'), ((1, 1, 1), 'flat'), ((1, 2, 2), 'flat'),
                               ((1, 2, 4), 'order')):
            with self.subTest(values=values), self.assertRaisesRegex(Withheld, reason):
                u.observed_order((4, 2, 1), values)


class IndexTests(unittest.TestCase):
    # f = 1 + .1 h^2 at h = 8, 4, 2, 1.
    VALUES = (7.4, 2.6, 1.4, 1.1)
    REVIEWED = dict(noise=0., plausible=(1., 2.5), claims={k: 'synthetic review' for k in u.CLAIMS})

    def test_manufactured_second_order_family(self):
        result = u.grid_convergence_index(SIMILAR, self.VALUES, **self.REVIEWED)
        self.assertAlmostEqual(result['order'], 2, places=9)
        self.assertAlmostEqual(result['extrapolated'], 1., places=9)
        self.assertAlmostEqual(result['fine_gci_absolute'], .125, places=9)

    def refuse(self, reason, levels=SIMILAR, values=VALUES, **changes):
        with self.assertRaisesRegex(Withheld, reason):
            u.grid_convergence_index(levels, values, **{**self.REVIEWED, **changes})

    def test_the_fixed_height_matrix_never_qualifies(self):
        matrix = [level(120, 150, 84), level(160, 200, 112), level(220, 275, 154)]
        self.refuse('fourth level', matrix, self.VALUES[1:])
        self.refuse('first height', matrix+[level(300, 375, 210)], self.VALUES)

    def test_each_missing_justification(self):
        for claim in u.CLAIMS:
            claims = {k: v for k, v in self.REVIEWED['claims'].items() if k != claim}
            self.refuse(claim, claims=claims)
            self.refuse(claim, claims={**claims, claim: ' '})

    def test_unequal_directional_refinement(self):
        self.refuse('direction', SIMILAR[:3]+[level(160, 200, 100, .001)])

    def test_unstable_or_implausible_order(self):
        self.refuse('order', values=(7.4, 2.6, 1.4, 1.2))
        self.refuse('plausible', plausible=(.5, 1.5))

    def test_noise_and_oscillation(self):
        self.refuse('noise', noise=.031)
        self.refuse('noise', noise=None)
        self.refuse('oscillat', values=(7.4, 2.6, 1.4, 1.5))


if __name__ == '__main__':
    unittest.main()
