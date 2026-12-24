"""Review one verified case, ask for approval, then run the solver.

Reads a prepared mesh evidence directory from /source and writes to /work.
Approval is typed by a person and bound to the manifest hash shown on screen.
"""
import argparse
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from meshing.cgrid import REVISED, vec
from simulation import integrity, parameters

SOLVER = ('/usr/bin/simpleFoam',)


class NotApproved(RuntimeError):
    pass


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def stage(source, root, angle):
    """Copy a prepared case and verify the copy. Returns the manifest hash."""
    key = f'aoa{angle}'
    for name in ('manifest.json', 'versions.log', 'aoa0/checkMesh.log'):
        integrity.require((source/name).is_file(), f'Missing {name} in the mesh evidence')
        shutil.copyfile(source/name, root/Path(name).name)
    integrity.require('Mesh OK.' in (root/'checkMesh.log').read_text(), 'Missing mesh pass')
    shutil.copytree(source/key, root/key, symlinks=True, ignore=shutil.ignore_patterns('*.log'))
    return integrity.verify(root, angle)


def describe(angle):
    plan = parameters.propose(angle)
    return '\n'.join([
        f'{angle} degrees only | {parameters.SPEED} m/s | chord {parameters.CHORD:g} m | '
        f'Re {parameters.reynolds():,.0f} | {REVISED.cells:,} cells',
        f"U (m/s) {vec(plan['U_m_s'])} drag {vec(plan['dragDir'])} lift {vec(plan['liftDir'])}",
        f'Serial simpleFoam | k-omega SST with wall functions | {parameters.ITERATIONS:,} iterations',
        'Force coefficients every iteration, fields and yPlus every 500.',
        'No solver has started.'])


def approve(root, angle, fingerprint, command, ask=input):
    """Require the exact phrase, then re-verify before recording approval."""
    phrase = f'RUN {angle}'
    if ask(f'Type {phrase} to approve this case only, or Enter to cancel: ') != phrase:
        raise NotApproved('Cancelled. No solver launched.')
    integrity.require(integrity.verify(root, angle) == fingerprint, 'Manifest changed')
    (root/'approval.json').write_text(json.dumps(dict(
        approved=phrase, at=now(), manifest_sha256=fingerprint, command=list(command))))


def execute(command, case, root):
    """Run the approved command, keeping the full log and exit status."""
    with (root/'simpleFoam.log').open('x') as log:
        with subprocess.Popen(command, cwd=case, env=dict(os.environ, PWD=str(case)),
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True) as process:
            for line in process.stdout:
                log.write(line)
                print(line, end='')
        status = process.returncode
    (root/'exit.json').write_text(json.dumps(
        dict(command=list(command), returncode=status, finished=now())))
    return status


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('angle', type=int, choices=parameters.ANGLES)
    angle = parser.parse_args().angle
    root = Path('/work')
    try:
        fingerprint = stage(Path('/source'), root, angle)
        print('Verified manifest', fingerprint)
        print((root/'versions.log').read_text())
        print(describe(angle))
        approve(root, angle, fingerprint, SOLVER)
    except (integrity.IntegrityError, NotApproved, EOFError) as error:
        sys.exit(str(error) or 'No approval received. No solver launched.')
    status = execute(SOLVER, root/f'aoa{angle}', root)
    print('Solver exit code', status, '| Run failed. Results withheld.' if status else
          '| Convergence and yPlus review pending.')
    sys.exit(status)


if __name__ == '__main__':
    main()
