# SPDX-License-Identifier: Apache-2.0
"""What the stage, its summary and the audit of one grid say must agree. The mesh itself is whole."""
import unittest

from fixtures import setter
from whole import WholeMeshCase


class GridVerdictTests(WholeMeshCase):
    def assert_contradiction(self, pattern, **records_changed):
        reasons, found = self.grid('height', 'H', **records_changed)
        self.assertEqual(found['status'], 'rejected')
        for reason in (reasons[0] if reasons else '', found['reasons'][0]):
            self.assertRegex(reason, pattern)

    def test_the_summary_repeats_the_verdict_of_each_grid(self):
        self.assertEqual(self.grid('height', 'H'), ([], dict(status='consistent', reasons=[])))
        for change in (dict(passed=False), dict(passed=False, reasons=['x']), dict(reasons=['x'])):
            with self.subTest(change=change):
                self.assert_contradiction('grid H and summary.json give different verdicts',
                                          mesh_summary=lambda r: r['grids']['H'].update(change))

    def test_each_grid_was_made_with_the_image_of_the_stage(self):
        self.assert_contradiction('grid H used another image than the mesh stage', quality=setter(
            image_id='sha256:'+'2'*64))


if __name__ == '__main__':
    unittest.main()
