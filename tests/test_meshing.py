# SPDX-License-Identifier: Apache-2.0
import json
from pathlib import Path
import unittest

from meshing.cgrid import ORIGINAL, RADIUS, REVISED, first_height, patch_faces, radial_expansion, stations
from meshing.quality import parse_check_mesh

SUMMARY = Path(__file__).parents[1]/'results/baseline/summaries/mesh-quality.json'


class MeshTests(unittest.TestCase):
    def test_cell_and_patch_counts(self):
        self.assertEqual((ORIGINAL.cells, REVISED.cells), (49152, 80640))
        self.assertEqual(patch_faces(REVISED),
                         dict(airfoil=320, farfield=720, outlet=224, frontBack=161280))

    def test_stations_reach_outlet_corner(self):
        for variant in (ORIGINAL, REVISED):
            lines = list(stations(variant))
            self.assertEqual(len(lines), variant.surface+variant.wake+1)
            self.assertEqual(lines[-1], ((31., 0.), (31., 20.)))

    def test_first_layer_height(self):
        for x, _ in (line[0] for line in stations(REVISED)):
            q = radial_expansion(REVISED, x)**(1/(REVISED.radial-1))
            height = RADIUS/sum(q**i for i in range(REVISED.radial))
            self.assertAlmostEqual(height, first_height(REVISED, x), delta=1e-10)

    def test_check_mesh_parsing(self):
        good = ("    cells:            80640\n    Max aspect ratio = 23.8610047899 OK.\n"
                "    Cell determinant (wellposedness) : minimum: 0.00190177608006 average: 0.19\n\nMesh OK.\n")
        bad = ("    cells:            49152\n ***High aspect ratio cells found, Max aspect ratio: "
               "287608.73184, number of cells 2536\n ***Cells with small determinant (< 0.001) found, "
               "number of cells: 10064\n\nFailed 2 mesh checks.\n")
        published = json.loads(SUMMARY.read_text())
        for report, name in ((good, 'revised'), (bad, 'original')):
            result = parse_check_mesh(report)
            for key in ('cells', 'passed', 'failed_checks', 'max_aspect_ratio', 'small_determinant_cells'):
                self.assertEqual(result[key], published[name][key], (name, key))


if __name__ == '__main__':
    unittest.main()
