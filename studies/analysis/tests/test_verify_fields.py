# SPDX-License-Identifier: Apache-2.0
"""Withholding when a field is incomplete, mislabelled or repeated.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import unittest

from fixtures import VerifyCase, edit


class FieldTests(VerifyCase):
    def test_fields_at_every_write(self):
        self.assert_raw(
            ('2000/k', 'uniform 2000', 'uniform nan', '2000/k has a non-finite'),
            ('2000/p', '\n0\n', '\nnan\n', '2000/p has a non-finite'),
            ('2000/k', 'uniform 2000', 'uniform ', '2000/k is not one scalar per cell'),
            ('1500/U', '(1500 0 0)', '(nan 0 0)', '1500/U has a non-finite'),
            ('1000/U', '(1000 0 0)', '(1000 0)', '1000/U is not one vector per cell'),
            ('500/nut', 'uniform 500', 'uniform (500 0 0)', '500/nut is not one scalar per cell'),
            ('500/omega', 'uniform 500', 'nonuniform List<scalar> 2(1 2)', '500/omega is not one scalar per cell'),
            ('1500/yPlus', '\n320\n', '\n319\n', '1500/yPlus does not cover the wall'))
        self.assert_pairs([('raw', lambda f: f.pop('aoa5/1500/U'), 'Field 1500/U is missing')])

    def test_fields_are_the_named_ones(self):
        self.assert_raw(
            ('1500/p', 'object p', 'object k', '1500/p has another class, name or time'),
            ('1500/p', 'location "1500"', 'location "2000"', '1500/p has another class, name or time'),
            ('1000/U', 'volVectorField', 'volScalarField', '1000/U has another class, name or time'),
            ('1000/omega', '[0 0 -1 ', '[0 0 -2 ', '1000/omega has other dimensions'))
        # A write that equals the one before it shows no iteration, so it may be a copy.
        self.assert_raw(('1500/k', 'uniform 1500', 'uniform 1000', 'k did not change between 1000 and 1500'))


if __name__ == '__main__':
    unittest.main()
