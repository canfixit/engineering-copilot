# SPDX-License-Identifier: Apache-2.0
"""Residual and force history extraction, and numerical acceptance."""
import json
import math
import re

WINDOW = 100
RESIDUALS = ('p', 'Ux', 'Uy', 'k', 'omega')
COEFFICIENTS = ('Cl', 'Cd')
# Initial residual ceilings, and peak-to-peak limits for the coefficients.
LIMITS = dict(p=1e-4, Ux=1e-5, Uy=1e-5, k=1e-5, omega=1e-5, Cl=.001, Cd=.0001)


class Withheld(RuntimeError):
    """The evidence does not support reporting or comparing this run."""


def check(ok, reason):
    if not ok:
        raise Withheld(reason)


def window(rows):
    """Apply the limits to the last 100 iterations. Returns (passed, metrics)."""
    if len(rows) < WINDOW:
        return False, {}
    metrics = {}
    for key in LIMITS:
        values = [r[key] for r in rows[-WINDOW:]]
        if not all(map(math.isfinite, values)):
            return False, {}
        metrics[key] = max(values)-(min(values) if key in COEFFICIENTS else 0)
    return all(metrics[k] < LIMITS[k] for k in LIMITS), metrics


def stable_from(rows):
    """First iteration from which every trailing 100-iteration window passes."""
    return next((n+1 for n in range(len(rows)-1, WINDOW-1, -1)
                 if not window(rows[n-WINDOW:n])[0]), WINDOW)


def _floats(texts, reason):
    try:
        return [float(t) for t in texts]
    except ValueError:
        raise Withheld(reason) from None


def parse_history(log):
    """One row per iteration. Pressure keeps the larger of its two correctors."""
    rows = []
    for i, part in enumerate(re.split(r'^Time = ', log, flags=re.M)[1:], 1):
        check(_floats(part.split()[:1], 'Invalid iteration') == [i], f'Missing iteration {i}')
        row = dict(iteration=i)
        for key in RESIDUALS:
            reason = f'Invalid {key} residual at {i}'
            values = _floats(re.findall(
                r'Solving for '+key+r', Initial residual = ([^,]+)', part), reason)
            check(len(values) == (2 if key == 'p' else 1) and
                  all(math.isfinite(x) and x >= 0 for x in values), reason)
            row[key] = max(values)
        for key in COEFFICIENTS:
            values = re.findall(r'^\s*'+key+r'\s*:\s*(\S+)\s+\(pressure:\s*(\S+)', part, re.M)
            check(len(values) == 1, f'Missing {key} at {i}')
            row[key], row[key+'_pressure'] = _floats(values[0], f'Invalid {key} at {i}')
        check(all(math.isfinite(v) for v in row.values()), f'Non-finite history at {i}')
        rows.append(row)
    return rows


def read_run(root):
    """Load a run's log after confirming the solver ended cleanly."""
    check((root/'exit.json').is_file() and (root/'simpleFoam.log').is_file(),
          'No solver exit record')
    log = (root/'simpleFoam.log').read_text()
    check(json.loads((root/'exit.json').read_text())['returncode'] == 0 and
          re.search(r'^End\s*$', log, re.M) and 'FOAM FATAL' not in log,
          'Incomplete solver exit')
    return log


def assess(rows, log, angle, iterations=2000):
    check(len(rows) == iterations, f'Expected {iterations:,} consecutive iterations')
    passed, metrics = window(rows)
    check(passed, f'{angle} degrees failed the final window {metrics}')
    check(not window(rows[:50])[0], 'Short-history test failed')
    stats = re.findall(r'patch airfoil y\+ : min = (\S+), max = (\S+), average = (\S+)', log)
    check(bool(stats), 'Missing wall y+ log')
    return dict(angle=angle, stable_from=stable_from(rows), metrics=metrics,
                wall_stats=[float(x) for x in stats[-1]],
                short_history='withheld: 50 of 100 required')
