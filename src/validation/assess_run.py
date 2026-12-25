# SPDX-License-Identifier: Apache-2.0
"""Assess one run with the same rules as a pair, without comparing it to anything.

Read-only on the run. Always writes assessment.json to the current directory, with every
reason when the run did not converge or cannot be assessed.
"""
import argparse
import json
from pathlib import Path

from postprocessing import plots
from simulation import parameters
from validation import convergence, moment, pressure
from validation.assess import WALL_COLUMNS, write_csv
from validation.convergence import Withheld, check

CONVERGED, NOT_CONVERGED, NOT_ASSESSABLE = 'converged', 'not_converged', 'not_assessable'


def draw(path, figure, data):
    """A figure that cannot be drawn, such as of a very short history, never decides the result."""
    try:
        path.write_text(figure(data))
    except (ValueError, ArithmeticError, LookupError):
        print(f'{path.name} not drawn')


def assess_run(run, angle, out):
    result = dict(angle=angle, numerical_convergence=NOT_ASSESSABLE, reasons=[], metrics=None,
                  summary=None, moment=None)
    try:
        log = convergence.read_run(run)
        rows = convergence.parse_history(log)
        check(bool(rows), 'The log has no iterations')
        write_csv(out/f'history-{angle}.csv', rows)
        draw(out/'convergence.svg', plots.convergence, {angle: rows})
        passed, metrics = convergence.window(rows)
        result['metrics'] = metrics or None
        if len(rows) == parameters.ITERATIONS and metrics and not passed:
            result['numerical_convergence'] = NOT_CONVERGED
        summary = convergence.assess(rows, log, angle)
        summary['final'] = rows[-1]
        case = run/f'aoa{angle}'
        wall = pressure.read_wall(case, angle, summary)
        summary.update(pressure.assess(wall, angle, summary['final']))
        write_csv(out/f'wall-{angle}.csv', sorted(wall, key=lambda r: (r['side'], r['xc'])), WALL_COLUMNS)
        coefficients = case/'postProcessing/coefficients/0/coefficient.dat'
        check(coefficients.is_file(), 'Missing coefficient.dat')
        reported = moment.report(wall, angle, moment.read_reported(log, coefficients.read_text()))
        check(reported['agrees'], 'Pressure moment mismatch')
        draw(out/'surface.svg', plots.surface, {angle: wall})
        result.update(numerical_convergence=CONVERGED, summary=summary, moment=reported)
    except Withheld as error:
        result['reasons'].append(str(error))
    except (OSError, ValueError, LookupError, TypeError, ArithmeticError) as error:
        # Damaged or missing evidence is never a pass, however it is damaged.
        result['numerical_convergence'] = NOT_ASSESSABLE
        result['reasons'].append(f'Unreadable evidence: {type(error).__name__}')
    (out/'assessment.json').write_text(json.dumps(result, indent=2)+'\n')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    parser.add_argument('angle', type=int, choices=parameters.ANGLES)
    args = parser.parse_args()
    result = assess_run(args.run, args.angle, Path.cwd())
    print('Numerical convergence:', result['numerical_convergence'], *result['reasons'], sep='\n  ')
    print('Numerical convergence is not physical validation.')


if __name__ == '__main__':
    main()
