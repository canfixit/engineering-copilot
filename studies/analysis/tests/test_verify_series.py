# SPDX-License-Identifier: Apache-2.0
"""Withholding rules that depend on the factor or the angle.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import tempfile
import unittest

from fixtures import Study, VerifyCase


class OtherSeriesTests(VerifyCase):
    def test_grid_series_needs_different_meshes(self):
        reasons = self.added(self.study(factor='grid'))
        self.assertEqual(reasons, [])

    def test_open_designs_stay_withheld(self):
        for factor, reason in (('radius', 'outer layers'), ('downstream', 'wake strips'), ('return', 'v1912')):
            with self.subTest(factor=factor), tempfile.TemporaryDirectory() as parent:
                self.assert_reason(reason, study=Study(parent, factor))

    def test_zero_degrees_checks_symmetry(self):
        study = self.study(angle=0)
        self.assertFalse([r for r in study.verify()['reasons'] if 'Lift' in r])

    def test_a_series_that_is_not_in_the_protocol(self):
        study = self.study()
        study.factor = 'scale'
        self.assertTrue(any('not in the pinned protocol' in r for r in self.added(study)))


if __name__ == '__main__':
    unittest.main()
