# SPDX-License-Identifier: Apache-2.0
"""A cell without a front face, on whole meshes with fresh digests."""
import unittest

from whole import WholeMeshCase, back_for_front


class FrontTests(WholeMeshCase):
    def assert_front_needed(self, factor, name, status):
        reasons, found = self.grid(factor, name)
        self.assertEqual((reasons, found['status']), ([], status), found)
        _, found = self.grid(factor, name, back_for_front)
        self.assertEqual(found['status'], 'rejected')
        self.assertIn('front and back', found['reasons'][0])

    def test_a_closed_design(self):
        self.assert_front_needed('grid', 'C', 'consistent')

    def test_an_open_design(self):
        self.assert_front_needed('radius', 'R', 'open')


if __name__ == '__main__':
    unittest.main()
