# SPDX-License-Identifier: Apache-2.0
"""Render the OpenFOAM case template for one mesh variant and flow angle."""
import json
from pathlib import Path
import re

from meshing.cgrid import block_mesh_dict, vec

CASES = Path(__file__).resolve().parents[2]/'cases/naca0012'
TEMPLATE = CASES/'template'

HEADER = """FoamFile
{
    version 2.0;
    format ascii;
    class dictionary;
    object blockMeshDict;
}
"""


def render(variant, plan, grid=None):
    """Map of relative path to file content."""
    tokens = {
        'VELOCITY': vec(plan['U_m_s']),
        'LIFT_DIR': vec(plan['liftDir']),
        'DRAG_DIR': vec(plan['dragDir']),
        'WALL_K': variant.wall_k,
        'WALL_NUT': variant.wall_nut,
    }
    files = {}
    for path in sorted(TEMPLATE.rglob('*')):
        if path.is_file():
            text = path.read_text()
            files[path.relative_to(TEMPLATE).as_posix()] = re.sub(
                r'@([A-Z_]+)@', lambda m: tokens[m[1]], text)
    files['system/blockMeshDict'] = HEADER+(grid or block_mesh_dict(variant))+"\n"
    files['proposal.json'] = json.dumps(plan, indent=2)
    return files


def write(case, files):
    for name, text in files.items():
        path = case/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
