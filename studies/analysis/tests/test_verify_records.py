# SPDX-License-Identifier: Apache-2.0
"""Withholding when a function object file disagrees with the plan or the log.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import unittest

from fixtures import VerifyCase, edit


class FunctionObjectTests(VerifyCase):
    def test_coefficient_file(self):
        name = 'postProcessing/coefficients/0/coefficient.dat'
        self.assert_raw(
            (name, 'pitchAxis : (0 0 -1)', 'pitchAxis : (0 0 1)', 'pitchAxis'),
            (name, 'liftDir : (-', 'liftDir : (', 'liftDir'),
            (name, 'dragDir : (0.996194698091746 0.0871557427476582 0)', 'dragDir : (0.996194698091746)', 'dragDir'),
            (name, 'CofR : (0.25', 'CofR : (0.3', 'CofR'), (name, 'Aref : 1', 'Aref : 2', 'Aref'),
            (name, '\n1000\t', '\n1001\t', 'one finite row per iteration'),
            (name, '\n2000\t', '\n2000\t9', 'coefficient.dat differs from the log in Cd'),
            (name, '\tCmPitch\n', '\tCmYaw\n', 'one finite row per iteration'))

        def header_only(files):
            files[f'aoa5/{name}'] = files[f'aoa5/{name}'].split('\n1\t')[0]+'\n'
        self.assert_pairs([('raw', header_only, 'one finite row per iteration')])

    def test_wall_resolution_file(self):
        name = 'postProcessing/wallResolution/0/yPlus.dat'
        self.assert_raw((name, '\n1500\t', '\n1400\t', 'yPlus.dat does not have one finite row per field write'),
                        (name, '\n1000\tairfoil\t', '\n1000\tairfoil\t9', 'yPlus.dat differs from the log'))


if __name__ == '__main__':
    unittest.main()
