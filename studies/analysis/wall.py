# SPDX-License-Identifier: Apache-2.0
"""Wall diagnostics for one run, for any number of surface intervals.

A patch mean y+ can hide a suction peak that sits on under-resolved faces, so every
statistic is per side and the peak keeps its own y+. Nothing here judges a mesh as
adequate. It can only say where the wall treatment is not supported.
"""
import csv
import math
from pathlib import Path
import re

from geometry.naca0012 import upper_wall
from meshing import polymesh
from validation import pressure
from validation.convergence import check

# Upper end of the diagnostic y+ range in docs/m12-protocol.md. The lower end is in src/.
HIGH_YPLUS = 300
SIDES = {'lower': -1, 'upper': 1}
COLUMNS = ('angle', 'side', 'face', 'xc', 'y', 'Cp', 'yPlus', 'ds', 'dx', 'dy')
GEOMETRY = 1e-9  # m, the same tolerance as validation.pressure


def read_csv(path, columns):
    """Rows of a wall table with exactly these columns, converted to numbers."""
    name = Path(path).name
    with open(path, newline='') as source:
        try:
            header, *lines = list(csv.reader(source)) or [()]
        except csv.Error:
            check(False, f'{name} is not a readable table')
        check(tuple(header) == columns, f'{name} has unexpected columns')
        kinds, rows = [dict(side=str, angle=int, face=int).get(k, float) for k in columns], []
        for line in lines:
            check(len(line) == len(columns), f'{name} has a damaged row')
            try:
                rows.append({k: kind(v) for k, kind, v in zip(columns, kinds, line)})
            except ValueError:
                check(False, f'{name} has a damaged row')
    return rows


def read_archive(path, angle):
    """A published baseline table, with face vectors added from the section geometry."""
    rows = sorted(pressure.with_face_vectors(read_csv(path, COLUMNS[:8])), key=_order)
    check_rows(rows, angle, len(upper_wall())-1)
    return rows


def _order(row):
    return row['side'], row['xc']


def check_rows(rows, angle, surface):
    """Every face once, finite, in order, and on the analytic section."""
    check(len(rows) == 2*surface, f'Wall table has {len(rows)} rows, expected {2*surface}')
    check(all(r['angle'] == angle for r in rows), 'Wall table is for another angle')
    check(len({r['face'] for r in rows}) == len(rows), 'Wall table has a repeated face')
    check(all(math.isfinite(r[k]) for r in rows for k in COLUMNS if k != 'side'),
          'Wall table has a non-finite value')
    check(all(r['yPlus'] >= 0 and r['ds'] > 0 for r in rows), 'Wall table has a negative y+ or length')
    check([_order(r) for r in rows] == sorted(_order(r) for r in rows), 'Wall table is out of order')
    vertices = upper_wall(surface)
    for side, sign in SIDES.items():
        part = [r for r in rows if r['side'] == side]
        check(len(part) == surface, 'Wall table does not split into two equal sides')
        for r, (x0, y0), (x1, y1) in zip(part, vertices, vertices[1:]):
            expected = dict(xc=(x0+x1)/2, y=sign*(y0+y1)/2, dx=x1-x0, dy=sign*(y1-y0),
                            ds=math.hypot(x1-x0, y1-y0))
            check(all(abs(r[k]-v) < GEOMETRY for k, v in expected.items()),
                  f"Wall face {r['face']} is not on the section")


def _side(rows, side):
    return [r for r in rows if r['side'] == side]


def _span(row):
    return row['xc']-row['dx']/2, row['xc']+row['dx']/2


def _band(yplus):
    if yplus < pressure.LOW_YPLUS:
        return 'below_30'
    return 'within_30_300' if yplus <= HIGH_YPLUS else 'above_300'


def statistics(rows, side):
    """Distribution of y+ on one side, by face and by surface length."""
    part = _side(rows, side)
    values, arc = sorted(r['yPlus'] for r in part), math.fsum(r['ds'] for r in part)
    middle = len(values)//2
    quantiles, covered = {}, 0.
    for r in sorted(part, key=lambda r: r['yPlus']):
        covered += r['ds']
        for q in (5, 50, 95):
            if covered >= q/100*arc*(1-1e-12):
                quantiles.setdefault(str(q), r['yPlus'])
    counts, lengths = (dict(below_30=0, within_30_300=0, above_300=0) for _ in range(2))
    intervals, previous_low = [], False
    for r in part:
        band, (start, end) = _band(r['yPlus']), _span(r)
        counts[band] += 1
        lengths[band] += r['ds']
        low = band == 'below_30'
        if low and previous_low:
            intervals[-1][1] = end
        elif low:
            intervals.append([start, end])
        previous_low = low
    return dict(faces=len(part), min=values[0], max=values[-1],
                median=values[middle] if len(values) % 2 else (values[middle-1]+values[middle])/2,
                arc_quantiles=quantiles, counts=counts,
                arc_pct={k: 100*v/arc for k, v in lengths.items()}, low_intervals_xc=intervals)


def peak(rows, side='upper'):
    """The native Cp minimum. It is never smoothed, interpolated or replaced."""
    part = _side(rows, side)
    i = min(range(len(part)), key=lambda j: part[j]['Cp'])
    r = part[i]
    inside = 0 < i < len(part)-1
    neighbours = [part[i-1], part[i+1]] if inside else []
    tied = sum(q['Cp'] == r['Cp'] for q in part) > 1
    low = r['yPlus'] < pressure.LOW_YPLUS
    return dict(side=side, face=r['face'], Cp=r['Cp'], xc=r['xc'], yPlus=r['yPlus'],
                bracketed=inside and not tied,
                bracket_xc=[q['xc'] for q in neighbours], bracket_Cp=[q['Cp'] for q in neighbours],
                wall_adequacy='withheld' if low else 'not_assessed')


def stagnation(rows):
    r = max(rows, key=lambda r: r['Cp'])
    return dict(side=r['side'], face=r['face'], Cp=r['Cp'], xc=r['xc'], yPlus=r['yPlus'])


def band_loads(rows, angle, end):
    """Signed pressure Cl and Cd from x/c = 0 to `end`. A crossing panel is clipped by length."""
    clipped = []
    for r in rows:
        start, stop = _span(r)
        share = min(1., max(0., (end-start)/(stop-start)))
        clipped.append(dict(r, dx=share*r['dx'], dy=share*r['dy']))
    return pressure.coefficients(clipped, angle)


def low_yplus_loads(rows, angle):
    """Signed pressure Cl and Cd carried by faces below the wall-function range."""
    return pressure.coefficients([r for r in rows if r['yPlus'] < pressure.LOW_YPLUS], angle)


def compare_profiles(reference, other, side):
    """Cp of `other` minus `reference` on the reference faces both runs cover."""
    a, b = _side(reference, side), _side(other, side)
    points = []
    for r in a:
        for left, right in zip(b, b[1:]):
            if left['xc'] <= r['xc'] <= right['xc']:
                t = (r['xc']-left['xc'])/(right['xc']-left['xc'])
                points.append((r, left['Cp']+t*(right['Cp']-left['Cp'])-r['Cp']))
                break
    check(bool(points), 'The two surfaces have no common support')
    arc = math.fsum(r['ds'] for r, _ in points)
    return dict(side=side, points=len(points), omitted=len(a)-len(points),
                support_xc=[points[0][0]['xc'], points[-1][0]['xc']],
                rms_difference=math.sqrt(math.fsum(r['ds']*d*d for r, d in points)/arc),
                max_difference=max(abs(d) for _, d in points))


def read_yplus(path):
    """One value per wall face of a y+ field. The entry is one list and nothing else."""
    entry = polymesh.patch_entry(polymesh.body(path), 'airfoil').split('value', 1)[1].split(';', 1)[0]
    if not re.fullmatch(r'\s*nonuniform\s+List<scalar>\s*\d+\s*\([^()]*\)\s*', entry):
        raise polymesh.FoamFormatError(f'Expected one list of wall values in {path}')
    return polymesh.scalars(entry)


def has_statistics(yplus, stats):
    """Whether these wall values have the reported minimum, maximum and average."""
    return all(abs(a-b) < 1e-5 for a, b in zip((min(yplus), max(yplus), math.fsum(yplus)/len(yplus)), stats))


def read_fields(mesh, final, angle, spec, stats):
    """Wall rows from a polyMesh and final fields. The size comes from the verified specification.

    Same reading as validation.pressure.read_wall, which only accepts the baseline size.
    """
    start, count = polymesh.patch_range(mesh.folder, 'airfoil')
    check(count == spec['wall_faces'], f"The wall has {count} faces, expected {spec['wall_faces']}")
    field = polymesh.body(final/'p')
    check(bool(re.search(r'type\s+zeroGradient\s*;', polymesh.patch_entry(field, 'airfoil'))),
          'Expected zeroGradient pressure on the wall')
    p = polymesh.scalars(field.split('internalField', 1)[1].split(';', 1)[0])
    check(len(p) == spec['cells'], f"The pressure field has {len(p)} cells, expected {spec['cells']}")
    yplus = read_yplus(final/'yPlus')
    check(len(yplus) == count, 'The y+ field does not cover the wall')
    check(has_statistics(yplus, stats), 'Wall y+ differs from the final log')
    rows = []
    for face, value in enumerate(yplus, start):
        (x0, y0), (x1, y1) = sorted({mesh.points[k][:2] for k in mesh.faces[face]})
        rows.append(dict(angle=angle, side='upper' if y0+y1 > 0 else 'lower', face=face, xc=(x0+x1)/2,
                         y=(y0+y1)/2, Cp=p[mesh.owner[face]]/pressure.DYNAMIC_PRESSURE, yPlus=value,
                         ds=math.hypot(x1-x0, y1-y0), dx=x1-x0, dy=y1-y0))
    rows.sort(key=_order)
    check_rows(rows, angle, spec['surface'])
    return rows
