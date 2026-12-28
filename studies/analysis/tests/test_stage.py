# SPDX-License-Identifier: Apache-2.0
"""The mesh stage: its own chain, its join to a study and the detached check. All of it is synthetic."""
import contextlib
import functools
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from fixtures import VerifyCase, edit, setter
from studies.analysis import inputs, records, stage
import test_meshes


class JoinTests(VerifyCase):
    """What `verify` asks of the mesh stage of the same revision."""

    def test_stage_records(self):
        for kind, hook, reason in (
                ('mesh-provenance', setter(status='incomplete'), 'mesh stage is incomplete'),
                ('mesh-provenance', setter(revision=2), 'names another study or revision'),
                ('mesh-provenance', setter(image_id='sha256:'+'2'*64), 'mesh stage used another image'),
                ('mesh-provenance', setter(protocol_doc_sha256='0'*64), 'another protocol document'),
                ('mesh-provenance', setter(baseline_manifest_sha256='0'*64), 'another baseline'),
                ('mesh-provenance', setter(tool_versions=['openfoam 2306']), 'solver version of the protocol'),
                ('mesh-provenance', lambda r: r['files'].pop('M/quality.json'), 'inventory. unexpected: M/quality.json'),
                ('mesh-summary', lambda r: r['grids'].pop('M'), 'does not list the quality records'),
                ('mesh-costs', setter(revision=2), 'costs.json is for another')):
            with self.subTest(reason=reason):
                self.assert_reason(reason, {(kind, ''): hook})

    def test_a_study_without_a_mesh_stage(self):
        self.assert_reason('provenance.json is missing', {
            ('extra', ''): lambda c: (c['study'].root/'meshes/provenance.json').unlink()})


class ChainTests(VerifyCase):
    """Stages follow stages. A revision follows the final record, or the stage if there was nothing more."""
    STAGE, FINAL = 'meshes/provenance.json', 'provenance.json'

    def test_after_a_revision_that_only_has_meshes(self):
        self.assertEqual(self.added(self.study(before={self.STAGE: 'stage'})), [])

    def test_after_a_finished_revision(self):
        before = {self.STAGE: 'stage', self.FINAL: 'final'}
        self.assertEqual(self.added(self.study(before=before)), [])
        for kind, wrong in (('protocol', self.STAGE), ('mesh-provenance', self.FINAL)):
            with self.subTest(kind=kind):
                digest = self.study(before={self.STAGE: before[wrong]}).parent
                self.assert_reason('parent revision is not the one named',
                                   {(kind, ''): setter(parent_sha256=digest)}, before=before)

    def test_missing_or_unexpected_parent(self):
        self.assert_reason('Only the first revision', {('protocol', ''): setter(parent_sha256='0'*64)})
        self.assert_reason('Only the first revision', {('mesh-provenance', ''): setter(parent_sha256=None)},
                           before={self.STAGE: 'stage'})
        self.assert_reason('Revision 1 has no provenance to follow', {
            ('mesh-provenance', ''): setter(parent_sha256='0'*64)}, before={self.FINAL: 'final'})


class CommandTests(VerifyCase):
    """The detached check of a stage. The synthetic mesh lists only wall faces, so no grid can pass."""

    def check(self, study, pin=None):
        out = Path(tempfile.mkdtemp(dir=self.parent))
        with contextlib.chdir(out), contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as stop:
            with mock.patch('sys.argv', ['stage', str(study.root), pin or study.stage_pin]):
                stage.main()
        self.assertIn('refused', str(stop.exception))
        return records.read(out/'mesh-check.json', 'mesh-check')[0]

    def test_each_grid_is_checked_against_the_design(self):
        record = self.check(self.study(factor='height'))
        self.assertEqual((record['reasons'], record['design_review'], record['physical_validation']),
                         ([], 'pending', 'not_validated'))
        self.assertEqual({g: v['status'] for g, v in record['grids'].items()}, dict(M='rejected', H='rejected'))
        self.assertIn('M is not the mesh of the published baseline', record['grids']['M']['reasons'])
        self.assertRegex(record['grids']['H']['reasons'][0], 'The mesh lists 320 faces, expected 323192')

    def test_a_defect_is_reported_for_its_grid(self):
        record = self.check(self.study({('payload', 'H'): edit('system/blockMeshDict', 'scale 1;', 'scale 2;')},
                                       factor='height'))
        self.assertRegex(record['grids']['H']['reasons'][0], 'blockMeshDict differs from the exact text')
        record = self.check(self.study({('quality', 'H'): setter(grid='M')}, factor='height'))
        self.assertRegex(record['grids']['H']['reasons'][0], 'under grid H names grid M')

    def test_another_pin_or_a_changed_file_stops_the_check(self):
        study = self.study()
        self.assertEqual(self.check(study, '0'*64)['grids'], {})
        path = study.root/'meshes/costs.json'
        path.write_text(json.dumps(dict(json.loads(path.read_text()), workers=2)))
        record = self.check(study)
        self.assertEqual((record['grids'], record['producer_sha256']), ({}, None))
        self.assertIn('changed: costs.json', record['reasons'][0])


@functools.cache
def full_mesh(grid):
    """The five lists of a whole polyMesh on the design points. Synthetic, blockMesh did not make them.

    No points are designed for R, so it gets those of M with the outer end moved out.
    """
    upper = inputs.points(grid)
    if grid == 'R':
        upper = [[*line[:-1], (-40., 0.) if i == 0 else (line[-1][0], 40.)] for i, line in enumerate(upper)]
    with tempfile.TemporaryDirectory() as folder:
        test_meshes.write_mesh(Path(folder), upper, inputs.design.COUNTS.get(grid, (160,))[0])
        return {f'constant/polyMesh/{p.name}': p.read_text() for p in Path(folder).iterdir()}


def back_for_front(files):
    """The last cell lists its back face twice and has no front face."""
    name = 'constant/polyMesh/faces'
    rows = files[name].splitlines()
    assert rows[-1] == ')' and rows[-3] != rows[-2]
    rows[-3] = rows[-2]
    files[name] = '\n'.join(rows)+'\n'


class WholeMeshTests(VerifyCase):
    """Grids that pass every check, and the same ones after one contradiction. All digests are taken afterwards."""
    IMAGE = 'sha256:'+'2'*64

    def grid(self, factor, name, change=None, **records_changed):
        def payload(files):
            files.update(full_mesh(name))
            if change:
                change(files)
        study = self.study({('payload', name): payload} | {
            (kind.replace('_', '-'), name if kind == 'quality' else ''): hook
            for kind, hook in records_changed.items()}, factor=factor)
        result = stage.report(study.root, study.stage_pin)
        return result['reasons'], result['grids'][name]

    def test_a_missing_front_face(self):
        for factor, name, status in (('grid', 'C', 'consistent'), ('radius', 'R', 'open')):
            with self.subTest(grid=name):
                reasons, found = self.grid(factor, name)
                self.assertEqual((reasons, found['status']), ([], status), found)
                _, found = self.grid(factor, name, back_for_front)
                self.assertEqual(found['status'], 'rejected')
                self.assertIn('front and back', found['reasons'][0])

    def assert_contradiction(self, pattern, **records_changed):
        reasons, found = self.grid('height', 'H', **records_changed)
        self.assertEqual(found['status'], 'rejected')
        for reason in (reasons[0] if reasons else '', found['reasons'][0]):
            self.assertRegex(reason, pattern)

    def test_the_summary_repeats_the_verdict_of_each_grid(self):
        self.assertEqual(self.grid('height', 'H'), ([], dict(status='consistent', reasons=[])))
        for change in (dict(passed=False), dict(passed=False, reasons=['x']), dict(reasons=['x'])):
            with self.subTest(change=change):
                self.assert_contradiction('grid H and summary.json give different verdicts',
                                          mesh_summary=lambda r: r['grids']['H'].update(change))

    def test_each_grid_was_made_with_the_image_of_the_stage(self):
        self.assert_contradiction('grid H used another image than the mesh stage', quality=setter(image_id=self.IMAGE))


class VerdictTests(VerifyCase):
    """The same through `verify`, which reads the stage of its study."""

    def test_contradictions_reach_a_series(self):
        for hooks, reason in (
                ({('mesh-summary', ''): lambda r: r['grids']['H'].update(passed=False)}, 'different verdicts'),
                ({('quality', 'H'): setter(image_id='sha256:'+'2'*64)}, 'another image than the mesh stage')):
            with self.subTest(reason=reason):
                self.assert_reason(reason, hooks, factor='height')

    def test_series_verdicts_follow_from_the_grids(self):
        def series(status, roles='MH'):
            entry = dict(roles=list(roles), status=status, reasons=[], size_ratios=None)
            return {('mesh-summary', ''): lambda r: r['series'].update(height=entry)}
        self.assertEqual(self.added(self.study(series('mesh_passed'), factor='height')), [])
        for name, hooks in (('withheld', series('withheld')), ('without H', series('mesh_passed', 'M')),
                            ('grids that are not there', {('mesh-summary', ''): lambda r: r['series'].update(grid=dict(
                                roles=['C', 'M', 'F'], status='mesh_passed', reasons=[], size_ratios=None))})):
            with self.subTest(name=name):
                self.assert_reason('series .* does not follow from its grids', hooks, factor='height')


if __name__ == '__main__':
    unittest.main()
