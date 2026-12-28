# SPDX-License-Identifier: Apache-2.0
"""The closed designs, against the published baseline and the numbers in docs/m12-protocol.md."""
from dataclasses import replace
import hashlib
import json
from pathlib import Path
import unittest

from studies.mesh import designs

# SHA-256 of each dictionary. studies/analysis/tests/test_inputs.py pins the same C, F and H for its own generator,
# so the two may not drift apart. This is not an approval of a design.
DICTIONARIES = dict(C='cfc18f078314b853e77ff553220805d3770de2a4577713fb8debc6a1004c4d6c',
                    F='044c4fdeeec6325a7018f296e1c8d004df06a12dbbc6a91574769a1f37e6cccb',
                    H='b5d10bce6a23728d3ee43447fea59988ec5ed25911497c4d7351f3f95603898e')
MANIFEST = Path('/app/results/baseline/provenance/input-manifest.json')


class DesignTests(unittest.TestCase):
    def test_medium_dictionary_is_the_solved_baseline(self):
        published = json.loads(MANIFEST.read_text())
        text = designs.dictionary(designs.design('M'))
        for case in ('aoa0', 'aoa5'):
            self.assertEqual(hashlib.sha256(text.encode()).hexdigest(), published[case]['system/blockMeshDict'])

    def test_dictionaries_are_the_pinned_ones(self):
        self.assertEqual({g: hashlib.sha256(designs.dictionary(designs.design(g)).encode()).hexdigest()
                          for g in DICTIONARIES}, DICTIONARIES)

    def test_counts_and_sizes(self):
        # Matrix of docs/m12-protocol.md. The counts of R and D follow from 16 layers and 18 strips.
        expected = dict(M=(160, 200, 112, 80640, 20, 30, .0015, .0004),
                        C=(120, 150, 84, 45360, 20, 30, .0015, .0004*200/150),
                        F=(220, 275, 154, 152460, 20, 30, .0015, .0004*200/275),
                        H=(160, 200, 112, 80640, 20, 30, .0012, .0004),
                        R=(160, 200, 128, 92160, 40, 30, .0015, .0004),
                        D=(160, 218, 112, 84672, 20, 60, .0015, .0004))
        self.assertEqual(set(designs.DESIGNS), set(expected))
        for grid, values in expected.items():
            spec = designs.design(grid).spec()
            found = [spec[k] for k in ('surface', 'wake', 'radial', 'cells', 'radius_m', 'aft_m', 'first_m',
                                       'wake_step_m')]
            for a, b in zip(found, values, strict=True):
                self.assertAlmostEqual(a, b, delta=1e-15, msg=grid)
            self.assertEqual((spec['wall_faces'], spec['arc_shape']), (2*values[0], .32))

    def test_only_declared_factors_change(self):
        found = {grid: set(designs.changed(designs.design(grid))) for grid in designs.DESIGNS}
        refined = {'surface', 'wake', 'radial', 'cells', 'wall_faces', 'wake_step_m'}
        self.assertEqual(found, dict(M=set(), C=refined, F=refined, H={'first_m'},
                                     R={'radius_m', 'radial', 'cells'}, D={'aft_m', 'wake', 'cells'}))

    def test_undeclared_change_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'changes'):
            designs.changed(replace(designs.design('H'), radial=113))

    def test_only_the_named_designs_exist(self):
        for grid in ('X', 'm', '', 'original', '../M'):
            with self.assertRaisesRegex(ValueError, 'Unknown grid'):
                designs.design(grid)

    def test_height_change_fades_over_the_first_wake_chord(self):
        m, h = designs.design('M'), designs.design('H')
        for x, cut in ((0, .0003), (1, .0003), (1.5, .00015), (2, 0), (31, 0)):
            self.assertAlmostEqual(designs.first_height(m, x)-designs.first_height(h, x), cut, delta=1e-15)


if __name__ == '__main__':
    unittest.main()
