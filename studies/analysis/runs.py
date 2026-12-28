# SPDX-License-Identifier: Apache-2.0
"""Recheck one run from its raw files, with the limits and readers in src/."""
import functools
import json
import math
from pathlib import Path
import re

from meshing import polymesh
from postprocessing import plots
from simulation import case_files, parameters
from validation import convergence, moment, pressure, release
from validation.convergence import check

from studies.analysis import design, meshes, wall

CELL_FIELDS = ('U', 'p', 'k', 'omega', 'nut')
HISTORY = ('iteration', *convergence.RESIDUALS, 'Cl', 'Cl_pressure', 'Cd', 'Cd_pressure')
TIMES = (500, 1000, 1500, parameters.ITERATIONS)
DERIVED = ('convergence.svg', 'history.csv', 'surface.svg', 'wall.csv')
COEFFICIENTS = 'postProcessing/coefficients/0/coefficient.dat'
WALL_HISTORY = 'postProcessing/wallResolution/0/yPlus.dat'
ASSESSMENT = Path(__file__).resolve().parents[2]/'results/baseline/summaries/assessment.json'
TUPLE = r'\(([^()]*)\)'
WRITTEN = 1e-9  # relative, two prints of one number with at least 12 digits


def sources(angle, run, derived):
    """The files each derived file is made from. provenance.json must list exactly these."""
    log, final = f'{run}/raw/simpleFoam.log', f'{run}/raw/aoa{angle}/{TIMES[-1]}'
    mesh = [f'{run}/inputs/constant/polyMesh/{name}' for name in design.MESH_FILES]
    return {'history.csv': [f'{run}/raw/exit.json', log], 'wall.csv': [log, f'{final}/p', f'{final}/yPlus', *mesh],
            'convergence.svg': [f'{derived}/history.csv'], 'surface.svg': [f'{derived}/wall.csv']}


def read_history(raw, angle):
    """Rows and the accepted summary. Exit code, log, length and limits are those in src/."""
    log = convergence.read_run(raw)
    rows = convergence.parse_history(log)
    return log, rows, convergence.assess(rows, log, angle)


@functools.cache
def dimensions(name):
    """As in the case template. y+ is written by a function object and has none."""
    if name == 'yPlus':
        return [0.]*7
    text = polymesh.body(case_files.TEMPLATE/'0'/name)
    return [float(x) for x in re.search(r'dimensions\s*\[([^]]*)\]', text)[1].split()]


def read_field(path, cells):
    """All internal values, flat. A field has the class, name, time, dimensions and size it should."""
    label, vector = f'{path.parent.name}/{path.name}', path.name == 'U'
    kind, size = ('Vector', 3) if vector else ('Scalar', 1)
    text = path.read_text()
    head = re.search(r'FoamFile\s*\{([^}]*)\}', text)
    found = dict(re.findall(r'(\w+)\s+"?([^";]+)"?\s*;', head[1])) if head else {}
    check((found.get('class'), found.get('object'), found.get('location')) ==
          (f'vol{kind}Field', path.name, path.parent.name), f'{label} has another class, name or time')
    before, after = polymesh.body(path).split('internalField', 1)
    units = re.search(r'dimensions\s*\[([^]]*)\]', before)
    check(units and [float(x) for x in units[1].split()] == dimensions(path.name), f'{label} has other dimensions')
    entry, boundary = after.split(';', 1)
    check(not re.search(r'(?i)(?<![\w.])[-+]?(nan|inf(inity)?)\b', entry+boundary), f'{label} has a non-finite value')
    single = re.fullmatch(r'\s*uniform\s+(\S.*?)\s*', entry, re.S)
    listed = re.fullmatch(rf'\s*nonuniform\s+List<{kind.lower()}>\s*(\d+)\s*\((.*)\)\s*', entry, re.S)
    count, body = (1, single[1]) if single else (int(listed[1]), listed[2]) if listed else (0, '')
    if vector:
        rows = [row.split() for row in re.findall(TUPLE, body)]
        whole = not re.sub(TUPLE, '', body).strip() and all(len(row) == size for row in rows)
        numbers = [x for row in rows for x in row] if whole else []
    else:
        numbers = body.split()
    try:
        values = [float(x) for x in numbers]
    except ValueError:
        values = []
    check(len(values) == count*size > 0 and (single or count == cells), f'{label} is not one {kind.lower()} per cell')
    check(all(map(math.isfinite, values)), f'{label} has a non-finite value')
    return values*cells if single else values


def check_fields(case, cells, wall_faces):
    """Every field at every write. Successive writes must differ, or one of them may be a copy."""
    for name in (*CELL_FIELDS, 'yPlus'):
        before = None
        for time in TIMES:
            path = case/str(time)/name
            check(path.is_file(), f'Field {time}/{name} is missing')
            values = read_field(path, cells)
            if name == 'yPlus':
                try:
                    covered = len(wall.read_yplus(path)) == wall_faces
                except polymesh.FoamFormatError:
                    covered = False
                check(covered, f'{time}/{name} does not cover the wall')
            else:
                check(values != before, f'{name} did not change between {time-TIMES[0]} and {time}')
            before = values


def read_columns(path, names, times, patch=None):
    """Header entries and the numbers of the named columns. The rows are those of `times`, in order.

    With `patch`, every row must also be for that patch.
    """
    lines = path.read_text().splitlines()
    header = [line[1:] for line in lines if line.startswith('#')]
    rows = [line.split() for line in lines if not line.startswith('#')]
    columns = header[-1].split() if header else []
    wrong = f'{path.name} does not have one finite row per '+('field write' if times is TIMES else 'iteration')
    check(set(names) <= set(columns) and len(rows) == len(times) and
          all(len(row) == len(columns) for row in rows), wrong)
    check(patch is None or 'patch' in columns and {row[columns.index('patch')] for row in rows} == {patch},
          f'{path.name} names another patch than {patch}')
    where = [columns.index(name) for name in names]
    try:
        table = [[float(row[i]) for i in where] for row in rows]
        check([float(row[0]) for row in rows] == list(times), wrong)
    except ValueError:
        check(False, wrong)
    check(all(map(math.isfinite, (x for row in table for x in row))), wrong)
    entries = dict(re.fullmatch(r'\s*(\w+)\s*:\s*(.*?)\s*', line).groups() for line in header if ':' in line)
    return entries, table


def _agree(a, b):
    return len(a) == len(b) and all(math.isclose(x, y, rel_tol=WRITTEN, abs_tol=1e-12) for x, y in zip(a, b))


def check_coefficients(case, log, steps, angle):
    """Reference values, axes and every row of coefficient.dat, against the plan and the log."""
    path, plan = case/COEFFICIENTS, parameters.propose(angle)
    entries, table = read_columns(path, ('Cd', 'Cl', 'CmPitch'), range(1, parameters.ITERATIONS+1))
    for key, target in dict(dragDir=plan['dragDir'], liftDir=plan['liftDir'], pitchAxis=[0., 0., -1.],
                            CofR=[*moment.CENTRE, 0.], magUInf=[parameters.SPEED], lRef=[parameters.CHORD],
                            Aref=[parameters.AREA]).items():
        text = entries.get(key, '')
        vector = re.fullmatch(r'\(([^()]*)\)', text)
        values = [float(x) for x in (vector[1] if vector and len(target) == 3 else text).split()]
        check(len(values) == len(target) and all(abs(a-b) < 1e-9 for a, b in zip(values, target)),
              f'{path.name} states another {key}')
    pitch = [float(x) for x in re.findall(r'^\s*CmPitch\s*:\s*(\S+)', log, re.M)]
    for i, (key, logged) in enumerate(dict(Cd=[r['Cd'] for r in steps], Cl=[r['Cl'] for r in steps],
                                           CmPitch=pitch).items()):
        check(_agree([row[i] for row in table], logged), f'{path.name} differs from the log in {key}')


def check_wall_history(case, log):
    """The y+ record of the wall at every field write, against the log and the wall values of that write."""
    path = case/WALL_HISTORY
    _, table = read_columns(path, ('min', 'max', 'average'), TIMES, patch='airfoil')
    # The log prints this line after the iteration that it belongs to.
    logged = [(part.split(None, 1)[0], list(map(float, m))) for part in re.split(r'^Time = ', log, flags=re.M)
              for m in re.findall(r'patch airfoil y\+ : min = (\S+), max = (\S+), average = (\S+)', part)]
    check([time for time, _ in logged] == list(map(str, TIMES)) and
          all(_agree(row, stats) for row, (_, stats) in zip(table, logged)), f'{path.name} differs from the log')
    for time, row in zip(TIMES, table):
        check(wall.has_statistics(wall.read_yplus(case/str(time)/'yPlus'), row),
              f'{time}/yPlus differs from the wall statistics')


def check_loads(case, log, final, rows, angle):
    """Pressure force and moment integrated here, against the solver's report."""
    for key, value in pressure.coefficients(rows, angle).items():
        check(abs(value-final[key+'_pressure']) < pressure.TOLERANCE, f'The integrated pressure {key} differs')
    check(read_moment(case, log, rows, angle)['agrees'], 'The integrated pressure moment differs')


def read_moment(case, log, rows, angle):
    return moment.report(rows, angle, moment.read_reported(log, (case/COEFFICIENTS).read_text()))


def regression_failures(angle, final, summary, rows, reported):
    """Names of the checks of validation.release that a repeated baseline run does not meet."""
    published = {s['angle']: s for s in json.loads(ASSESSMENT.read_text())}[angle]
    fresh = dict(final=final, metrics=summary['metrics'], wall_stats=summary['wall_stats'],
                 pressure_integral=pressure.coefficients(rows, angle),
                 sides={side: dict(Cp_min=wall.peak(rows, side)['Cp']) for side in wall.SIDES})
    return [i['name'] for i in release.regression(published, fresh, reported) if not i['passed']]


def check_regression(run, angle, spec):
    """Only for a run whose inputs are byte for byte those of the archived baseline."""
    case = run/f'raw/aoa{angle}'
    log, steps, summary = read_history(run/'raw', angle)
    rows = wall.read_fields(meshes.Mesh(run/'inputs/constant/polyMesh'), case/str(TIMES[-1]), angle, spec,
                            summary['wall_stats'])
    failed = regression_failures(angle, steps[-1], summary, rows, read_moment(case, log, rows, angle))
    check(not failed, f'Same inputs as the archived baseline, other results: {", ".join(failed)}')


def check_continuity(log):
    check(release.continuity(log) <= release.CONTINUITY, 'The continuity error is too large')


def check_symmetry(case, mesh, final, spec):
    """At 0 degrees lift vanishes and the fields mirror about the chord line."""
    check(abs(final['Cl']) <= release.CL, 'Lift at 0 degrees is not zero')
    path = case/str(TIMES[-1])
    p = polymesh.scalars(polymesh.body(path/'p').split('internalField', 1)[1].split(';', 1)[0])
    errors = release.symmetry(meshes.cell_corners(mesh, spec['cells']), p, release.read_vectors(path/'U'))
    check(max(errors) <= release.SYMMETRY, 'The fields at 0 degrees are not symmetric')


def check_derived(folder, angle, history, rows):
    """The stored tables and figures must be the ones this code produces."""
    found = {p.name for p in folder.iterdir()}
    odd = sorted(found ^ set(DERIVED))
    check(not odd, f'Derived files are missing or not in the contract: {", ".join(odd)}')
    for name, columns, figure, draw, expected in (
            ('history.csv', HISTORY, 'convergence.svg', plots.convergence, history),
            ('wall.csv', wall.COLUMNS, 'surface.svg', plots.surface, rows)):
        if expected is not None:
            check(wall.read_csv(folder/name, columns) == [{k: r[k] for k in columns} for r in expected],
                  f'{name} differs from the raw output')
            check((folder/figure).read_text() == draw({angle: expected}), f'{figure} is not the plot of {name}')
