# SPDX-License-Identifier: Apache-2.0
"""Withholding when a field is incomplete, mislabelled or repeated.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import re
import unittest

from fixtures import WALL_HISTORY, VerifyCase, edit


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

    def test_a_field_is_read_to_its_end(self):
        def listed(between):
            return 'nonuniform List<vector> 80640((1500 0 0)'+between+'(1500 0 0)'*80639+');'
        self.assertEqual(self.added(self.study({
            ('raw', 'I'): edit('aoa5/1500/U', 'uniform (1500 0 0);', listed(' '))})), [])
        self.assert_raw(
            ('1500/U', 'uniform (1500 0 0);', 'uniform (1500 0 0) junk;', '1500/U is not one vector per cell'),
            ('1000/U', 'uniform (1000 0 0);', 'uniform junk (1000 0 0);', '1000/U is not one vector per cell'),
            ('500/U', 'uniform (500 0 0);', 'uniform (500 0 0) 7;', '500/U is not one vector per cell'),
            ('1500/U', 'uniform (1500 0 0);', listed(' junk '), '1500/U is not one vector per cell'),
            ('1500/yPlus', '\n)\n;', '\n) junk\n;', '1500/yPlus does not cover the wall'),
            ('1000/yPlus', 'value nonuniform List<scalar>', 'value nonuniform List<scalar> junk',
             '1000/yPlus does not cover the wall'))


def wall_values(time, change):
    """Edits the list of wall y+ at one write."""
    def hook(files):
        name = f'aoa5/{time}/yPlus'
        head, values, tail = re.fullmatch(r'(.*\n320\n\(\n)(.*?)(\n\)\n;.*)', files[name], re.S).groups()
        changed = change([float(x) for x in values.split()])
        assert len(changed) == 320
        files[name] = head+'\n'.join(map(repr, changed))+tail
    return hook


def one_inner_value(values):
    """The smallest and the largest stay, so only the mean moves."""
    i = next(i for i, v in enumerate(values) if min(values) < v < max(values)-1)
    return [*values[:i], values[i]+.5, *values[i+1:]]


class WallHistoryTests(VerifyCase):
    """The wall list of each write, its row in yPlus.dat and its line in the log are one statement."""

    def test_wall_values_at_every_write(self):
        self.assert_pairs([('raw', wall_values(time, change), f'{time}/yPlus differs from the wall statistics')
                           for time, change in ((500, lambda v: [1.]*len(v)), (1000, lambda v: [2*x for x in v]),
                                                (1500, lambda v: [45.]*len(v)), (1500, one_inner_value))])

    def test_the_rows_are_for_the_wall(self):
        self.assert_raw(*((WALL_HISTORY, f'{time}\tairfoil', f'{time}\toutlet', 'yPlus.dat names another patch')
                          for time in (500, 1500)))

    def test_the_log_lines_belong_to_the_writes(self):
        def one_step_early(files):
            log = files['simpleFoam.log']
            line = re.search(r'    patch airfoil y\+ .*\n', log)[0]
            before, after = log.split('Time = 1500\n', 1)
            files['simpleFoam.log'] = before+line+'Time = 1500\n'+after.replace(line, '', 1)
        self.assert_pairs([('raw', one_step_early, 'yPlus.dat differs from the log')])

    def test_equal_edits_of_field_and_statistics_are_not_a_contradiction(self):
        """Statistics that follow from their own field pass, so the checks above see the contradiction alone."""
        def every_record(files):
            values = [45.]*320
            wall_values(1500, lambda v: values)(files)
            log, table = files['simpleFoam.log'], files[f'aoa5/{WALL_HISTORY}']
            row = re.search(r'1500\tairfoil\t(\S+)\t(\S+)\t(\S+)\n', table)
            files[f'aoa5/{WALL_HISTORY}'] = table.replace(row[0], '1500\tairfoil\t45.0\t45.0\t45.0\n')
            old = 'min = {}, max = {}, average = {}\n'
            before, after = log.split('Time = 1500\n', 1)
            files['simpleFoam.log'] = before+'Time = 1500\n'+after.replace(
                old.format(*row.groups()), old.format(45., 45., 45.), 1)
        self.assertEqual(self.added(self.study({('raw', 'I'): every_record})), [])


if __name__ == '__main__':
    unittest.main()
