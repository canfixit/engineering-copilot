# SPDX-License-Identifier: Apache-2.0
"""Strict reading of study records. Every example is synthetic."""
import copy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

from studies.analysis import records
from studies.analysis.records import Rejected

SHA = 'a'*64
MEMBER = dict(role='M', spec_sha256=SHA, run_id='00000000-0000-4000-8000-000000000001',
              assessment_id='00000000-0000-4000-8000-000000000002', evidence_sha256=SHA, assessment_sha256=SHA)
MEMBERS = dict(schema='m12/members/1', protocol_sha256=SHA, factor='height', angle_deg=5,
               members=[MEMBER, dict(MEMBER, role='H')])


class TemporaryCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)


class RecordTests(TemporaryCase):
    def read(self, text, kind='members'):
        (self.root/'record.json').write_text(text)
        return records.read(self.root/'record.json', kind)

    def assert_rejected(self, record, reason):
        with self.assertRaisesRegex(Rejected, reason):
            self.read(record if isinstance(record, str) else json.dumps(record))

    def test_returns_the_record_and_the_digest_of_its_exact_bytes(self):
        text = json.dumps(MEMBERS, indent=1)
        record, digest = self.read(text)
        self.assertEqual(record, MEMBERS)
        self.assertEqual(digest, hashlib.sha256(text.encode()).hexdigest())

    def test_keys_and_version(self):
        self.assert_rejected(dict(MEMBERS, note='x'), 'unknown note')
        self.assert_rejected({k: v for k, v in MEMBERS.items() if k != 'factor'}, 'missing factor')
        self.assert_rejected(dict(MEMBERS, schema='m12/members/2'), 'schema')
        self.assert_rejected(json.dumps(MEMBERS)[:-1]+', "factor": "grid"}', 'repeated key factor')
        self.assert_rejected('{', 'not valid JSON')
        self.assert_rejected('[]', 'object')

    def test_no_coercion(self):
        for key, value in (('angle_deg', '5'), ('angle_deg', 5.0), ('angle_deg', True), ('factor', 1),
                           ('protocol_sha256', SHA.upper()), ('protocol_sha256', SHA[:-1]), ('members', MEMBER)):
            with self.subTest(key=key, value=value):
                self.assert_rejected(dict(MEMBERS, **{key: value}), key)

    def test_nested_values(self):
        record = copy.deepcopy(MEMBERS)
        record['members'][1]['run_id'] = record['members'][1]['run_id'].upper().replace('0001', '000A')
        self.assert_rejected(record, r'members\[1\]\.run_id')

    def test_nonfinite_numbers(self):
        text = json.dumps(dict(MEMBERS, angle_deg=0))
        for value in ('NaN', 'Infinity', '-Infinity', '1e999'):
            with self.subTest(value=value):
                self.assert_rejected(text.replace('"angle_deg": 0', f'"angle_deg": {value}'), 'finite')


class InventoryTests(TemporaryCase):
    def setUp(self):
        super().setUp()
        self.payload = self.root/'payload'
        (self.payload/'a').mkdir(parents=True)
        (self.payload/'a/one').write_text('1')
        self.manifest = {'a/one': hashlib.sha256(b'1').hexdigest()}

    def check(self, reason=None):
        if reason is None:
            return records.check_inventory(self.payload, self.manifest)
        with self.assertRaisesRegex(Rejected, reason):
            records.check_inventory(self.payload, self.manifest)

    def test_complete_inventory(self):
        self.check()

    def test_changed_missing_and_unexpected_files(self):
        (self.payload/'a/one').write_text('2')
        self.check('changed: a/one')
        (self.payload/'a/one').unlink()
        self.check('missing: a/one')
        (self.payload/'a/one').write_text('1')
        (self.payload/'two').write_text('2')
        self.check('unexpected: two')

    def test_links_are_refused(self):
        (self.payload/'a/one').unlink()
        (self.root/'elsewhere').write_text('1')
        os.symlink(self.root/'elsewhere', self.payload/'a/one')
        self.check('link')

    def test_paths_must_stay_inside(self):
        for path in ('/etc/passwd', '../x', 'a/../x', './a', 'a//b', 'a\\b', ''):
            with self.subTest(path=path), self.assertRaisesRegex(Rejected, 'path'):
                records.check_shape({path: SHA}, records.MANIFEST, 'files')


if __name__ == '__main__':
    unittest.main()
