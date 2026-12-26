# SPDX-License-Identifier: Apache-2.0
"""What an execution plan binds, and the checks that hold it to that.

A plan is a JSON document written by the application and authorised by its SHA-256.
Nothing here starts a solver. Run as a command, it records in solver.json whether the
installed solver is the one from the OpenFOAM package.
"""
import hashlib
import json
from pathlib import Path
import re

from simulation import integrity
from simulation.integrity import require

SOLVER = ('/usr/bin/simpleFoam',)
PACKAGE = 'openfoam'
DPKG = Path('/var/lib/dpkg/info')
APP = Path(__file__).resolve().parents[2]
IMAGE_ID = re.compile(r'sha256:[0-9a-f]{64}')
# The files that decide what is prepared, launched and recorded. Any change to one of them
# ends the validity of plans made before. The images are identified separately.
BOUND = ('src', 'cases', 'backend/app', 'compose.yaml', 'scripts/common.sh',
         'scripts/generate-mesh.sh', 'scripts/run-case.sh', 'scripts/worker.sh')
# Left in the run directory by recovery, so that a launcher which comes late does nothing.
CLOSED = 'closed.txt'
# Everything that scripts/generate-mesh.sh and the worker write next to the two cases.
PREPARED = {'aoa0', 'aoa5', 'manifest.json', 'mesh-quality.json', 'versions.log', 'prepare.log',
            'image.txt', 'solver.json'}


def tree_sha256(hashes):
    """One hash for a {relative path: SHA-256} map."""
    return hashlib.sha256(''.join(f'{v}  {k}\n' for k, v in sorted(hashes.items())).encode()).hexdigest()


def code_sha256(app=APP):
    """Identity of everything in BOUND, by content. Neither Git nor file dates matter."""
    files = []
    for name in BOUND:
        found = [app/name] if (app/name).is_file() else [
            p for p in (app/name).rglob('*') if p.is_file() and '__pycache__' not in p.parts]
        require(bool(found), f'Cannot identify the code: {name} is missing')
        files += found
    return tree_sha256({p.relative_to(app).as_posix(): integrity.digest(p) for p in files})


def container_command(angle):
    """The only command that scripts/run-case.sh starts for a planned execution."""
    return ['python', '-m', 'simulation.run', str(angle),
            '--plan', '/plan.json', '--authorisation', '/authorisation.json']


def solver_identity(solver=Path(SOLVER[0]), info=DPKG):
    """Compare the solver with the checksum its Debian package was installed with."""
    listed = re.search(r'^([0-9a-f]{32})  '+re.escape(str(solver).lstrip('/'))+r'$',
                       (info/f'{PACKAGE}.md5sums').read_text(), re.M)
    # MD5 is what dpkg records. It detects a replaced file, not a deliberate forgery.
    actual = hashlib.md5(solver.read_bytes(), usedforsecurity=False).hexdigest()
    return dict(path=str(solver), sha256=integrity.digest(solver),
                matches_package=bool(listed) and listed[1] == actual)


def inspect_prepared(root, angle):
    """Verify a prepared mesh directory and return the facts a plan is built from."""
    present = {p.name for p in root.iterdir()}
    require(present == PREPARED, f'Unexpected or missing files: {sorted(present ^ PREPARED)}')
    require(not any(p.is_symlink() for p in root.rglob('*')), 'Unexpected link in the evidence')
    manifest_sha256 = integrity.verify(root, angle)
    quality = json.loads((root/'mesh-quality.json').read_text())
    require(quality['passed'] is True and 'Mesh OK.' in (root/'aoa0/checkMesh.log').read_text(),
            'The mesh did not pass checkMesh')
    files = json.loads((root/'manifest.json').read_text())['sha256'][f'aoa{angle}']
    version = re.search(r'^'+PACKAGE+r'\s+(\S+)$', (root/'versions.log').read_text(), re.M)
    require(version is not None, 'The solver package version is not recorded')
    image = (root/'image.txt').read_text().strip()
    require(bool(IMAGE_ID.fullmatch(image)), 'The image ID is not recorded')
    return dict(manifest_sha256=manifest_sha256, files=files, image=image, package=version[1],
                mesh_sha256=tree_sha256(integrity.mesh_hashes(files)), quality=quality,
                solver=json.loads((root/'solver.json').read_text()))


def check_plan(data, authorisation, angle, fingerprint, command):
    """Refuse unless a person authorised exactly this plan, and this case, command and code
    are the ones in it. Returns the plan."""
    plan, decision = json.loads(data), json.loads(authorisation)
    require((decision['decision'], decision['scope'], decision['execution_id'], decision['plan_sha256'])
            == ('approved', 'execution', plan['execution_id'], hashlib.sha256(data).hexdigest()),
            'The execution is not authorised for this plan. Nothing was launched.')
    for name, planned, actual in (
            ('angle of attack', plan['configuration']['angle_of_attack_deg'], angle),
            ('input manifest', plan['inputs']['manifest_sha256'], fingerprint),
            ('solver command', plan['command']['solver'], list(command)),
            ('container command', plan['command']['container'], container_command(angle)),
            ('code', plan['code']['sha256'], code_sha256())):
        require(planned == actual, f'The {name} differs from the execution plan. '
                                   'Nothing was launched. Request a new execution.')
    return plan


def main():
    identity = solver_identity()
    with open('solver.json', 'x') as out:
        out.write(json.dumps(identity, indent=2)+'\n')
    print('Solver', 'matches its package.' if identity['matches_package'] else
          'is not the packaged OpenFOAM solver. Results will be labelled synthetic.')


if __name__ == '__main__':
    main()
