# SPDX-License-Identifier: Apache-2.0
"""Measured quantities on shapes with a known answer."""
import unittest

from studies.mesh import measure


class CentroidTests(unittest.TestCase):
    def test_tapered_quadrilateral(self):
        # Sides 2 and 1 at distance 1: h(a+2b)/3(a+b) = 4/9 from the long side, where the vertex mean says 1/2.
        x, y = measure.centroid((0, 0), (2, 0), (1, 1), (0, 1))
        self.assertAlmostEqual(x, 7/9, places=15)
        self.assertAlmostEqual(y, 4/9, places=15)

    def test_position_and_size_do_not_matter(self):
        x, y = measure.centroid((30, 5), (30.002, 5), (30.001, 5.001), (30, 5.001))
        self.assertAlmostEqual(x, 30+.007/9, places=12)
        self.assertAlmostEqual(y, 5+.004/9, places=12)

    def test_parallelogram(self):
        self.assertEqual(measure.centroid((0, 0), (2, 0), (3, 2), (1, 2)), (1.5, 1.))


if __name__ == '__main__':
    unittest.main()
