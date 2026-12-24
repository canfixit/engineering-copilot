# SPDX-License-Identifier: Apache-2.0
"""Pressure pitching moment about the quarter chord, and its sign convention.

Two conventions are in use and are never mixed here:

* `Cm_z` is the mathematical moment about +Z, positive anticlockwise when x
  points downstream and y points up. Positive is nose down.
* `CmPitch` is OpenFOAM's value. v1912 ignores the `pitchAxis` entry and
  projects onto e2 = liftDir x dragDir, which is -Z for these cases. Positive
  is nose up, the usual aerodynamic convention.
"""
import re

from validation.convergence import check
from validation.pressure import TOLERANCE

CENTRE = (.25, 0.)


def moment_z(rows, centre=CENTRE):
    """Mathematical pressure moment coefficient about +Z."""
    total = 0.
    for r in rows:
        sign = 1 if r['side'] == 'upper' else -1
        fx, fy = sign*r['Cp']*r['dy'], -sign*r['Cp']*r['dx']
        total += (r['xc']-centre[0])*fy-(r['y']-centre[1])*fx
    return total


def openfoam_pitch_axis(lift, drag):
    """e2 of the coefficient system in v1912, whatever pitchAxis says."""
    (a, b, c), (d, e, f) = lift, drag
    return (b*f-c*e, c*d-a*f, a*e-b*d)


def read_reported(log, coefficient_file):
    """Final CmPitch from the log, with the axis stated in the coefficient file."""
    values = re.findall(r'^\s*CmPitch\s*:\s*(\S+)\s+\(pressure:\s*(\S+)\s+viscous:\s*([^\s)]+)', log, re.M)
    axis = re.search(r'^# pitchAxis\s*:\s*\(([^)]+)\)', coefficient_file, re.M)
    check(bool(values) and axis is not None, 'Missing CmPitch or its reported axis')
    total, pressure, viscous = map(float, values[-1])
    return dict(axis=[float(x) for x in axis[1].split()], CmPitch=total,
                CmPitch_pressure=pressure, CmPitch_viscous=viscous)


def report(rows, angle, reported):
    """Compare on OpenFOAM's own axis. Neither source value is altered."""
    axis = reported['axis']
    check(abs(abs(axis[2])-1) < 1e-9 and max(map(abs, axis[:2])) < 1e-9, 'Pitch axis is not along Z')
    cm_z = moment_z(rows)
    difference = axis[2]*cm_z-reported['CmPitch_pressure']
    return dict(angle=angle, centre=[*CENTRE, 0.], openfoam=reported,
                independent=dict(axis=[0., 0., 1.], Cm_z_pressure=cm_z),
                difference_on_openfoam_axis=difference, agrees=abs(difference) < TOLERANCE)
