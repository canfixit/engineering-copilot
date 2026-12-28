# SPDX-License-Identifier: Apache-2.0
"""Regenerated inputs, against the published baseline and literals taken from the protocol."""
import hashlib
import json
import math
from pathlib import Path
import unittest

from geometry.naca0012 import half_thickness
from studies.analysis import design, inputs
from validation.convergence import Withheld

BASELINE = json.loads((Path(__file__).parents[3]/'results/baseline/provenance/input-manifest.json').read_text())
# The same pins as in studies/mesh/tests/test_designs.py, where another generator has to meet them.
DICTIONARIES = dict(C='cfc18f078314b853e77ff553220805d3770de2a4577713fb8debc6a1004c4d6c',
                    F='044c4fdeeec6325a7018f296e1c8d004df06a12dbbc6a91574769a1f37e6cccb',
                    H='b5d10bce6a23728d3ee43447fea59988ec5ed25911497c4d7351f3f95603898e')
RETURN = 'outlet {{ type inletOutlet; inletValue uniform {0}; value uniform {0}; }}'


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


class CaseFileTests(unittest.TestCase):
    def test_rendered_reference_matches_the_published_hashes(self):
        for angle in (0, 5):
            for name in ('0/U', '0/k', '0/omega', '0/p', '0/nut', 'system/controlDict', 'proposal.json'):
                self.assertEqual(sha(inputs.reference_text(name, angle)), BASELINE[f'aoa{angle}'][name], name)

    def changed(self, role, **replaced):
        """The published manifest at 5 degrees, with files whose old literal became a new one."""
        texts = {f'0/{name}': inputs.reference_text(f'0/{name}', 5).replace(*pair) for name, pair in replaced.items()}
        inputs.check_rendered(BASELINE['aoa5'] | {k: sha(v) for k, v in texts.items()}, role, 5)

    def test_exact_values_pass(self):
        self.changed('I', k=('0.00135', '0.0054'), omega=('6.7082039325', '13.416407865'))
        self.changed('L', omega=('6.7082039325', '3.35410196625'))
        zero = 'outlet { type zeroGradient; }'
        self.changed('B', U=(zero, RETURN.format('(29.8858409427524 2.61467228242975 0)')),
                     k=(zero, RETURN.format('0.00135')), omega=(zero, RETURN.format('6.7082039325')))

    def test_a_close_value_is_not_the_exact_text(self):
        # 6e-11 away, relatively. A numeric comparison with a tolerance of 1e-9 would accept it.
        for old, new in (('6.7082039325', '13.4164078658'), ('6.7082039325', '13.4164078650'),
                         ('uniform 6.7082039325', 'uniform  13.416407865')):
            with self.subTest(new=new), self.assertRaisesRegex(Withheld, '0/omega differs'):
                self.changed('I', k=('0.00135', '0.0054'), omega=(old, new))

    def test_other_changes_in_an_allowed_file(self):
        for old, new in (('0.00135', '0.0055'), ('kqRWallFunction', 'fixedValue'), ('zeroGradient', 'inletOutlet')):
            with self.subTest(new=new), self.assertRaisesRegex(Withheld, '0/k'):
                self.changed('I', k=(old, new), omega=('6.7082039325', '13.416407865'))


class GridTests(unittest.TestCase):
    def test_dictionaries(self):
        for angle in ('aoa0', 'aoa5'):
            self.assertEqual(sha(inputs.dictionary('M')), BASELINE[angle]['system/blockMeshDict'])
        self.assertEqual({g: sha(inputs.dictionary(g)) for g in DICTIONARIES}, DICTIONARIES)

    def test_one_changed_grading_entry_is_refused(self):
        """The points can stay as they were, so only the regenerated text shows this."""
        text = inputs.dictionary('C')
        start = text.index('edgeGrading (1 1 1 1 ')+len('edgeGrading (1 1 1 1 ')
        changed = text[:start]+'9'+text[start+1:]
        self.assertNotEqual(changed, text)
        inputs.check_rendered({'system/blockMeshDict': sha(text)}, 'C', 5)
        with self.assertRaisesRegex(Withheld, 'blockMeshDict differs'):
            inputs.check_rendered({'system/blockMeshDict': sha(changed)}, 'C', 5)

    def test_points(self):
        for grid, (surface, wake, radial) in dict(C=(120, 150, 84), M=(160, 200, 112), F=(220, 275, 154),
                                                  H=(160, 200, 112)).items():
            found = inputs.points(grid)
            self.assertEqual({len(found), *(len(line) for line in found)}, {surface+wake+1, radial+1})
            leading, trailing, first_wake, outlet = (found[i] for i in (0, surface, surface+1, -1))
            height = .0012 if grid == 'H' else .0015
            for line, x, y in ((leading, -20, 0), (trailing, 1, 20), (outlet, 31, 20)):
                self.assertAlmostEqual(math.dist(line[-1], (x, y)), 0, delta=1e-12)
            for line in (leading, trailing):
                self.assertAlmostEqual(math.dist(line[0], line[1]), height, delta=1e-12)
            self.assertAlmostEqual(first_wake[0][0]-1, .0004*200/wake, delta=1e-12)
            # 1.5 mm + 1.6 mm per metre of wake, on the vertical outlet line. H keeps it.
            self.assertAlmostEqual(outlet[1][1], .0495, delta=1e-12)
            for x, y in (line[0] for line in found[1:surface]):
                self.assertAlmostEqual(y, half_thickness(x), delta=1e-12)

    def test_height_control_keeps_the_far_wake(self):
        m, h = inputs.points('M'), inputs.points('H')
        same = [a == b for a, b in zip(m, h)]
        first = next(i for i, line in enumerate(m) if line[0][0] >= 2)
        self.assertEqual((set(same[:first]), set(same[first:])), ({False}, {True}))

    def test_open_designs_are_not_generated(self):
        self.assertEqual({'R', 'D'} & design.COUNTS.keys(), set())
        inputs.check_rendered({}, 'R', 5)


if __name__ == '__main__':
    unittest.main()
