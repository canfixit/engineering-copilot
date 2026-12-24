# SPDX-License-Identifier: Apache-2.0
"""SHA-256 input manifests and pre-launch verification."""
import hashlib
import json
import re

from meshing.cgrid import REVISED, vec
from simulation import parameters


class IntegrityError(RuntimeError):
    pass


def require(ok, message):
    if not ok:
        raise IntegrityError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def hashes(case):
    return {p.relative_to(case).as_posix(): digest(p)
            for p in sorted(case.rglob('*')) if p.is_file() and p.suffix != '.log'}


def mesh_hashes(files):
    return {k: v for k, v in files.items() if k.startswith('constant/polyMesh/')}


def _check_inputs(case, angle):
    """Independent check of the engineering settings, whatever the hashes say."""
    plan = parameters.propose(angle)
    require(json.loads((case/'proposal.json').read_text()) == plan, 'Unexpected proposal')
    control = (case/'system/controlDict').read_text()
    for key, value in dict(application='simpleFoam', startTime='0', deltaT='1',
                           endTime=str(parameters.ITERATIONS),
                           magUInf=f'{parameters.SPEED:g}', Aref=f'{parameters.AREA:g}',
                           lRef=f'{parameters.CHORD:g}', rhoInf=f'{parameters.RHO:g}',
                           dragDir=vec(plan['dragDir']), liftDir=vec(plan['liftDir'])).items():
        require(re.search(r'(?m)^\s*'+key+r'\s+'+re.escape(value)+r'\s*;', control),
                'Check controlDict: '+key)
    for name, token in [('0/U', f'internalField uniform {vec(plan["U_m_s"])};'),
                        ('0/k', 'kqRWallFunction'), ('0/omega', 'omegaWallFunction'),
                        ('0/nut', 'nutkWallFunction'),
                        ('constant/turbulenceProperties', 'kOmegaSST'),
                        ('constant/transportProperties', '1.5e-5')]:
        require(token in (case/name).read_text(), 'Unexpected input in '+name)
    require('freestreamPressure; freestreamValue uniform 0;' in (case/'0/p').read_text(),
            'Farfield pressure lacks freestreamValue. Regenerate the mesh evidence '
            'with scripts/generate-mesh.sh.')


def verify(root, angle):
    """Check one case against root/manifest.json and return the manifest hash."""
    key = f'aoa{angle}'
    case, path = root/key, root/'manifest.json'
    require(path.is_file() and case.is_dir(), f'Missing manifest.json or {key}')
    manifest = json.loads(path.read_text())
    expected = manifest['sha256'][key]
    require(manifest['cells'] == REVISED.cells, 'Unexpected cell count')
    require(mesh_hashes(expected) and
            mesh_hashes(expected) == mesh_hashes(manifest['sha256']['aoa0']), 'Mesh mismatch')
    require(not any(p.is_symlink() for p in case.rglob('*')), 'Unexpected link in case')
    require(hashes(case) == expected,
            'Input hash or file list changed. Stop and prepare a new review.')
    _check_inputs(case, angle)
    return digest(path)
