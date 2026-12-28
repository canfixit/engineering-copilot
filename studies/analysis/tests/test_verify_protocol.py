# SPDX-License-Identifier: Apache-2.0
"""Withholding when consistent records break the protocol.

Each test alters one thing in a synthetic study and names the reason that it must add.
"""
import unittest

from fixtures import VerifyCase, setter


class ForgedRecordTests(VerifyCase):
    """Consistent digests over a record that breaks the protocol."""

    def test_protocol(self):
        for hook, reason in ((setter(protocol_doc_sha256='0'*64), 'protocol document'),
                             (setter(method_version='other'), 'method'), (setter(code_sha256='0'*64), 'analysis code'),
                             (setter(template_sha256='0'*64), 'template'), (setter(revision=2), 'revision'),
                             (setter(schema='m12/protocol/2'), 'unknown schema'),
                             (lambda r: r['series'][0].update(roles=['I', 'M']), 'order')):
            with self.subTest(reason=reason):
                self.assert_reason(reason, {('protocol', ''): hook})

    def test_reference_and_targets(self):
        self.assert_reason('physics.nu_m2_s', {('reference', ''): lambda r: r['physics'].update(nu_m2_s=1e-5)})
        self.assert_reason('decision rules', {('targets', ''): setter(rules_sha256='0'*64)})
        self.assert_reason('no reviewed limit', {('targets', ''): lambda r: r['budgets'].pop('Cd')})

    def test_members(self):
        self.assert_reason('order', {('members', ''): lambda r: r['members'].reverse()})
        self.assert_reason('order', {('members', ''): lambda r: r['members'].pop()})
        for key in ('run_id', 'assessment_id'):
            with self.subTest(key=key):
                self.assert_reason('distinct', {('members', ''): lambda r: r['members'][1].update(
                    {key: r['members'][0][key]})})
        self.assert_reason('another angle', {('members', ''): setter(angle_deg=0)})
        self.assert_reason('pinned protocol', {('members', ''): setter(protocol_sha256='0'*64)})

    def test_mismatched_controls(self):
        def change(group, **values):
            return lambda r: r[group].update(values)
        for hook, reason in ((change('physics', scale_m=.02), 'physics.scale_m'),
                             (change('mesh', radius_m=40.), 'mesh.radius_m'),
                             (change('axes', liftDir=[0., 1., 0.]), 'axes.liftDir')):
            with self.subTest(reason=reason):
                self.assert_reason(f'I5: .*{reason}', {('spec', 'I5'): hook})


if __name__ == '__main__':
    unittest.main()
