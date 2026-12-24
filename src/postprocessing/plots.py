# SPDX-License-Identifier: Apache-2.0
"""Dependency-free SVG plots of residuals, forces, Cp and y+.

As a command, redraws both figures from the published CSV files.
"""
import argparse
import csv
import math
from pathlib import Path

COLOURS = ('#07668b', '#c54918', '#26804c', '#80549d', '#905923')
RESIDUALS = ('p', 'Ux', 'Uy', 'k', 'omega')


def figure(panels):
    """Four panels of (title, [(name, points)], (low, high), (axis label, axis max))."""
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="820" viewBox="0 0 1200 820">',
           '<rect width="1200" height="820" fill="white"/><g font-family="Arial,sans-serif" fill="#18334b" font-size="15">']

    def label(x, y, s, size=15):
        svg.append(f'<text x="{x}" y="{y}" font-size="{size}">{s}</text>')

    label(35, 40, 'NACA 0012   /   30 m/s   /   Re 2,000,000   /   OpenFOAM v1912', 22)
    for j, (title, series, domain, axis) in enumerate(panels):
        x = 78+590*(j % 2)
        y = 120+370*(j//2)
        label(x, y-46, title, 19)
        lo, hi = domain
        for i in range(6):
            yy = y+48*i
            svg.append(f'<path d="M{x} {yy}h480" stroke="#dde5ec"/>')
            label(x-59, yy+5, f'{hi+(lo-hi)*i/5:.3g}')
            label(x+96*i-6, y+262, f'{axis[1]*i/5:g}')
        label(x+205, y+288, axis[0])
        if 'y+' in title:
            svg.append(f'<path d="M{x} {y+240*(hi-30)/(hi-lo)}h480" stroke="#64748b" stroke-dasharray="4 4"/>')
        for k, (key, xy) in enumerate(series):
            col = COLOURS[k]
            left = x+k*max(88, 460//len(series))
            svg.append(f'<path d="M{left} {y-20}h18" stroke="{col}" stroke-width="3"/>')
            label(left+23, y-15, key)
            points = ' '.join(f'{x+480*u/axis[1]:.2f},{y+240*(hi-v)/(hi-lo):.2f}' for u, v in xy)
            dash = 'stroke-dasharray="6 4"' if k == 1 and axis[1] == 1 else ''
            svg.append(f'<polyline fill="none" stroke="{col}" stroke-width="1.8" {dash} points="{points}"/>')
    return ''.join(svg)+'</g></svg>'


def convergence(histories):
    """histories maps angle to iteration rows."""
    axis = ('Iteration', 2000)
    panels = [(f'{angle}°   log10 initial residual',
               [(f, [(r['iteration'], math.log10(max(1e-14, r[f]))) for r in rows]) for f in RESIDUALS],
               (-15, 0), axis) for angle, rows in histories.items()]
    for key in ('Cl', 'Cd'):
        lines = [(f'{angle}°', [(r['iteration'], r[key]) for r in rows[49:]])
                 for angle, rows in histories.items()]
        values = [v for _, line in lines for _, v in line]
        pad = (max(values)-min(values))*.06
        panels.append((key+'   /   iterations 50–2000', lines, (min(values)-pad, max(values)+pad), axis))
    return figure(panels)


def surface(walls):
    """walls maps angle to wall-face rows."""
    panels = []
    for key, bounds in (('Cp', (1.25, -2)), ('yPlus', (0, 100))):
        caption = 'Cp  /  suction upwards' if key == 'Cp' else 'y+  /  dashed guide at 30'
        for angle, rows in walls.items():
            series = [(side, sorted((r['xc'], r[key]) for r in rows if r['side'] == side))
                      for side in ('upper', 'lower')]
            panels.append((f'{angle}°   {caption}', series, bounds, ('x/c', 1)))
    return figure(panels)


def read_csv(path):
    integers = ('angle', 'face', 'iteration')
    with open(path, newline='') as source:
        return [{k: v if k == 'side' else int(v) if k in integers else float(v)
                 for k, v in row.items()} for row in csv.DictReader(source)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path, help='directory with history-*.csv and wall-*.csv')
    data, out = parser.parse_args().data, Path.cwd()
    (out/'convergence.svg').write_text(convergence({a: read_csv(data/f'history-{a}.csv') for a in (0, 5)}))
    (out/'surface.svg').write_text(surface({a: read_csv(data/f'wall-{a}.csv') for a in (0, 5)}))
    print('Wrote convergence.svg and surface.svg')


if __name__ == '__main__':
    main()
