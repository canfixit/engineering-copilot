# SPDX-License-Identifier: Apache-2.0
"""Withholding when the records of an attempt are wrong or reused.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import json
import unittest

from fixtures import VerifyCase, edit, identifier, setter

RUN = {'M': f'runs/{identifier(1)}', 'I': f'runs/{identifier(2)}'}


class ForgedAttemptTests(VerifyCase):
    """The same for the records of one attempt and what surrounds them."""

    def test_evidence(self):
        self.assert_pairs([('evidence', hook, reason) for hook, reason in (
            (setter(execution='FAILED'), 'did not complete'), (setter(exits=[1]), 'did not complete'),
            (setter(image_id='sha256:'+'2'*64), 'another image'), (setter(solver_version='x'), 'solver version'),
            (setter(protocol_sha256='0'*64), 'another protocol'),
            (setter(quality_sha256='0'*64), 'pinned by the evidence'))])
        # Both of these concern the pair, and a stub is no better than a synthetic run.
        self.assert_reason('different launch code', {('evidence', 'I'): setter(code_sha256='e'*64)})
        study = self.study({('evidence', 'I'): setter(authorisation_id=identifier(33), origin='stub')})
        self.assert_reason('share one authorisation_id', study=study)
        self.assertTrue(any("Origin is 'stub'" in r for r in study.verify()['reasons']))

    def test_assessment(self):
        self.assert_pairs([('assessment', hook, reason) for hook, reason in (
            (setter(numerical_convergence='not_converged'), 'not converged'), (setter(reasons=['x']), 'not converged'),
            (setter(method_version='x'), 'method'), (setter(physical_validation='validated'), 'physical validation'))])

    def test_failed_mesh_audit(self):
        self.assert_reason('audit did not pass', {('quality', 'M'): setter(passed=False)})
        self.assert_reason('disagree.*max_aspect', {('quality', 'M'): lambda r: r['metrics'].update(max_aspect=5.)})
        self.assert_reason('flags this mesh', {
            ('payload', 'M'): edit('logs/checkMesh.log', 'Mesh OK.', 'Failed 2 mesh checks.'),
            ('quality', 'M'): lambda r: r['metrics'].update(failed_checks=2)})
        self.assert_reason('disagree with logs/repeat-checkMesh.log', {
            ('payload', 'M'): edit('logs/repeat-checkMesh.log', 'aspect ratio = 20', 'aspect ratio = 21')})
        self.assert_reason('logs are missing: blockMesh', {('payload', 'M'): lambda f: f.pop('logs/blockMesh.log')})
        self.assert_reason('not those of a finished audit', {
            ('quality', 'M'): lambda r: r.update(commands=r['commands'][:4], exits=[0]*4)})
        self.assert_reason('geometry.json under grid M names grid H', {('geometry', 'M'): setter(grid='H')})

    def test_the_audit_record_names_the_grid_it_is_stored_under(self):
        # M and H have the same counts, so H's record could borrow the clean log of M.
        self.assert_reason('H5: .*under grid H names grid M', {
            ('quality', 'H'): setter(grid='M'),
            ('payload', 'H'): edit('logs/checkMesh.log', 'aspect ratio = 20', 'aspect ratio = 25')}, factor='height')
        self.assert_reason('H5: .*under grid H names grid M', {
            ('quality', 'H'): lambda r: r['mesh'].update(grid='M')}, factor='height')
        self.assert_reason('H5: .*disagree.*max_aspect', {
            ('payload', 'H'): edit('logs/checkMesh.log', 'aspect ratio = 20', 'aspect ratio = 25')}, factor='height')

    def test_missing_origin(self):
        self.assert_reason('no origin', {('provenance', ''): setter(origins={})})
        run, table = RUN['I'], f'assessments/{identifier(18)}/derived/wall.csv'
        # The log alone explains neither the pressures nor the face positions.
        self.assert_reason('I5: The origin of wall.csv is not its complete.*missing: .*2000/p', {
            ('provenance', ''): lambda r: r['origins'].update({table: {
                f'{run}/raw/simpleFoam.log': r['files'][f'{run}/raw/simpleFoam.log']}})})
        self.assert_reason('I5: The origin of wall.csv is not its complete.*unexpected: protocol.json', {
            ('provenance', ''): lambda r: r['origins'][table].update({'protocol.json': r['files']['protocol.json']})})
        self.assert_reason('not for a derived file: protocol.json', {
            ('provenance', ''): lambda r: r['origins'].update({'protocol.json': {
                'reference.json': r['files']['reference.json']}})})
        self.assert_reason('origin.*digest', {('provenance', ''): lambda r: next(
            iter(r['origins'].values())).update({f"{RUN['M']}/raw/simpleFoam.log": '0'*64})})

    def test_the_reference_run_is_shared_between_series(self):
        def second_series(context):
            members = [dict(context['members'][0], run_id=identifier(99)), context['members'][1]]
            context['study'].write('series/scale/5/members.json', json.dumps(dict(
                schema='m12/members/1', protocol_sha256=context['protocol_sha'], factor='scale', angle_deg=5,
                members=[members[0], dict(members[1], role='L')])))
        self.assert_reason('same M run', {('extra', ''): second_series})

    def test_a_stored_result_with_numbers_is_refused(self):
        def result(context):
            path = 'series/intensity/5/result.json'
            context['study'].write(path, json.dumps(dict(
                schema='m12/result/1', members_sha256=context['members_sha'], status='within_screen', reasons=[],
                quantities=dict(Cl=dict(unit='1', status='within_screen', values=[.5, .5], differences=[0.],
                                        diagnostics=[])), physical_validation='not_validated')))
            context['origins'][path] = {'series/intensity/5/members.json': context['members_sha']}
        self.assert_reason('stored result', {('extra', ''): result})


if __name__ == '__main__':
    unittest.main()
