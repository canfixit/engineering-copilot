# SPDX-License-Identifier: Apache-2.0
"""Independent pressure-force integration from the mesh and pressure field.

Checks OpenFOAM's reported pressure force against a separate integration. It
is an internal consistency check, not a physical validation.
"""
import math
import re

from geometry.naca0012 import upper_wall
from meshing import polymesh
from meshing.cgrid import REVISED
from simulation.parameters import ITERATIONS, SPEED
from validation.convergence import check

TOLERANCE = 1e-5
LOW_YPLUS = 30
DYNAMIC_PRESSURE = SPEED**2/2  # kinematic, m^2/s^2


def coefficients(rows, angle):
    """Rotate the integrated body-axis pressure force into lift and drag."""
    fx = fy = 0.
    for r in rows:
        sign = 1 if r['side'] == 'upper' else -1
        fx += sign*r['Cp']*r['dy']
        fy -= sign*r['Cp']*r['dx']
    a = math.radians(angle)
    return dict(Cl=fy*math.cos(a)-fx*math.sin(a), Cd=fx*math.cos(a)+fy*math.sin(a))


def with_face_vectors(rows):
    """Add dx and dy to published wall rows, taken from the mesh geometry."""
    wall, result = upper_wall(), []
    for side, sign in (('upper', 1), ('lower', -1)):
        part = sorted((r for r in rows if r['side'] == side), key=lambda r: r['xc'])
        check(len(part) == len(wall)-1, 'Surface split failed')
        for r, (x0, y0), (x1, y1) in zip(part, wall, wall[1:]):
            check(abs(r['xc']-(x0+x1)/2) < 1e-9, 'Wall data do not match the geometry')
            result.append(dict(r, dx=x1-x0, dy=sign*(y1-y0)))
    return result


def read_wall(case, angle, stats):
    """Per-face Cp and y+ on the aerofoil at the final iteration."""
    mesh, final = case/'constant/polyMesh', case/str(ITERATIONS)
    start, count = polymesh.patch_range(mesh, 'airfoil')
    n = 2*REVISED.surface
    check(count == n, 'Wrong airfoil patch size')
    points, faces, owners = polymesh.points(mesh), polymesh.faces(mesh), polymesh.labels(mesh/'owner')
    pressure = polymesh.body(final/'p')
    check(bool(re.search(r'type\s+zeroGradient\s*;', polymesh.patch_entry(pressure, 'airfoil'))),
          'Expected zeroGradient pressure on wall')
    # zeroGradient gives each face the adjacent owner cell's kinematic pressure.
    p = polymesh.scalars(pressure.split('internalField', 1)[1].split(';', 1)[0])
    yplus = polymesh.scalars(polymesh.patch_entry(polymesh.body(final/'yPlus'), 'airfoil')
                             .split('value', 1)[1].split(';', 1)[0])
    check(len(p) == REVISED.cells and len(yplus) == n, 'Unexpected field size')
    for actual, target in zip((min(yplus), max(yplus), sum(yplus)/n), stats['wall_stats']):
        check(abs(actual-target) < 1e-5, 'Wall y+ differs from final log')
    rows = []
    for j, yp in enumerate(yplus):
        idx = start+j
        (x0, y0), (x1, y1) = sorted({points[k][:2] for k in faces[idx]})
        rows.append(dict(angle=angle, side='upper' if y0+y1 > 0 else 'lower', face=idx,
                         xc=(x0+x1)/2, y=(y0+y1)/2, Cp=p[owners[idx]]/DYNAMIC_PRESSURE,
                         yPlus=yp, ds=math.hypot(x1-x0, y1-y0), dx=x1-x0, dy=y1-y0))
    return rows


def assess(rows, angle, final):
    """Compare with the solver's pressure coefficients and summarise each side."""
    integral = coefficients(rows, angle)
    for key, value in integral.items():
        check(abs(value-final[key+'_pressure']) < TOLERANCE,
              f'Pressure integral mismatch at {angle} degrees: {key} {value} '
              f'vs {final[key+"_pressure"]}')
    sides = {}
    for side in ('upper', 'lower'):
        part = [r for r in rows if r['side'] == side]
        check(len(part) == REVISED.surface, 'Surface split failed')
        peak = min(part, key=lambda r: r['Cp'])
        low = [r for r in part if r['yPlus'] < LOW_YPLUS]
        sides[side] = dict(Cp_min=peak['Cp'], xc_at_min=peak['xc'], faces_below_30=len(low),
                           length_pct_below_30=100*sum(r['ds'] for r in low)/sum(r['ds'] for r in part))
    return dict(pressure_integral=integral, sides=sides)
