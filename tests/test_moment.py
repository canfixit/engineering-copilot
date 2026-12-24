# SPDX-License-Identifier: Apache-2.0
"""Pressure moment integration and the two sign conventions."""
import json
from pathlib import Path
import unittest

from postprocessing import plots
from simulation import parameters
from validation import moment, pressure
from validation.convergence import Withheld

BASELINE = Path(__file__).parents[1]/'results/baseline'
OPENFOAM_CM_PRESSURE = 0.00334727872967      # 5 degrees, as logged by the solver
POSITIVE_Z_CM_PRESSURE = -0.003347278729665  # 5 degrees, independent integration


def face(side, x, cp, dx=.1, y=0., dy=0.):
    return dict(side=side, xc=x, y=y, Cp=cp, dx=dx, dy=dy)


class SignTests(unittest.TestCase):
    """Hand-checkable loads on a flat plate."""

    def test_suction_behind_the_centre_is_nose_down(self):
        # Lift of 0.1 acting 0.5 behind the centre: anticlockwise, positive about +Z.
        self.assertAlmostEqual(moment.moment_z([face('upper', .75, -1)]), .05)

    def test_suction_ahead_of_the_centre_is_nose_up(self):
        self.assertAlmostEqual(moment.moment_z([face('upper', .05, -1)]), -.02)

    def test_load_at_the_centre_has_no_moment(self):
        self.assertAlmostEqual(moment.moment_z([face('upper', .25, -1)]), 0)

    def test_streamwise_force_uses_its_height(self):
        # Pressure on an upper face rising downstream pushes +x at y = 0.1.
        self.assertAlmostEqual(moment.moment_z([face('upper', .25, 1, dx=0., y=.1, dy=.2)]), -.02)

    def test_uniform_pressure_on_the_closed_section(self):
        rows = plots.read_csv(BASELINE/'data/wall-0.csv')
        rows = [dict(r, Cp=1.) for r in pressure.with_face_vectors(rows)]
        self.assertAlmostEqual(moment.moment_z(rows), 0, places=12)


class ConventionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.published = json.loads((BASELINE/'summaries/moment.json').read_text())

    def test_openfoam_axis_is_minus_z(self):
        for angle, record in zip(parameters.ANGLES, self.published):
            plan = parameters.propose(angle)
            axis = moment.openfoam_pitch_axis(plan['liftDir'], plan['dragDir'])
            for actual, expected, logged in zip(axis, (0, 0, -1), record['openfoam']['axis']):
                self.assertAlmostEqual(actual, expected)
                self.assertAlmostEqual(actual, logged)

    def test_published_moments_reproduce_from_wall_data(self):
        for record in self.published:
            rows = pressure.with_face_vectors(plots.read_csv(BASELINE/f"data/wall-{record['angle']}.csv"))
            result = moment.report(rows, record['angle'], record['openfoam'])
            self.assertTrue(result['agrees'])
            self.assertAlmostEqual(result['independent']['Cm_z_pressure'],
                                   record['independent']['Cm_z_pressure'], places=10)

    def test_five_degree_values_keep_their_own_signs(self):
        record = self.published[1]
        self.assertEqual(record['openfoam']['CmPitch_pressure'], OPENFOAM_CM_PRESSURE)
        self.assertAlmostEqual(record['independent']['Cm_z_pressure'], POSITIVE_Z_CM_PRESSURE, places=12)

    def test_wrong_axis_is_detected(self):
        rows = pressure.with_face_vectors(plots.read_csv(BASELINE/'data/wall-5.csv'))
        reported = dict(self.published[1]['openfoam'], axis=[0., 0., 1.])
        self.assertFalse(moment.report(rows, 5, reported)['agrees'])
        self.assertRaises(Withheld, moment.report, rows, 5, dict(reported, axis=[0., 1., 0.]))

    def test_log_parsing(self):
        log = '        CmPitch       : 0.0034\t(pressure: 0.0033\tviscous: 0.0001)\n'
        header = '# pitchAxis         : (0.0e+00 0.0e+00 -1.0e+00)\n'
        self.assertEqual(moment.read_reported(log, header),
                         dict(axis=[0, 0, -1], CmPitch=.0034, CmPitch_pressure=.0033, CmPitch_viscous=.0001))
        self.assertRaises(Withheld, moment.read_reported, log, '')


if __name__ == '__main__':
    unittest.main()
