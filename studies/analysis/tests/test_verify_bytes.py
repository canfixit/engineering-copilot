# SPDX-License-Identifier: Apache-2.0
"""Withholding when bytes or records are not the pinned ones.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import os
import re
import unittest

from fixtures import STANDING, VerifyCase, identifier, setter

RUN = {'M': f'runs/{identifier(1)}', 'I': f'runs/{identifier(2)}'}


class SyntheticSeriesTests(VerifyCase):
    def test_only_the_standing_reasons_apply(self):
        study = self.study()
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

    def test_unreadable_records(self):
        study = self.study()
        (study.root/'series/intensity/5/members.json').write_text('{')
        self.assert_reason('not valid JSON', study=study)
        (study.root/'protocol.json').unlink()
        self.assert_reason('protocol.json is missing', study=study)
        (study.root/'provenance.json').unlink()
        self.assert_reason('provenance.json is missing', study=study)


if __name__ == '__main__':
    unittest.main()
