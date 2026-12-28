# SPDX-License-Identifier: Apache-2.0
"""Audits that lose a tool, a worker or their reproducibility. Real tools on a closed design, no solver."""
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
import unittest
from unittest import mock

from studies.mesh import audit, designs

STUDY, IMAGE = '00000000-0000-4000-8000-000000000000', 'sha256:'+'0'*64
FAULTS = Path(__file__).parent/'faults'


class InterruptedAuditTests(unittest.TestCase):
    """The installed tools with one fault. What was made is kept and nothing is invented."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def audit(self, grid='C'):
        design = designs.design(grid)
        return audit.audit_text(design, designs.dictionary(design), self.root/grid, IMAGE)[0]

    def fault(self, name):
        return mock.patch.dict(os.environ, PATH=f'{FAULTS}:{os.environ["PATH"]}', FAULT=name,
                               FAULT_MARK=str(self.root/'mark'))

    def test_a_missing_tool_is_a_failed_command(self):
        (self.root/'bin').mkdir()
        for name in ('dpkg-query', 'foamDictionary', 'checkMesh'):
            (self.root/'bin'/name).symlink_to(shutil.which(name))
        with mock.patch.dict(os.environ, PATH=str(self.root/'bin')):
            record = self.audit()
        self.assertFalse(record['passed'])
        self.assertEqual(record['exits'][:3], [0, 0, 127])
        self.assertIn('blockMesh exited with 127', record['reasons'])
        self.assertIn('blockMesh', (self.root/'C/payload/logs/blockMesh.log').read_text())
        self.assertEqual(record, json.loads((self.root/'C/quality.json').read_text()))

    def test_both_generations_are_kept_when_they_differ(self):
        with self.fault('differ'):
            record = self.audit()
        self.assertIn('A repeated generation gave a different mesh. Both are kept', record['reasons'])
        first, second = (self.root/'C/payload'/p/'constant/polyMesh/points' for p in ('', 'repeat'))
        self.assertNotEqual(first.read_bytes(), second.read_bytes())
        self.assertEqual(record['mesh_manifest'], audit.inventory(self.root/'C/payload'))
        self.assertIn('repeat/system/blockMeshDict', record['mesh_manifest'])

    def test_a_killed_worker_leaves_a_sealed_incomplete_stage(self):
        with self.fault('kill'):
            summary = audit.audit(self.root, ['C'], STUDY, 1, IMAGE)
        root = self.root/'meshes'
        lost = summary['grids']['C']
        self.assertEqual((lost['passed'], lost['quality_sha256']), (False, None))
        self.assertRegex(lost['reasons'][0], 'The audit of this grid stopped')
        self.assertTrue(summary['grids']['M']['passed'])
        self.assertEqual(summary['series']['grid']['reasons'], ['C was rejected', 'F was not audited'])
        self.assertFalse((root/'C/quality.json').exists())
        provenance = json.loads((root/'provenance.json').read_text())
        self.assertEqual(provenance['status'], 'incomplete')
        self.assertIn('C/payload/logs/versions.log', provenance['files'])
        # Tools that outlive their worker would go on writing their logs here.
        time.sleep(2)
        self.assertEqual(provenance['files'], {
            k: v for k, v in audit.inventory(root).items() if k != 'provenance.json'})

    def test_an_interrupted_stage_is_closed_as_it_was_left(self):
        (self.root/'meshes/M/payload').mkdir(parents=True)
        (self.root/'meshes/M/payload/note.log').write_text('left behind')
        audit.close(self.root, STUDY, 2, IMAGE, 'a'*64)
        record = json.loads((self.root/'meshes/provenance.json').read_text())
        self.assertEqual((record['status'], record['parent_sha256'], record['revision']), ('incomplete', 'a'*64, 2))
        self.assertEqual(list(record['files']), ['M/payload/note.log'])
        with self.assertRaises(FileExistsError):
            audit.close(self.root, STUDY, 2, IMAGE, 'a'*64)


if __name__ == '__main__':
    unittest.main()
