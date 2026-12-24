# SPDX-License-Identifier: Apache-2.0
"""Compare a fresh pair of runs with the archived baseline.

These are numerical regression tolerances for an identical configuration. They
are not engineering accuracy or experimental validation criteria. Read-only on
the runs, their assessment and the baseline.
"""
import argparse
import datetime
import json
import math
from pathlib import Path
import re
import sys

from meshing import polymesh
from meshing.cgrid import REVISED
from simulation import parameters
from validation import convergence
from validation.convergence import LIMITS, Withheld, check

CL, CD, CP_MIN, YPLUS_RELATIVE = 1e-5, 1e-6, 1e-3, 1e-3
FORCE = MOMENT = 1e-5
# Sanity limits, fixed before the fresh runs.
CONTINUITY = 1e-6  # sum local, each of the last 100 iterations
SYMMETRY = 1e-5    # mirrored cells at 0 degrees, scaled by U or U^2/2


def item(name, value, limit, reference=None, fresh=None):
    """A check passes only for a finite value within its limit."""
    return dict(name=name, reference=reference, fresh=fresh, value=value, limit=limit,
                passed=math.isfinite(value) and value <= limit)


def flag(name, passed, detail=''):
    return dict(name=name, detail=detail, passed=bool(passed))


def cp_min(summary):
    return min(side['Cp_min'] for side in summary['sides'].values())


def regression(reference, fresh, moment):
    """Checks for one angle from two summaries and the fresh moment record."""
    a, b = reference, fresh
    items = [item(key, abs(b['final'][key]-a['final'][key]), limit, a['final'][key], b['final'][key])
             for key, limit in (('Cl', CL), ('Cd', CD))]
    items.append(item('Minimum Cp', abs(cp_min(b)-cp_min(a)), CP_MIN, cp_min(a), cp_min(b)))
    ya, yb = a['wall_stats'][2], b['wall_stats'][2]
    items.append(item('Mean y+ (relative)', abs(yb-ya)/ya, YPLUS_RELATIVE, ya, yb))
    for key in ('Cl', 'Cd'):
        integral, solver = b['pressure_integral'][key], b['final'][key+'_pressure']
        items.append(item(f'Pressure force {key}, integral vs solver', abs(integral-solver), FORCE,
                          solver, integral))
    axis, cm_z = moment['openfoam']['axis'], moment['independent']['Cm_z_pressure']
    items.append(item('Pressure moment on -Z, integral vs solver',
                      abs(axis[2]*cm_z-moment['openfoam']['CmPitch_pressure']), MOMENT,
                      moment['openfoam']['CmPitch_pressure'], axis[2]*cm_z))
    items.append(flag('OpenFOAM pitch axis is -Z', axis == [0., 0., -1.], str(axis)))
    for key, limit in LIMITS.items():
        items.append(dict(item(f'Final window {key}', b['metrics'][key], limit, a['metrics'][key],
                               b['metrics'][key]), passed=b['metrics'][key] < limit))
    return items


def continuity(log):
    """Largest local continuity error over the last 100 iterations."""
    values = [float(x) for x in re.findall(r'continuity errors : sum local = ([^,\s]+)', log)]
    check(len(values) == parameters.ITERATIONS, 'Incomplete continuity history')
    last = values[-convergence.WINDOW:]
    return max(last) if all(map(math.isfinite, last)) else math.nan


def cell_keys(mesh):
    """Each cell's four in-plane corners, rounded, as an order-free key."""
    points, faces = polymesh.points(mesh), polymesh.faces(mesh)
    corners = [set() for _ in range(REVISED.cells)]
    for name in ('owner', 'neighbour'):
        for face, cell in zip(faces, polymesh.labels(mesh/name)):
            corners[cell].update((round(points[i][0], 9), round(points[i][1], 9)) for i in face)
    return [frozenset(c) for c in corners]


def symmetry(keys, p, u, speed=parameters.SPEED):
    """Largest difference between cells mirrored about y = 0."""
    index = {key: i for i, key in enumerate(keys)}
    dp = du = 0.
    for i, key in enumerate(keys):
        j = index.get(frozenset((x, -y+0.) for x, y in key))
        check(j is not None, 'Mesh is not symmetric')
        dp = max(dp, abs(p[i]-p[j]))
        du = max(du, abs(u[i][0]-u[j][0]), abs(u[i][1]+u[j][1]))
    return dp/(speed**2/2), du/speed


def read_vectors(path):
    n, raw = polymesh.list_data(polymesh.body(path).split('internalField', 1)[1].split(';', 1)[0])
    rows = [tuple(map(float, r.split())) for r in re.findall(r'\(([^()]*)\)', raw)]
    check(len(rows) == n, 'Vector count mismatch')
    return rows


def field_symmetry(case):
    final = case/str(parameters.ITERATIONS)
    pressure = polymesh.body(final/'p').split('internalField', 1)[1].split(';', 1)[0]
    return symmetry(cell_keys(case/'constant/polyMesh'), polymesh.scalars(pressure), read_vectors(final/'U'))


def axes_match(case, angle):
    """Force axes reported by OpenFOAM agree with the requested flow direction."""
    text = (case/'postProcessing/coefficients/0/coefficient.dat').read_text()
    plan = parameters.propose(angle)
    for name in ('dragDir', 'liftDir'):
        values = [float(x) for x in re.search(rf'# {name}\s*:\s*\(([^)]+)\)', text)[1].split()]
        if max(abs(x-y) for x, y in zip(values, plan[name])) > 1e-9:
            return False
    return True


def seconds(run):
    start, end = (datetime.datetime.fromisoformat(json.loads((run/name).read_text())[key])
                  for name, key in (('approval.json', 'at'), ('exit.json', 'finished')))
    return (end-start).total_seconds()


def short_history_withheld(rows, log, angle):
    try:
        convergence.assess(rows[:50], log, angle)
    except Withheld:
        return not convergence.window(rows[:50])[0]
    return False


def verify(runs, review, baseline):
    load = lambda path: json.loads(path.read_text())
    reference, fresh = load(baseline/'summaries/assessment.json'), load(review/'summary.json')
    moments, inputs = load(review/'moment.json'), load(baseline/'provenance/input-manifest.json')
    result = []
    for (angle, run), a, b, m in zip(runs, reference, fresh, moments):
        check(a['angle'] == b['angle'] == m['angle'] == angle, 'Angle order mismatch')
        log, case = convergence.read_run(run), run/f'aoa{angle}'
        rows = convergence.parse_history(log)
        items = [flag('Inputs and mesh identical to the baseline',
                      load(run/'manifest.json')['sha256'][f'aoa{angle}'] == inputs[f'aoa{angle}'], 'SHA-256'),
                 flag('Complete finite history, clean exit', len(rows) == parameters.ITERATIONS and
                      rows[-1] == b['final'], f'{len(rows)} iterations')]
        items += regression(a, b, m)
        items.append(item('Continuity error, sum local', continuity(log), CONTINUITY))
        items.append(flag('Force axes match the flow direction', axes_match(case, angle)))
        items.append(flag('50-iteration history withheld', short_history_withheld(rows, log, angle)))
        lift = b['final']['Cl']
        if angle == 0:
            items.append(item('Lift near zero', abs(lift), CL))
            dp, du = field_symmetry(case)
            items += [item('Pressure symmetry', dp, SYMMETRY), item('Velocity symmetry', du, SYMMETRY)]
        else:
            items.append(flag('Lift positive', lift > 0, f'{lift:.6g}'))
        result.append(dict(angle=angle, run=run.name, passed=all(i['passed'] for i in items), checks=items,
                           seconds=seconds(run), stable_from=[a['stable_from'], b['stable_from']]))
    return result


def markdown(result):
    lines = []
    show = lambda x: '' if x is None else f'{x:.12g}'
    for case in result:
        lines += [f"### {case['angle']}°", '', '| Check | Historical or solver | Fresh or integral | Value checked | Limit | Result |',
                  '|---|---:|---:|---:|---:|---|']
        for i in case['checks']:
            cells = ((show(i['reference']), show(i['fresh']), f"{i['value']:.3g}", f"{i['limit']:g}")
                     if 'limit' in i else ('', '', i['detail'], ''))
            lines.append('| '+' | '.join((i['name'], *cells, 'Pass' if i['passed'] else '**FAIL**'))+' |')
        lines += ['', f"Criteria met from iteration {case['stable_from'][1]} (historical {case['stable_from'][0]}). "
                  f"Solver time {case['seconds']:.0f} s.", '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('zero', 'five', 'review', 'baseline'):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    try:
        result = verify([(0, args.zero), (5, args.five)], args.review, args.baseline)
    except (Withheld, OSError) as error:
        sys.exit(f'Release verification failed. {error}')
    Path('release.json').write_text(json.dumps(result, indent=2)+'\n')
    Path('release.md').write_text(markdown(result))
    print(markdown(result))
    failed = [f"{c['angle']} degrees: {i['name']}" for c in result for i in c['checks'] if not i['passed']]
    if failed:
        sys.exit('FAIL: '+'; '.join(failed))
    print('PASS: fresh runs reproduce the archived baseline.')


if __name__ == '__main__':
    main()
