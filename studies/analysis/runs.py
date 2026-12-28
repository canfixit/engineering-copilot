# SPDX-License-Identifier: Apache-2.0
"""Recheck one run from its raw files, with the limits and readers in src/."""
import math
import re

from meshing import polymesh
from simulation import parameters
from validation import convergence, moment, pressure, release
from validation.convergence import check

from studies.analysis import meshes, wall

CELL_FIELDS = ('U', 'p', 'k', 'omega', 'nut')
HISTORY = ('iteration', *convergence.RESIDUALS, 'Cl', 'Cl_pressure', 'Cd', 'Cd_pressure')
TIMES = (500, 1000, 1500, parameters.ITERATIONS)
DERIVED = ('convergence.svg', 'history.csv', 'surface.svg', 'wall.csv')


def read_history(raw, angle):
    """Rows and the accepted summary. Exit code, log, length and limits are those in src/."""
    log = convergence.read_run(raw)
    rows = convergence.parse_history(log)
    return log, rows, convergence.assess(rows, log, angle)


def check_field(path, cells):
    """One value per cell, all finite. OpenFOAM writes a constant field as `uniform`."""
    text = polymesh.body(path).split('internalField', 1)[1].split(';', 1)[0]
    if re.match(r'\s*nonuniform\b', text):
        count, text = polymesh.list_data(text)
        entries = text.count('(') if path.name == 'U' else len(text.split())
        check(count == cells == entries, f'{path.parent.name}/{path.name} does not cover the mesh')
    else:
        text = text.replace('uniform', ' ')
    check(all(map(math.isfinite, map(float, text.replace('(', ' ').replace(')', ' ').split()))),
          f'{path.parent.name}/{path.name} has a non-finite value')


def check_fields(case, cells):
    for time in TIMES:
        for name in CELL_FIELDS:
            check((case/str(time)/name).is_file(), f'Field {time}/{name} is missing')
    for name in CELL_FIELDS:
        check_field(case/str(TIMES[-1])/name, cells)


def check_loads(case, log, final, rows, angle):
    """Pressure force and moment integrated here, against the solver's report."""
    for key, value in pressure.coefficients(rows, angle).items():
        check(abs(value-final[key+'_pressure']) < pressure.TOLERANCE, f'The integrated pressure {key} differs')
    text = (case/'postProcessing/coefficients/0/coefficient.dat').read_text()
    reported = moment.read_reported(log, text)
    check(reported['axis'] == [0., 0., -1.], 'The pitch axis is not the expected -Z')
    check(moment.report(rows, angle, reported)['agrees'], 'The integrated pressure moment differs')
    check(release.axes_match(case, angle), 'The force axes do not match the flow direction')


def check_continuity(log):
    check(release.continuity(log) <= release.CONTINUITY, 'The continuity error is too large')


def check_symmetry(case, mesh, final, spec):
    """At 0 degrees lift vanishes and the fields mirror about the chord line."""
    check(abs(final['Cl']) <= release.CL, 'Lift at 0 degrees is not zero')
    path = case/str(TIMES[-1])
    p = polymesh.scalars(polymesh.body(path/'p').split('internalField', 1)[1].split(';', 1)[0])
    errors = release.symmetry(meshes.cell_corners(mesh, spec['cells']), p, release.read_vectors(path/'U'))
    check(max(errors) <= release.SYMMETRY, 'The fields at 0 degrees are not symmetric')


def check_derived(folder, history, rows):
    """The stored tables must be the ones this reader produces."""
    missing = [n for n in DERIVED if not (folder/n).is_file()]
    check(not missing, f'Derived files are missing: {", ".join(missing)}')
    for name, columns, expected in (('history.csv', HISTORY, history), ('wall.csv', wall.COLUMNS, rows)):
        if expected is not None:
            check(wall.read_csv(folder/name, columns) == [{k: r[k] for k in columns} for r in expected],
                  f'{name} differs from the raw output')
