# SPDX-License-Identifier: Apache-2.0
"""The closed matrix, checked against the published baseline and the protocol text."""
import functools
import hashlib
import json
from pathlib import Path
import unittest

from meshing.cgrid import REVISED, block_mesh_dict
from simulation import case_files, parameters
from studies.analysis import design
from validation.convergence import Withheld

BASELINE = json.loads((Path(__file__).parents[3]/'results/baseline/provenance/input-manifest.json').read_text())
PROTOCOL = (Path(__file__).parents[3]/'docs/m12-protocol.md').read_text()


GRID = functools.cache(lambda: block_mesh_dict(REVISED))  # takes about a second


def text_inputs(angle=5):
    return case_files.render(REVISED, parameters.propose(angle), GRID())


class MatrixTests(unittest.TestCase):
    def test_eighteen_cases_all_pending(self):
        cases = design.pending_cases()
        self.assertEqual(len(cases), 18)
        self.assertEqual({c['status'] for c in cases}, {'pending'})
        for case in cases:
            self.assertIn(f"| {case['key']} |", PROTOCOL)

    def test_counts_stated_in_the_protocol(self):
        for role, cells in dict(C=45360, M=80640, F=152460, H=80640, B=80640, I=80640, L=80640).items():
            self.assertEqual(design.expected(role, 5)['mesh']['cells'], cells)
        for role in 'RD':
            self.assertNotIn('cells', design.expected(role, 5)['mesh'])
        self.assertEqual(set(design.OPEN), {'R', 'D', 'B'})

    def test_turbulence_values_stated_in_the_protocol(self):
        for role, k, omega in (('M', .00135, 6.7082039325), ('I', .0054, 13.4164), ('L', .00135, 3.3541)):
            physics = design.expected(role, 0)['physics']
            self.assertAlmostEqual(physics['k_m2_s2'], k, places=9)
            self.assertAlmostEqual(physics['omega_s_inv'], omega, places=4)

    def test_wake_step_follows_the_wake_count(self):
        self.assertAlmostEqual(design.expected('C', 0)['mesh']['wake_step_m'], .0008/1.5)
        self.assertAlmostEqual(design.expected('H', 0)['mesh']['first_m'], .0012, places=12)


class SpecTests(unittest.TestCase):
    def spec(self, role='M', angle=5):
        return dict(role=role, angle_deg=angle, **design.expected(role, angle))

    def test_expected_specs_pass(self):
        for role in 'CMFHIL':
            for angle in (0, 5):
                design.check_spec(self.spec(role, angle), role, angle)

    def test_any_other_control_is_refused(self):
        for group, key, value in (('physics', 'intensity', .002), ('physics', 'speed_m_s', 31),
                                  ('mesh', 'radius_m', 40.), ('mesh', 'surface', 161),
                                  ('numerics', 'iterations', 4000), ('axes', 'liftDir', [0., 1., 0.]),
                                  ('axes', 'pitch_axis', [0., 0., 1.])):
            spec = self.spec()
            spec[group][key] = value
            with self.subTest(key=key), self.assertRaisesRegex(Withheld, f'{group}.{key}'):
                design.check_spec(spec, 'M', 5)
        with self.assertRaisesRegex(Withheld, 'role'):
            design.check_spec(self.spec('H'), 'M', 5)


class ManifestTests(unittest.TestCase):
    """Which files may differ from the published inputs."""

    def test_reference_must_equal_the_baseline(self):
        for angle in (0, 5):
            design.check_manifest(BASELINE[f'aoa{angle}'], 'M', angle, BASELINE)
        with self.assertRaisesRegex(Withheld, '0/U'):
            design.check_manifest(BASELINE['aoa0'], 'M', 5, BASELINE)

    def changed(self, *names, role):
        files = dict(BASELINE['aoa5'], **{n: 'b'*64 for n in names})
        design.check_manifest(files, role, 5, BASELINE)

    def test_allowlist_per_factor(self):
        mesh = ['system/blockMeshDict']+[f'constant/polyMesh/{n}' for n in design.MESH_FILES]
        for role, names in dict(C=mesh, F=mesh, H=mesh, R=mesh, D=mesh, B=['0/U', '0/k', '0/omega'],
                                I=['0/k', '0/omega'], L=['0/omega']).items():
            with self.subTest(role=role):
                self.changed(*names, role=role)
                for extra in ('system/fvSchemes', 'system/controlDict', '0/p', 'proposal.json'):
                    with self.assertRaisesRegex(Withheld, extra):
                        self.changed(*names, extra, role=role)

    def test_a_control_may_not_change_the_mesh(self):
        with self.assertRaisesRegex(Withheld, 'constant/polyMesh/points'):
            self.changed('0/k', '0/omega', 'constant/polyMesh/points', role='I')
        with self.assertRaisesRegex(Withheld, '0/k'):
            self.changed('0/omega', '0/k', role='L')

    def test_a_declared_change_must_exist(self):
        with self.assertRaisesRegex(Withheld, 'unchanged: 0/omega'):
            self.changed('0/k', role='I')

    def test_added_and_missing_files(self):
        for files in (dict(BASELINE['aoa5'], extra='b'*64),
                      {k: v for k, v in BASELINE['aoa5'].items() if k != '0/p'}):
            with self.assertRaises(Withheld):
                design.check_manifest(files, 'I', 5, BASELINE)


class ContentTests(unittest.TestCase):
    """Drift inside a file that is allowed to change."""

    def test_rendered_reference_matches_the_published_hashes(self):
        for angle in (0, 5):
            for name, text in text_inputs(angle).items():
                self.assertEqual(hashlib.sha256(text.encode()).hexdigest(), BASELINE[f'aoa{angle}'][name], name)

    def intensity(self):
        files = text_inputs()
        return {'0/k': files['0/k'].replace('0.00135', '0.0054'),
                '0/omega': files['0/omega'].replace('6.7082039325', '13.416407865')}

    def test_exact_values_pass(self):
        for name, text in self.intensity().items():
            design.check_content(name, text, 'I', 5)
        design.check_content('0/omega', text_inputs()['0/omega'].replace('6.7082039325', '3.35410196625'), 'L', 5)

    def test_partial_wrong_or_additional_changes_fail(self):
        good = self.intensity()['0/k']
        for bad in (good.replace('0.0054', '0.0055'), good.replace('0.0054', '0.00135', 1),
                    good.replace('kqRWallFunction', 'fixedValue'), good+'\n', good.replace('zeroGradient', 'inletOutlet')):
            with self.assertRaisesRegex(Withheld, '0/k'):
                design.check_content('0/k', bad, 'I', 5)

    def test_outlet_return_changes_only_the_outlet(self):
        for name, value in (('0/k', '0.00135'), ('0/omega', '6.7082039325'),
                            ('0/U', '(29.8858409427524 2.61467228242975 0)')):
            text = text_inputs()[name]
            good = text.replace('outlet { type zeroGradient; }',
                                f'outlet {{ type inletOutlet; inletValue uniform {value}; value uniform {value}; }}')
            design.check_content(name, good, 'B', 5)
            for bad in (text, good.replace(f'inletValue uniform {value}', 'inletValue uniform 0'),
                        good.replace('farfield { type freestream;', 'farfield { type inletOutlet;')):
                with self.subTest(name=name), self.assertRaisesRegex(Withheld, name):
                    design.check_content(name, bad, 'B', 5)


if __name__ == '__main__':
    unittest.main()
