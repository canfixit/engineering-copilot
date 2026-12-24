# SPDX-License-Identifier: Apache-2.0
"""Mesh facts shared by the ParaView scripts."""
from pathlib import Path
import re


def mesh_cells(case):
    """Cell count recorded by blockMesh in the owner file header."""
    with open(Path(case)/'constant/polyMesh/owner') as source:
        header = source.read(2000)
    return int(re.search(r'nCells:\s*(\d+)', header)[1])
