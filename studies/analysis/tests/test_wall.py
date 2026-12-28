# SPDX-License-Identifier: Apache-2.0
"""Wall diagnostics, checked on archived tables and on small hand-worked surfaces."""
import csv
import json
import math
from pathlib import Path
import unittest

from studies.analysis import wall
from validation.convergence import Withheld

BASELINE = Path(__file__).parents[3]/'results/baseline'


def panel(side, x0, x1, cp, yplus, face=0, dy=0.):
    """A synthetic wall face."""
    return dict(angle=0, side=side, face=face, xc=(x0+x1)/2, y=0., Cp=cp, yPlus=yplus,
                ds=math.hypot(x1-x0, dy), dx=x1-x0, dy=dy)


class ArchiveTests(unittest.TestCase):
    """The published tables must give the published numbers."""

    @classmethod
    def setUpClass(cls):
        cls.rows = wall.read_archive(BASELINE/'data/wall-5.csv', 5)

    def test_low_y_plus_share_matches_the_assessment(self):
        for side, faces, share in (('upper', 23, 6.353309940841398), ('lower', 25, 7.261834362281742)):
            result = wall.statistics(self.rows, side)
            self.assertEqual(result['faces'], 160)
            self.assertEqual(result['counts']['below_30'], faces)
            self.assertAlmostEqual(result['arc_pct']['below_30'], share, places=9)
            self.assertAlmostEqual(sum(result['arc_pct'].values()), 100, places=9)

    def test_suction_peak_sits_on_a_low_y_plus_face(self):
        peak = wall.peak(self.rows)
        self.assertEqual(peak['face'], 160657)
        self.assertAlmostEqual(peak['Cp'], -1.75588, places=5)
        self.assertAlmostEqual(peak['xc'], .008697, places=6)
        self.assertAlmostEqual(peak['yPlus'], 3.365, places=3)
        self.assertTrue(peak['bracketed'])
        self.assertEqual(peak['wall_adequacy'], 'withheld')

    def test_whole_surface_band_gives_the_published_pressure_force(self):
        published = json.loads((BASELINE/'summaries/assessment.json').read_text())[1]['pressure_integral']
        loads = wall.band_loads(self.rows, 5, end=1.)
        self.assertAlmostEqual(loads['Cl'], published['Cl'], places=12)
        self.assertAlmostEqual(loads['Cd'], published['Cd'], places=12)


class StatisticsTests(unittest.TestCase):
    def test_arc_weighting(self):
        rows = [panel('upper', 0, .1, 1, 10), panel('upper', .1, .3, 0, 20),
                panel('upper', .3, .9, 0, 100), panel('upper', .9, 1, 0, 400)]
        result = wall.statistics(rows, 'upper')
        self.assertEqual((result['min'], result['median'], result['max']), (10, 60, 400))
        self.assertEqual(result['arc_quantiles'], {'5': 10, '50': 100, '95': 400})
        self.assertEqual(result['counts'], dict(below_30=2, within_30_300=1, above_300=1))
        for key, value in dict(below_30=30, within_30_300=60, above_300=10).items():
            self.assertAlmostEqual(result['arc_pct'][key], value)

    def test_low_intervals_are_contiguous(self):
        rows = [panel('upper', 0, .1, 1, 10), panel('upper', .1, .3, 0, 20),
                panel('upper', .3, .9, 0, 30), panel('upper', .9, 1, 0, 29)]
        self.assertEqual([[round(x, 12) for x in i] for i in wall.statistics(rows, 'upper')['low_intervals_xc']],
                         [[0, .3], [.9, 1]])


class PeakTests(unittest.TestCase):
    def test_minimum_at_the_edge_is_not_bracketed(self):
        rows = [panel('upper', 0, .5, -2, 50), panel('upper', .5, 1, -1, 50)]
        self.assertFalse(wall.peak(rows)['bracketed'])

    def test_tied_minimum_is_not_bracketed(self):
        rows = [panel('upper', i/4, (i+1)/4, cp, 50) for i, cp in enumerate((0, -1, -1, 0))]
        self.assertFalse(wall.peak(rows)['bracketed'])

    def test_bracket_spans_both_neighbours(self):
        rows = [panel('upper', 0, .2, 0, 50), panel('upper', .2, .4, -1, 50), panel('upper', .4, 1, 0, 50)]
        self.assertEqual([round(x, 12) for x in wall.peak(rows)['bracket_xc']], [.1, .7])


class BandTests(unittest.TestCase):
    def test_a_crossing_panel_is_clipped_by_length(self):
        # Unit suction on a flat upper surface: normal force equals the covered length.
        rows = [panel('upper', 0, .04, -1, 10), panel('upper', .04, .08, -1, 40), panel('upper', .08, 1, -1, 40)]
        self.assertAlmostEqual(wall.band_loads(rows, 0, end=.06)['Cl'], .06)
        self.assertAlmostEqual(wall.low_yplus_loads(rows, 0)['Cl'], .04)


class ProfileTests(unittest.TestCase):
    def test_common_support_without_extrapolation(self):
        reference = [panel('upper', i/4, (i+1)/4, 0, 50) for i in range(4)]
        other = [panel('upper', 0, .5, 1, 50), panel('upper', .5, 1, 3, 50)]
        result = wall.compare_profiles(reference, other, 'upper')
        # Centres .375 and .625 lie between .25 and .75, where Cp is 1 + 4(x - .25).
        self.assertEqual(result['support_xc'], [.375, .625])
        self.assertEqual(result['points'], 2)
        self.assertAlmostEqual(result['rms_difference'], math.sqrt((1.5**2+2.5**2)/2))
        self.assertAlmostEqual(result['max_difference'], 2.5)


class CompletenessTests(unittest.TestCase):
    def rows(self):
        return wall.read_archive(BASELINE/'data/wall-5.csv', 5)

    def assert_rejected(self, rows, reason):
        with self.assertRaisesRegex(Withheld, reason):
            wall.check_rows(rows, 5, 160)

    def test_accepts_the_archive(self):
        wall.check_rows(self.rows(), 5, 160)

    def test_missing_duplicate_and_damaged_rows(self):
        self.assert_rejected(self.rows()[:-1], 'expected 320')
        rows = self.rows()
        rows[1]['face'] = rows[0]['face']
        self.assert_rejected(rows, 'repeated face')
        for key in ('Cp', 'yPlus', 'ds'):
            rows = self.rows()
            rows[7][key] = math.nan
            self.assert_rejected(rows, 'non-finite')
        rows = self.rows()
        rows[3]['yPlus'] = -1.
        self.assert_rejected(rows, 'negative')
        self.assert_rejected(self.rows()[::-1], 'order')
        rows = self.rows()
        rows[0]['angle'] = 0
        self.assert_rejected(rows, 'angle')

    def test_geometry_must_match_the_section(self):
        rows = self.rows()
        rows[5]['y'] += 1e-6
        self.assert_rejected(rows, 'section')
        rows = self.rows()
        rows[5]['dx'] *= -1
        self.assert_rejected(rows, 'section')

    def test_a_truncated_table_is_refused(self):
        with open(BASELINE/'data/wall-5.csv') as source:
            self.assertEqual(len(list(csv.DictReader(source))), 320)
        with self.assertRaises(Withheld):
            wall.check_rows(self.rows(), 5, 220)


if __name__ == '__main__':
    unittest.main()
