# SPDX-License-Identifier: Apache-2.0
"""Arithmetic for one same-angle series, and the conditions for estimating discretisation error.

These functions do not decide whether a run is eligible. `verify` does that and no record
can pass it yet, so today they only ever see labelled synthetic numbers. Rules and
symbols are those of docs/m12-protocol.md.
"""
import math

from validation import release
from validation.convergence import COEFFICIENTS, WINDOW, check

from studies.analysis.design import SERIES

UNITS = dict(Cl='1', Cd='1', Cp_min='1', xc_Cp_min='1')
# Iteration error may use at most this share of a limit or of an effect.
NOISE_SHARE = .1
SAFETY_FACTOR = 1.25  # proposed in the protocol, needs review before use
ORDER_AGREEMENT = .1  # relative, between two overlapping level triples
SIMILARITY = 1e-3     # relative, between refinement ratios in each direction
SEVERITY = ('sensitive', 'inconclusive', 'within_screen')
# Conditions that numbers alone cannot show. Each needs a cited review.
CLAIMS = ('fixed_domain', 'wall_regime', 'other_sensitivities', 'smooth_quantity', 'safety_factor')


def stationarity(rows):
    """Range over the last window, and the change between the last two window means."""
    check(len(rows) >= 2*WINDOW, f'Stationarity needs {2*WINDOW} iterations')
    result = {}
    for key in COEFFICIENTS:
        last, before = ([r[key] for r in part] for part in (rows[-WINDOW:], rows[-2*WINDOW:-WINDOW]))
        result[key] = dict(window_range=max(last)-min(last),
                           drift=abs(math.fsum(last)-math.fsum(before))/WINDOW)
    return result


def _classify(name, factor, angle, members, limit):
    values = [m['values'][name] for m in members]
    differences = [b-a for a, b in zip(values, values[1:])]
    noise = [m['indicators'].get(name) for m in members]
    effect, blocked, notes = abs(differences[-1]), [], []
    if any(n is None or not n <= NOISE_SHARE*limit for n in noise):
        blocked.append('Iteration error is unknown or above a tenth of the limit')
    if not all(m['active'] for m in members):
        blocked.append('The control was inactive, so it tested nothing')
    if name == 'Cl' and angle == 0 and any(abs(v) > release.CL for v in values):
        blocked.append('Lift at 0 degrees is not zero within the limit in src/')
    if name == 'xc_Cp_min':
        for m in members:
            bracket = m['peak']['bracket_xc']
            if not m['peak']['bracketed'] or bracket[-1]-bracket[0] > limit:
                blocked.append('The peak bracket is missing, tied or wider than the limit')
                break
    if factor == 'grid' and effect >= abs(differences[0]) and effect > 0:
        if max(map(abs, differences)) <= max(n or 0. for n in noise):
            notes.append('Both changes are at the noise floor. The order is unresolved')
        elif effect <= limit:
            blocked.append('The change does not shrink with refinement')
    status = 'inconclusive' if blocked else 'sensitive' if effect > limit else 'within_screen'
    return dict(unit=UNITS[name], status=status, values=values, differences=differences,
                diagnostics=blocked+notes)


def classify(factor, angle, members, limits):
    """Differences and a status per quantity, for members in protocol order.

    `limits` are the reviewed screening limits. There is no default, because none is approved.
    """
    check(factor in SERIES, f'Unknown factor {factor}')
    check(len(members) == len(SERIES[factor]), 'The series is incomplete')
    names = list(members[0]['values'])
    check(bool(names) and all(set(m['values']) == set(names) for m in members),
          'The members do not report the same quantities')
    check(all(math.isfinite(v) for m in members for v in m['values'].values()), 'A value is not finite')
    check(all(limits.get(n, 0) > 0 for n in names), 'A quantity has no reviewed limit')
    quantities = {n: _classify(n, factor, angle, members, limits[n]) for n in names}
    status = min((q['status'] for q in quantities.values()), key=SEVERITY.index)
    return dict(factor=factor, angle_deg=angle, status=status, quantities=quantities,
                origins=[m['origin'] for m in members], evidence=False,
                physical_validation='not_validated')


def observed_order(h, values):
    """Order p from three levels, coarse to fine, for any refinement ratios."""
    (hc, hm, hf), (c, m, f) = h, values
    check(hc > hm > hf > 0, 'Levels must run from coarse to fine')
    check(c != m and m != f, 'The changes are flat, so there is no order')
    target = (c-m)/(m-f)
    check(target > 0, 'The values oscillate, so there is no order')

    def ratio(p):
        return (hc**p-hm**p)/(hm**p-hf**p)

    low, high = 1e-6, 10.
    check(ratio(low) < target < ratio(high), 'No positive order fits these values')
    for _ in range(80):
        middle = (low+high)/2
        low, high = (middle, high) if ratio(middle) < target else (low, middle)
    return (low+high)/2


def _ratios(levels, key):
    return [b[key]/a[key] for a, b in zip(levels, levels[1:])]


def grid_convergence_index(levels, values, noise, plausible, claims):
    """Richardson extrapolation and fine-grid GCI, or Withheld with the reason.

    A fitted three-point order cannot confirm itself, so four similar levels are required and
    both overlapping triples must give the same order. The M12 matrix has three levels and a
    fixed first height, so it never qualifies.
    """
    check(len(levels) == len(values), 'Each level needs one value')
    check(len(levels) >= 4, 'A fourth level is needed to check the order independently')
    check(all(map(math.isfinite, values)), 'A value is not finite')
    counts = _ratios(levels, 'surface')
    for key in ('wake', 'radial'):
        check(all(abs(a/b-1) < SIMILARITY for a, b in zip(_ratios(levels, key), counts)),
              f'The {key} direction is not refined like the surface')
    check(all(abs(a*b-1) < SIMILARITY for a, b in zip(_ratios(levels, 'first_m'), counts)),
          'The first height is not refined with the grid')
    for claim in CLAIMS:
        check(bool(str(claims.get(claim, '')).strip()), f'No reviewed justification for {claim}')
    levels, values = levels[-4:], values[-4:]
    h = [((s['surface']+s['wake'])*s['radial'])**-.5 for s in levels]
    orders = [observed_order(h[i:i+3], values[i:i+3]) for i in (0, 1)]
    smallest = min(abs(b-a) for a, b in zip(values, values[1:]))
    check(noise is not None and noise <= NOISE_SHARE*smallest, 'Iteration noise is too large for the changes')
    check(abs(orders[0]/orders[1]-1) <= ORDER_AGREEMENT, 'The observed order is not stable')
    check(plausible[0] <= orders[1] <= plausible[1], 'The observed order is outside the plausible range')
    change, factor = values[-1]-values[-2], (h[-2]/h[-1])**orders[1]-1
    return dict(order=orders[1], order_check=orders[0], extrapolated=values[-1]+change/factor,
                fine_gci_absolute=SAFETY_FACTOR*abs(change)/factor, safety_factor=SAFETY_FACTOR)
