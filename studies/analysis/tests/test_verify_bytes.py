# SPDX-License-Identifier: Apache-2.0
"""Withholding when bytes or records are not the pinned ones.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import contextlib
import io
import os
from pathlib import Path
import re
import tempfile
import unittest
from unittest import mock

from studies.analysis import records, verify

from fixtures import STANDING, STUDY, VerifyCase, edit, identifier, setter

RUN = {'M': f'runs/{identifier(1)}', 'I': f'runs/{identifier(2)}'}


class SyntheticSeriesTests(VerifyCase):
    def test_only_the_standing_reasons_apply(self):
        study = self.study(factor='height')
        self.assertEqual(self.added(study), [])
        reasons = study.verify()['reasons']
        for pattern in STANDING:
            self.assertTrue(any(re.search(pattern, r) for r in reasons), pattern)

    def test_a_forged_origin_is_still_withheld(self):
        study = self.study({('evidence', r): setter(origin='executed') for r in 'MI'})
        self.assertEqual(self.added(study), [])


class TamperingTests(VerifyCase):
    """Bytes changed after the digests were taken."""

    def test_changed_added_removed_and_linked_files(self):
        study = self.study()
        log = study.root/RUN['I']/'raw/simpleFoam.log'
        original = log.read_text()
        log.write_text(original.replace('1e-10', '2e-10', 1))
        self.assert_reason('changed: .*simpleFoam.log', study=study)
        log.write_text(original)
        (study.root/'note.txt').write_text('x')
        self.assert_reason('unexpected: note.txt', study=study)
        (study.root/'note.txt').unlink()
        os.symlink(log, study.root/'link')
        self.assert_reason('link', study=study)
        (study.root/'link').unlink()
        log.unlink()
        self.assert_reason('missing: .*simpleFoam.log', study=study)

    def test_the_pin_is_held_outside_the_study(self):
        self.assertTrue(any('pinned' in r for r in self.added(self.study(), pin='0'*64)))

    def test_files_outside_the_inventory_are_never_opened(self):
        study = self.study({('raw', 'I'): edit('simpleFoam.log', 'p, Initial residual = 1e-06',
                                              'p, Initial residual = 1e-03')})
        self.assert_reason('failed the final window', study=study)
        (study.root/'note.txt').write_text('x')
        reasons = study.verify()['reasons']
        self.assertEqual(len(reasons), 2)
        self.assertRegex(reasons[0], 'unexpected: note.txt')

    def test_unreadable_records(self):
        def overwrite(path, text):
            return {('extra', ''): lambda context: context['study'].write(path, text)}
        self.assert_reason('members.json is not valid JSON', overwrite('series/intensity/5/members.json', '{'))
        self.assert_reason('members.json is not valid JSON', overwrite('series/intensity/5/members.json', '['*10**5))
        study = self.study()
        (study.root/'provenance.json').unlink()
        self.assert_reason('provenance.json is missing', study=study)

    def test_malformed_raw_and_derived_files(self):
        """Each of these is consistent with its digests and breaks a parser in another way."""
        self.assert_pairs([
            ('raw', lambda f: f.update({'exit.json': '['*10**5}), 'Unreadable evidence, RecursionError'),
            ('raw', lambda f: f.update({'exit.json': '[]'}), 'Unreadable evidence, TypeError'),
            ('raw', lambda f: f.update({'aoa5/2000/p': '\0'}), 'Unreadable evidence'),
            ('raw', lambda f: f.update({'aoa5/postProcessing/coefficients/0/coefficient.dat': ''}), 'coefficient.dat'),
            ('derived', lambda f: f.update({'wall.csv': 'x'*200_000}), 'wall.csv is not a readable table'),
            ('derived', lambda f: f.update({'history.csv': ''}), 'history.csv has unexpected columns')])


class DetachedReportTests(VerifyCase):
    """What the command writes when there is no series to give a result for."""

    def run_command(self, study, pin=None):
        out = Path(tempfile.mkdtemp(dir=self.parent))
        with contextlib.chdir(out), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stop:
            with mock.patch('sys.argv', ['verify', str(study.root), study.factor, str(study.angle), pin or study.pin]):
                verify.main()
        self.assertIn('Series withheld', str(stop.exception))
        (path,) = out.iterdir()
        return path, records.read(path, path.stem)[0]

    def test_a_readable_series_gets_a_withheld_result(self):
        path, record = self.run_command(self.study())
        self.assertEqual((path.name, record['status'], record['quantities']), ('result.json', 'withheld', {}))

    def test_a_rejection_has_its_own_record(self):
        study = self.study()
        path, record = self.run_command(study, '0'*64)
        self.assertEqual(path.name, 'rejection.json')
        self.assertEqual({k: v for k, v in record.items() if k not in ('schema', 'reasons', 'physical_validation')},
                         dict(study_id=STUDY, revision=1, factor='intensity', angle_deg=5, provenance_sha256='0'*64,
                              status='withheld'))
        self.assertNotIn('quantities', record)

    def test_a_defect_in_the_check_itself_is_still_reported(self):
        with mock.patch('studies.analysis.verify.check_files', side_effect=MemoryError):
            path, record = self.run_command(self.study())
        self.assertEqual(path.name, 'rejection.json')
        self.assertIn('The check stopped early, MemoryError', record['reasons'][0])


if __name__ == '__main__':
    unittest.main()
