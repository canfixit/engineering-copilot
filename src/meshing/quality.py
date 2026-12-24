# SPDX-License-Identifier: Apache-2.0
"""checkMesh report parsing and location of flagged cells."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import re

from meshing import polymesh

NUMBER = r'([-+0-9.eE]+)'


def _find(pattern, report, kind=float):
    match = re.search(pattern, report)
    return kind(match[1].rstrip('.,')) if match else None


def parse_check_mesh(report):
    """Key metrics from a checkMesh -allTopology -allGeometry log."""
    return dict(
        cells=_find(r'(?m)^\s*cells:\s+(\d+)\s*$', report, int),
        passed=bool(re.search(r'(?m)^Mesh OK\.\s*$', report)),
        failed_checks=_find(r'Failed (\d+) mesh checks', report, int) or 0,
        max_aspect_ratio=_find(r'[Mm]ax aspect ratio\s*[:=]\s*'+NUMBER, report),
        high_aspect_ratio_cells=_find(r'Max aspect ratio: \S+ number of cells (\d+)', report, int) or 0,
        min_determinant=_find(r'Cell determinant \(wellposedness\) : minimum: '+NUMBER, report),
        small_determinant_cells=_find(r'small determinant \(< 0\.001\) found, number of cells: (\d+)',
                                      report, int) or 0,
        max_non_orthogonality_deg=_find(r'Mesh non-orthogonality Max: '+NUMBER, report),
        max_skewness=_find(r'Max skewness = '+NUMBER, report),
    )


def _region(x):
    for limit, name in ((0, 'x < 0'), (1, '0 <= x < 1'), (2, '1 <= x < 2'), (10, '2 <= x < 10')):
        if x < limit:
            return name
    return 'x >= 10'


def locate_flagged(mesh, cell_set='underdeterminedCells'):
    """Where a checkMesh cell set sits, by patch, streamwise region and stretch."""
    flagged = set(polymesh.labels(mesh/'sets'/cell_set))
    points, faces = polymesh.points(mesh), polymesh.faces(mesh)
    owner, neighbour = polymesh.labels(mesh/'owner'), polymesh.labels(mesh/'neighbour')
    if len(faces) != len(owner):
        raise ValueError('Face count mismatch')
    vertices = {cell: set() for cell in flagged}
    for i, face in enumerate(faces):
        for cell in (owner[i], neighbour[i] if i < len(neighbour) else -1):
            if cell in vertices:
                vertices[cell].update(face)
    patches = {}
    for patch in ('airfoil', 'farfield', 'outlet'):
        start, count = polymesh.patch_range(mesh, patch)
        adjacent = set(owner[start:start+count])
        patches[patch] = dict(flagged=len(adjacent & flagged), adjacent=len(adjacent))
    regions, ratios = Counter(), []
    for cell, ids in vertices.items():
        corners = {points[j][:2] for j in ids}
        if len(corners) != 4:
            raise ValueError(f'Expected extruded quadrilateral in cell {cell}')
        x, y = (sum(p[k] for p in corners)/4 for k in (0, 1))
        regions[_region(x)] += 1
        ordered = sorted(corners, key=lambda p: math.atan2(p[1]-y, p[0]-x))
        edges = [math.dist(p, ordered[k-1]) for k, p in enumerate(ordered)]
        ratios.append((max(edges)/min(edges), cell, x, y))
    ratios.sort()
    result = dict(cell_set=cell_set, flagged=len(flagged), patches=patches, regions=dict(regions))
    if ratios:
        ratio, cell, x, y = ratios[-1]
        result.update(median_edge_ratio=ratios[len(ratios)//2][0],
                      most_stretched=dict(edge_ratio=ratio, cell=cell, x=x, y=y))
    return result


def main():
    parser = argparse.ArgumentParser(description='Summarise a prepared mesh. Read-only.')
    parser.add_argument('case', type=Path, help='case directory containing checkMesh.log')
    case = parser.parse_args().case
    result = parse_check_mesh((case/'checkMesh.log').read_text())
    if (case/'constant/polyMesh/sets/underdeterminedCells').is_file():
        result['small_determinant_location'] = locate_flagged(case/'constant/polyMesh')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
