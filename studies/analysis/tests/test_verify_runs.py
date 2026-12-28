# SPDX-License-Identifier: Apache-2.0
"""Withholding when inputs, histories, fields or tables break the protocol.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import unittest

from fixtures import VerifyCase, edit


class ForgedRunTests(VerifyCase):
    """Consistent digests over inputs or raw files that break the protocol."""

    def test_drift_inside_an_allowed_file(self):
        self.assert_reason('I5: 0/k differs from the exact text', {
            ('inputs', 'I'): edit('0/k', 'kqRWallFunction', 'fixedValue')})
        # Off by 6e-11, relatively, with every digest taken afterwards.
        self.assert_reason('I5: 0/omega differs from the exact text', {
            ('inputs', 'I'): edit('0/omega', '13.416407865', '13.4164078658', 1)})

    def test_drift_inside_the_mesh_dictionary(self):
        reasons = self.added(self.study({('inputs', 'H'): edit('system/blockMeshDict', 'scale 1;', 'scale  1;')},
                                        factor='height'))
        self.assertEqual(reasons, ['H5: system/blockMeshDict differs from the exact text of the declared change'])

    def test_undeclared_input_change(self):
        self.assert_reason('I5: Undeclared.*system/fvSchemes', {
            ('inputs', 'I'): edit('system/fvSchemes', 'upwind', 'linearUpwind')})

    def test_a_control_needs_the_reference_mesh(self):
        self.assert_reason('I5: .*not the audited mesh', {
            ('inputs', 'I'): edit('constant/polyMesh/points', '(0.0 0.0 0)', '(1e-09 0.0 0)', 1)})

    def test_histories(self):
        log = 'simpleFoam.log'
        self.assert_pairs([('raw', edit(*change), reason) for change, reason in (
            ((log, 'p, Initial residual = 1e-06', 'p, Initial residual = 1e-03'), 'failed the final window'),
            ((log, 'Time = 1999\n', 'Time = 1998\n'), 'Missing iteration'),
            ((log, 'End\n', ''), 'Incomplete solver exit'),
            ((log, 'sum local = 1e-10', 'sum local = nan'), 'continuity'),
            (('exit.json', '0', '1'), 'Incomplete solver exit'))])

    def test_derived_tables_must_follow_from_raw_files(self):
        def drop_row(files):
            files['wall.csv'] = files['wall.csv'].rsplit('\r\n', 2)[0]+'\r\n'
        self.assert_pairs([
            ('derived', drop_row, 'wall.csv differs'),
            ('derived', edit('history.csv', '\r\n2000,', '\r\n2001,'), 'history.csv differs'),
            ('derived', lambda f: f.pop('convergence.svg'), 'convergence.svg'),
            ('derived', lambda f: f.update({'note.txt': 'x'}), 'not in the contract: note.txt'),
            ('derived', edit('convergence.svg', 'polyline', 'polygon'), 'convergence.svg is not the plot of history.csv'),
            ('derived', edit('surface.svg', 'polyline', 'polygon'), 'surface.svg is not the plot of wall.csv')])


if __name__ == '__main__':
    unittest.main()
