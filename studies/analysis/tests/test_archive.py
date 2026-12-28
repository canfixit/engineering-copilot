# SPDX-License-Identifier: Apache-2.0
"""The archive report restates published evidence and claims nothing for the studies."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest

from studies.analysis import archive
from validation.convergence import Withheld

APP = Path(__file__).parents[3]
BASELINE = APP/'results/baseline'


class ArchiveReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = archive.build(BASELINE)

    def test_statuses_stay_separate(self):
        self.assertEqual({k: v['status'] for k, v in self.report['statuses'].items()}, dict(
            numerical_convergence='converged', reproduction='recorded_elsewhere',
            modelling_sensitivity='pending', physical_validation='not_validated'))

    def test_every_study_case_is_pending(self):
        self.assertEqual(len(self.report['studies']), 18)
        self.assertEqual({c['status'] for c in self.report['studies']}, {'pending'})

    def test_published_numbers(self):
        zero, five = self.report['angles']
        published = json.loads((BASELINE/'summaries/assessment.json').read_text())
        for angle, reference in zip((zero, five), published):
            self.assertEqual(angle['convergence']['stable_from'], reference['stable_from'])
            self.assertEqual(angle['convergence']['metrics'], reference['metrics'])
            self.assertEqual(angle['forces']['Cd']['total'], reference['final']['Cd'])
        # Viscous drag as printed in the solver log excerpt.
        self.assertAlmostEqual(five['forces']['Cd']['viscous'], .0067543985378, places=12)
        self.assertEqual(five['peak']['face'], 160657)
        self.assertLess(zero['mirror_difference_Cp'], 1e-8)

    def test_peak_bracket_is_wider_than_the_proposed_location_limit(self):
        self.assertGreater(self.report['angles'][1]['peak']['bracket_width_xc'], .002)

    def test_no_uncertainty_is_estimated(self):
        self.assertEqual(self.report['uncertainty']['status'], 'withheld')
        self.assertNotIn('gci', json.dumps(self.report['angles']).lower())

    def test_sources_are_named_with_their_digests(self):
        recorded = json.loads((BASELINE/'provenance/provenance.json').read_text())['files']
        for name, digest in self.report['sources'].items():
            self.assertEqual(digest, recorded[name]['sha256'])
        self.assertIn('data/wall-5.csv', self.report['sources'])

    def test_a_changed_source_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp)/'baseline'
            shutil.copytree(BASELINE, copy, ignore=shutil.ignore_patterns('figures'))
            path = copy/'data/wall-5.csv'
            path.write_text(path.read_text().replace('-1.75', '-1.85', 1))
            with self.assertRaisesRegex(Withheld, 'wall-5.csv'):
                archive.build(copy)

    def test_the_committed_report_is_current(self):
        self.assertEqual((APP/'studies/analysis/archive-report.md').read_text(), archive.markdown(self.report))


if __name__ == '__main__':
    unittest.main()
