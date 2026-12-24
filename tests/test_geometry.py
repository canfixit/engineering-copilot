# SPDX-License-Identifier: Apache-2.0
import math
import unittest

from geometry.naca0012 import surface, upper_wall


class GeometryTests(unittest.TestCase):
    def test_matches_rescaled_original_polynomial(self):
        scale = 1.008930411365  # sharp trailing edge chord of the original section
        points = list(surface())
        self.assertEqual(points[160], (0, 0))
        for x, y in points[:161]:
            t = x*scale
            expected = .6*(.2969*math.sqrt(t)-.126*t-.3516*t**2+.2843*t**3-.1015*t**4)/scale
            self.assertAlmostEqual(y, expected, delta=1e-9)

    def test_symmetry(self):
        points = list(surface())
        for (x, y), (a, b) in zip(points, reversed(points)):
            self.assertEqual((x, y), (a, -b))

    def test_trailing_edge_closure(self):
        first, last = list(surface())[0], list(surface())[-1]
        self.assertEqual((first[0], last[0]), (1, 1))
        self.assertAlmostEqual(first[1], 0, places=9)
        self.assertAlmostEqual(last[1], 0, places=9)
        wall = upper_wall()
        self.assertEqual((wall[0], wall[-1], len(wall)), ((0, 0), (1, 0), 161))

    def test_maximum_thickness(self):
        self.assertAlmostEqual(2*max(y for _, y in surface()), 0.11897, places=5)


if __name__ == '__main__':
    unittest.main()
