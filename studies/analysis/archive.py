# SPDX-License-Identifier: Apache-2.0
"""Diagnostics of the published baseline, with sources. Not a sensitivity study.

Read-only on results/baseline/. Writes report.json and report.md to the current directory.
The archive has no raw fields or mesh, so it can never become a member of a study.
"""
import json
from pathlib import Path

from simulation import integrity
from validation import convergence, pressure
from validation.convergence import LIMITS, WINDOW, check

from studies.analysis import design, runs, uncertainty, wall

BASELINE = Path(__file__).resolve().parents[2]/'results/baseline'
SOURCES = ('data/history-0.csv', 'data/history-5.csv', 'data/wall-0.csv', 'data/wall-5.csv',
           'summaries/assessment.json', 'summaries/mesh-quality.json')
LEADING = .06  # x/c, the leading band of docs/m12-protocol.md
MISSING = ('Raw fields and the mesh files, so nothing here can be integrated again from the solution',
           'Fields at iterations 1500 and 2000, so the last field change is unknown',
           'Wall shear, so first-centre distance and viscous drag are not checked independently',
           'Any run on another mesh, domain, outlet or inflow turbulence')


def read_sources(baseline):
    """Digests of the files used, after comparing them with the published provenance."""
    recorded = json.loads((baseline/'provenance/provenance.json').read_text())['files']
    digests = {name: integrity.digest(baseline/name) for name in SOURCES}
    for name, digest in digests.items():
        check(recorded[name]['sha256'] == digest, f'{name} is not the published file')
    return digests


def read_angle(baseline, angle, summary):
    history = wall.read_csv(baseline/f'data/history-{angle}.csv', runs.HISTORY)
    check(len(history) == runs.TIMES[-1], 'The history is incomplete')
    passed, metrics = convergence.window(history)
    check(passed and summary['angle'] == angle, 'The published run does not meet the criteria')
    final, rows = history[-1], wall.read_archive(baseline/f'data/wall-{angle}.csv', angle)
    integral = pressure.coefficients(rows, angle)
    for key, value in integral.items():
        check(abs(value-final[key+'_pressure']) < pressure.TOLERANCE, f'The pressure {key} does not match')
    peak = wall.peak(rows)
    sides = {side: [r for r in rows if r['side'] == side] for side in wall.SIDES}
    return dict(
        angle_deg=angle,
        convergence=dict(metrics=metrics, stable_from=convergence.stable_from(history),
                         stationarity=uncertainty.stationarity(history)),
        forces={k: dict(total=final[k], pressure=final[k+'_pressure'], viscous=final[k]-final[k+'_pressure'],
                        integrated_pressure=integral[k]) for k in ('Cl', 'Cd')},
        y_plus={side: wall.statistics(rows, side) for side in ('upper', 'lower')},
        peak=dict(peak, bracket_width_xc=peak['bracket_xc'][1]-peak['bracket_xc'][0]),
        stagnation=wall.stagnation(rows),
        pressure_loads=dict(leading_band=wall.band_loads(rows, angle, LEADING),
                            low_y_plus=wall.low_yplus_loads(rows, angle)),
        # Only a symmetric flow has mirrored pressures.
        mirror_difference_Cp=None if angle else max(
            abs(a['Cp']-b['Cp']) for a, b in zip(sides['upper'], sides['lower'])),
        panel_length_m=dict(leading_edge=sides['upper'][0]['ds'], trailing_edge=sides['upper'][-1]['ds']))


def matrix_levels():
    return [dict({k: design.expected(role, 0)['mesh'][k] for k in ('surface', 'wake', 'radial', 'first_m', 'cells')},
                 role=role) for role in design.SERIES['grid']]


def no_index():
    """Why the planned matrix cannot give a GCI, as reported by the rule itself."""
    levels, reasons = matrix_levels(), []
    # A fictitious finer level shows that a fourth grid alone would not be enough.
    finer = dict(levels[-1], **{k: 2*levels[-1][k] for k in ('surface', 'wake', 'radial')})
    for family in (levels, [*levels, finer]):
        try:
            uncertainty.grid_convergence_index(family, [0.]*len(family), None, (0, 0), {})
        except convergence.Withheld as error:
            reasons.append(str(error))
    return reasons


def build(baseline=BASELINE):
    sources = read_sources(baseline)
    summaries = json.loads((baseline/'summaries/assessment.json').read_text())
    levels = matrix_levels()
    return dict(
        scope='Archived baseline, one mesh, two angles',
        statuses=dict(
            numerical_convergence=dict(status='converged', basis='Criteria in src/ applied again to the archived histories'),
            reproduction=dict(status='recorded_elsewhere', basis='docs/release-verification-v0.3.0.md, not repeated here'),
            modelling_sensitivity=dict(status='pending', basis='No study case has been approved or run'),
            physical_validation=dict(status='not_validated', basis='No comparison with measurements has been made')),
        angles=[read_angle(baseline, s['angle'], s) for s in summaries],
        meshes=json.loads((baseline/'summaries/mesh-quality.json').read_text()),
        planned_levels=[dict(level, size_ratio=None if i == 0 else (level['cells']/levels[i-1]['cells'])**.5)
                        for i, level in enumerate(levels)],
        uncertainty=dict(status='withheld', reasons=no_index()),
        missing=list(MISSING), studies=design.pending_cases(), sources=sources)


def _table(header, rows):
    return ['| '+' | '.join(header)+' |', '|---|'+'---:|'*(len(header)-1),
            *('| '+' | '.join(map(str, r))+' |' for r in rows), '']


def _angle_columns(report, name, function):
    return [name, *(function(a) for a in report['angles'])]


def markdown(report):
    """The report as text. Every number comes from `report`."""
    def g(x, digits=6):
        return f'{x:.{digits}g}'

    def row(name, function):
        return _angle_columns(report, name, function)

    head = ['', *(f"{a['angle_deg']}°" for a in report['angles'])]
    lines = ['# Archived baseline: wall and convergence diagnostics', '',
             'Generated by `scripts/study-analysis.sh archive` from `results/baseline/`. Do not edit.', '',
             '**This is not a sensitivity study.** It describes one mesh at two angles.', '',
             '| Question | Status | Basis |', '|---|---|---|']
    lines += [f"| {k.replace('_', ' ').capitalize()} | `{v['status']}` | {v['basis']} |"
              for k, v in report['statuses'].items()]
    lines += ['', '## Convergence', '', f'Largest value, or range for Cl and Cd, over the last {WINDOW} iterations.', '']
    lines += _table(head, [row(f'{k}, limit {v:g}', lambda a, k=k: g(a['convergence']['metrics'][k], 3))
                           for k, v in LIMITS.items()] +
                    [row('Criteria met from iteration', lambda a: a['convergence']['stable_from'])] +
                    [row(f'Drift of {k} between the last two windows',
                         lambda a, k=k: g(a['convergence']['stationarity'][k]['drift'], 3)) for k in ('Cl', 'Cd')])
    lines += ['Histories and fields: [residuals and forces](../../results/baseline/figures/convergence.svg),',
              '[wall Cp and y+](../../results/baseline/figures/surface.svg),',
              '[pressure at 0°](../../results/baseline/figures/pressure-aoa0.png) and',
              '[at 5°](../../results/baseline/figures/pressure-aoa5.png).', '', '## Forces', '']
    lines += _table(head, [row(f'{k}, {part}', lambda a, k=k, p=part: g(a['forces'][k][p]))
                           for k in ('Cl', 'Cd') for part in ('total', 'pressure', 'viscous')])
    lines += ['Drag is along the freestream and lift is to its left. The pressure part was integrated again from the',
              'wall table. The viscous part is the difference from the total and has no independent check.', '',
              '## Wall y+', '',
              'Wall functions are used. The bands are diagnostics, not acceptance limits.', '']
    lines += _table(['', *(f"{a['angle_deg']}° {s}" for a in report['angles'] for s in ('upper', 'lower'))], [
        [name, *(f(a['y_plus'][s]) for a in report['angles'] for s in ('upper', 'lower'))] for name, f in (
            ('Minimum', lambda y: g(y['min'], 4)), ('Median', lambda y: g(y['median'], 4)),
            ('Maximum', lambda y: g(y['max'], 4)),
            ('5th percentile by length', lambda y: g(y['arc_quantiles']['5'], 4)),
            ('95th percentile by length', lambda y: g(y['arc_quantiles']['95'], 4)),
            ('Faces below 30', lambda y: f"{y['counts']['below_30']} of {y['faces']}"),
            ('Length below 30', lambda y: f"{y['arc_pct']['below_30']:.2f}%"),
            ('Length above 300', lambda y: f"{y['arc_pct']['above_300']:.2f}%"),
            ('x/c intervals below 30', lambda y: ', '.join(f'{a:.4f} to {b:.4f}' for a, b in y['low_intervals_xc'])))])
    lines += ['## Suction peak and stagnation', '']
    lines += _table(head, [
        row('Lowest upper Cp', lambda a: g(a['peak']['Cp'])), row('at x/c', lambda a: g(a['peak']['xc'], 4)),
        row('y+ there', lambda a: g(a['peak']['yPlus'], 4)), row('Face', lambda a: a['peak']['face']),
        row('Distance between its neighbours, x/c', lambda a: g(a['peak']['bracket_width_xc'], 3)),
        row('Wall adequacy at the peak', lambda a: f"`{a['peak']['wall_adequacy']}`"),
        row('Highest Cp', lambda a: g(a['stagnation']['Cp'], 4)),
        row('at x/c', lambda a: f"{g(a['stagnation']['xc'], 3)}, {a['stagnation']['side']}"),
        row('Largest Cp difference between mirrored faces', lambda a: '' if a['angle_deg'] else g(a['mirror_difference_Cp'], 3))])
    lines += ['A patch average hides that the 5° peak sits far below the wall-function range. Convergence says nothing',
              'about its accuracy.', '', '## Where the pressure load comes from', '',
              'Signed contributions of both sides to the pressure part.', '']
    lines += _table(head, [row(f'{k}, {label}', lambda a, k=k, b=b: g(a['pressure_loads'][b][k], 4))
                           for b, label in (('leading_band', f'x/c up to {LEADING:g}'), ('low_y_plus', 'faces with y+ below 30'))
                           for k in ('Cl', 'Cd')])
    lines += ['## Mesh', '']
    names = list(report['meshes'])
    lines += _table(['checkMesh result', *names], [[key.replace('_', ' '), *(report['meshes'][n][key] for n in names)]
                                                  for key in report['meshes'][names[0]]])
    lines += ['The original mesh was rejected and never solved. The planned refinement levels are:', '']
    lines += _table(['Grid', 'Surface per side', 'Wake per side', 'Radial', 'Cells', 'First height, m', 'Size ratio'], [
        [v['role'], v['surface'], v['wake'], v['radial'], v['cells'], g(v['first_m']),
         '' if v['size_ratio'] is None else g(v['size_ratio'], 4)] for v in report['planned_levels']])
    lines += ['## Uncertainty', '', f"Discretisation uncertainty is `{report['uncertainty']['status']}`. "
              'The archive has one mesh. The planned levels would not qualify either:', '',
              *(f'- {r}' for r in report['uncertainty']['reasons']), '', '## What is missing', '',
              *(f'- {m}' for m in report['missing']), '', '## Study cases', '',
              'No case is approved. None has been run.', '']
    lines += _table(['Case', 'Factor', 'Status', 'Reason'],
                    [[c['key'], c['factor'], f"`{c['status']}`", c['reason']] for c in report['studies']])
    lines += ['## Sources', '', 'SHA-256, checked against `results/baseline/provenance/provenance.json`.', '',
              '```text', *(f'{digest}  {name}' for name, digest in report['sources'].items()), '```', '']
    return '\n'.join(lines)


def main():
    report = build()
    for name, text in (('report.json', json.dumps(report, indent=2)+'\n'), ('report.md', markdown(report))):
        with open(name, 'x') as out:
            out.write(text)
    print('Archive diagnostics written. All 18 study cases are pending. Physical validation: not validated.')


if __name__ == '__main__':
    main()
