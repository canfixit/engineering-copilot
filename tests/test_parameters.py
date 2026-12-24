# SPDX-License-Identifier: Apache-2.0
import json
import math
from pathlib import Path
import re
import tempfile
import unittest

from simulation import case_files, parameters


class ParameterTests(unittest.TestCase):
    def test_reynolds_number(self):
        self.assertAlmostEqual(parameters.reynolds(), 2e6)

    def test_velocity_and_force_axes(self):
        for angle in parameters.ANGLES:
            plan = parameters.propose(angle)
            u, d, l = (plan[k] for k in ('U_m_s', 'dragDir', 'liftDir'))
            self.assertAlmostEqual(math.hypot(*u), 30)
            self.assertAlmostEqual(math.sumprod(u, l), 0)
            self.assertAlmostEqual(math.sumprod(u, d), 30)
            self.assertAlmostEqual(d[0]*l[1]-d[1]*l[0], 1)
            self.assertAlmostEqual(math.degrees(math.atan2(u[1], u[0])), angle)

    def test_invalid_parameters(self):
        for args in [(1,), (-5,), (5, 31), (0, 0), (False,), (True,), (float('nan'),), ('5',), (None,)]:
            with self.subTest(args=args):
                self.assertRaises(ValueError, parameters.propose, *args)

    def test_case_files(self):
        for angle in parameters.ANGLES:
            path = case_files.CASES/f'aoa{angle}/case.json'
            self.assertEqual(parameters.load_case(path), parameters.propose(angle))

    def test_invalid_case_files(self):
        good = dict(case='naca0012', angle_deg=5, speed_m_s=30, mesh='revised')
        for change in (dict(angle_deg=7), dict(speed_m_s=40), dict(mesh='original'), dict(extra=1)):
            with self.subTest(change=change), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp)/'case.json'
                path.write_text(json.dumps(good | change))
                self.assertRaises(ValueError, parameters.load_case, path)

    def test_template_uses_reference_quantities(self):
        control = (case_files.TEMPLATE/'system/controlDict').read_text()
        for key, value in dict(rhoInf=parameters.RHO, magUInf=parameters.SPEED, lRef=parameters.CHORD,
                               Aref=parameters.AREA, endTime=parameters.ITERATIONS).items():
            found = re.search(rf'(?m)^\s*{key}\s+(\S+);', control)
            self.assertEqual(float(found[1]), value, key)
        transport = (case_files.TEMPLATE/'constant/transportProperties').read_text()
        self.assertEqual(float(re.search(r'\]\s*(\S+);', transport)[1]), parameters.NU)


if __name__ == '__main__':
    unittest.main()
