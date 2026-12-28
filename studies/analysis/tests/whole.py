# SPDX-License-Identifier: Apache-2.0
"""Stages whose grids are whole synthetic meshes, so that a grid can pass every check of its stage."""
import functools
from pathlib import Path
import tempfile

from fixtures import VerifyCase
from studies.analysis import inputs, stage
import test_meshes


@functools.cache
def full_mesh(grid):
    """The five lists of a whole polyMesh on the design points. Synthetic, blockMesh did not make them.

    No points are designed for R, so it gets those of M with the outer end moved out.
    """
    upper = inputs.points(grid)
    if grid == 'R':
        upper = [[*line[:-1], (-40., 0.) if i == 0 else (line[-1][0], 40.)] for i, line in enumerate(upper)]
    with tempfile.TemporaryDirectory() as folder:
        test_meshes.write_mesh(Path(folder), upper, inputs.design.COUNTS.get(grid, (160,))[0])
        return {f'constant/polyMesh/{p.name}': p.read_text() for p in Path(folder).iterdir()}


def back_for_front(files):
    """The last cell lists its back face twice and has no front face."""
    name = 'constant/polyMesh/faces'
    rows = files[name].splitlines()
    assert rows[-1] == ')' and rows[-3] != rows[-2]
    rows[-3] = rows[-2]
    files[name] = '\n'.join(rows)+'\n'


class WholeMeshCase(VerifyCase):
    """Grids that pass every check, and the same ones after one contradiction. All digests are taken afterwards."""

    def grid(self, factor, name, change=None, **records_changed):
        def payload(files):
            files.update(full_mesh(name))
            if change:
                change(files)
        study = self.study({('payload', name): payload} | {
            (kind.replace('_', '-'), name if kind == 'quality' else ''): hook
            for kind, hook in records_changed.items()}, factor=factor)
        result = stage.report(study.root, study.stage_pin)
        return result['reasons'], result['grids'][name]
