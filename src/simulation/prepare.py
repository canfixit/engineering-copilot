# SPDX-License-Identifier: Apache-2.0
"""Generate both cases, mesh once, check quality and record hashes.

Runs in the current directory. This module never starts a flow solver.
"""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

from meshing.cgrid import VARIANTS, block_mesh_dict, patch_faces
from meshing.quality import parse_check_mesh
from simulation import case_files, integrity, parameters

DICTIONARY_KEYS = dict(transportProperties='transportModel', turbulenceProperties='simulationType',
                       blockMeshDict='scale', controlDict='application', fvSchemes='ddtSchemes',
                       fvSolution='SIMPLE')
ANGLE_DEPENDENT = {'0/U', 'system/controlDict', 'proposal.json'}


def run(cwd, log, *command):
    print(cwd.name, *command, flush=True)
    path = cwd/log
    with path.open('w') as out:
        print('$', *command, file=out, flush=True)
        result = subprocess.run(command, cwd=cwd, stdout=out, stderr=subprocess.STDOUT)
    report = path.read_text(errors='replace')
    if result.returncode:
        raise RuntimeError(report[-2200:])
    return report


def check_patches(case, variant):
    text = (case/'constant/polyMesh/boundary').read_text()
    for patch, count in patch_faces(variant).items():
        if not re.search(rf'\b{patch}\s*\{{[^}}]*\bnFaces\s+{count}\s*;', text):
            raise RuntimeError(f'Unexpected face count for {patch}')


def parse_dictionaries(case):
    for folder in ('0', 'system', 'constant'):
        for path in sorted((case/folder).iterdir()):
            if path.is_file():
                run(case, f'{path.name}.log', 'foamDictionary', str(path.relative_to(case)),
                    '-entry', DICTIONARY_KEYS.get(path.name, 'dimensions'), '-value')


def check_shared_inputs(baseline, comparison):
    """The two cases may differ only in flow direction and force axes."""
    changed = {p for p in baseline.keys() | comparison.keys()
               if baseline.get(p) != comparison.get(p)}
    if changed != ANGLE_DEPENDENT:
        raise RuntimeError(f'Unexpected case differences: {changed}')


def prepare(root, variant):
    grid = block_mesh_dict(variant)
    cases = [root/f'aoa{angle}' for angle in parameters.ANGLES]
    for case in cases:
        plan = parameters.load_case(case_files.CASES/case.name/'case.json')
        case_files.write(case, case_files.render(variant, plan, grid))
    baseline, comparison = cases
    run(root, 'versions.log', 'dpkg-query', '-W', 'openfoam', 'libopenfoam')
    run(baseline, 'blockMesh.log', 'blockMesh')
    report = run(baseline, 'checkMesh.log', 'checkMesh', '-allTopology', '-allGeometry')
    quality = parse_check_mesh(report)
    (root/'mesh-quality.json').write_text(json.dumps(dict(variant=variant.name, **quality), indent=2))
    print(json.dumps(quality, indent=2), flush=True)
    if not quality['passed'] or quality['cells'] != variant.cells:
        raise RuntimeError(f'Mesh rejected. Expected Mesh OK and {variant.cells} cells. '
                           'Review aoa0/checkMesh.log.')
    check_patches(baseline, variant)
    shutil.copytree(baseline/'constant/polyMesh', comparison/'constant/polyMesh')
    for case in cases:
        parse_dictionaries(case)
    a, b = map(integrity.hashes, cases)
    check_shared_inputs(a, b)
    (root/'manifest.json').write_text(json.dumps(
        dict(status='mesh checked, solver approval pending', mesh=variant.name,
             cells=variant.cells, sha256=dict(aoa0=a, aoa5=b)), indent=2))
    print(f'PASS: {variant.cells} cells, shared mesh and parsed dictionaries. No solver launched.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--variant', choices=sorted(VARIANTS), default='revised')
    try:
        prepare(Path.cwd(), VARIANTS[parser.parse_args().variant])
    except RuntimeError as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
