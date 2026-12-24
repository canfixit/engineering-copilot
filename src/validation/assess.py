# SPDX-License-Identifier: Apache-2.0
"""Assess the 0 and 5 degree runs and report a comparison only if both pass.

Read-only on the runs. Writes histories, wall data, plots and a summary to the
current directory. A failed check writes withheld.json and exits with status 1.
"""
import argparse
import csv
import json
from pathlib import Path
import sys

from meshing.polymesh import FoamFormatError
from postprocessing import plots
from validation import convergence, moment, pressure
from validation.convergence import Withheld, check

MESH_FILES = ('points', 'faces', 'boundary', 'owner', 'neighbour')
WALL_COLUMNS = ('angle', 'side', 'face', 'xc', 'y', 'Cp', 'yPlus', 'ds')


def write_csv(path, rows, columns=None):
    with open(path, 'w', newline='') as out:
        writer = csv.DictWriter(out, fieldnames=columns or list(rows[0]), extrasaction='ignore')
        writer.writeheader()
        writer.writerows(rows)


def compare(summaries):
    """Lift and drag for both angles. Requires two assessed runs."""
    check(len(summaries) == 2 and all('final' in s and 'pressure_integral' in s for s in summaries),
          'Comparison needs two accepted runs')
    zero, five = (s['final'] for s in summaries)
    return dict(Cl=[zero['Cl'], five['Cl']], Cd=[zero['Cd'], five['Cd']],
                delta_Cl=five['Cl']-zero['Cl'], delta_Cd=five['Cd']-zero['Cd'])


def assess_runs(runs, out):
    """runs is [(angle, run directory), ...]. Raises Withheld with every reason."""
    histories, logs, summaries, reasons = {}, {}, [], {}
    for angle, root in runs:
        try:
            logs[angle] = log = convergence.read_run(root)
            histories[angle] = rows = convergence.parse_history(log)
            if rows:
                write_csv(out/f'history-{angle}.csv', rows)
            summaries.append(convergence.assess(rows, log, angle))
        except Withheld as error:
            reasons[angle] = str(error)
    if reasons:
        raise Withheld('; '.join(f'{a} degrees: {r}' for a, r in reasons.items()))
    print('Both convergence checks passed. 50-iteration demonstration withheld.', flush=True)
    walls, moments, reference = {}, [], runs[0][1]/f'aoa{runs[0][0]}/constant/polyMesh'
    for (angle, root), summary in zip(runs, summaries):
        case = root/f'aoa{angle}'
        for name in MESH_FILES:
            check((case/'constant/polyMesh'/name).read_bytes() == (reference/name).read_bytes(),
                  'Meshes differ')
        summary['final'] = histories[angle][-1]
        walls[angle] = rows = pressure.read_wall(case, angle, summary)
        summary.update(pressure.assess(rows, angle, summary['final']))
        write_csv(out/f'wall-{angle}.csv', sorted(rows, key=lambda r: (r['side'], r['xc'])), WALL_COLUMNS)
        coefficients = case/'postProcessing/coefficients/0/coefficient.dat'
        check(coefficients.is_file(), 'Missing coefficient.dat')
        moments.append(moment.report(rows, angle, moment.read_reported(logs[angle], coefficients.read_text())))
    (out/'convergence.svg').write_text(plots.convergence(histories))
    (out/'surface.svg').write_text(plots.surface(walls))
    (out/'summary.json').write_text(json.dumps(summaries, indent=2))
    (out/'moment.json').write_text(json.dumps(moments, indent=2)+'\n')
    return summaries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zero', type=Path, help='0 degree run directory')
    parser.add_argument('five', type=Path, help='5 degree run directory')
    args = parser.parse_args()
    out = Path.cwd()
    try:
        summaries = assess_runs([(0, args.zero), (5, args.five)], out)
        comparison = compare(summaries)
    except (Withheld, FoamFormatError) as error:
        (out/'withheld.json').write_text(json.dumps(dict(comparison='withheld', reason=str(error)), indent=2))
        sys.exit(f'Comparison withheld. {error}')
    print(json.dumps(summaries, indent=2))
    print(json.dumps(comparison, indent=2))
    for m in json.loads((out/'moment.json').read_text()):
        print(f"{m['angle']} degrees pressure moment: +Z {m['independent']['Cm_z_pressure']:.6g}, "
              f"OpenFOAM CmPitch {m['openfoam']['CmPitch_pressure']:.6g} about {m['openfoam']['axis']}, "
              f"{'consistent' if m['agrees'] else 'MISMATCH, do not use moments'}")
    print('PASS: both pressure integrals match within 1e-5. Physical validation remains open.')


if __name__ == '__main__':
    main()
