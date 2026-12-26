# SPDX-License-Identifier: Apache-2.0
"""Review one verified case, ask for approval, then run the solver.

Reads a prepared mesh evidence directory from /source and writes to /work.
Approval is typed by a person and bound to the manifest hash shown on screen. With
--plan, the case must also match an execution plan and its authorisation from the
application. That is an extra condition. It never replaces the typed approval.
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from meshing.cgrid import REVISED, vec
from simulation import integrity, launch, parameters
from simulation.launch import SOLVER

NOT_APPROVED = 3  # Exit status when nobody typed the phrase.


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


def require_open(root):
    integrity.require(not (root/launch.CLOSED).exists(),
                      'Recovery has closed this execution. No solver launched.')


def approve(root, angle, fingerprint, command, ask=input, **plan):
    """Require the exact phrase, then re-verify before recording approval."""
    phrase = f'RUN {angle}'
    if ask(f'Type {phrase} to approve this case only, or Enter to cancel: ') != phrase:
        raise NotApproved('Cancelled. No solver launched.')
    integrity.require(integrity.verify(root, angle) == fingerprint, 'Manifest changed')
    require_open(root)
    (root/'approval.json').write_text(json.dumps(dict(
        approved=phrase, at=now(), manifest_sha256=fingerprint, command=list(command), **plan)))


def check_approval(root, angle, command):
    """Refuse to launch unless the approval matches this exact case and command."""
    path = root/'approval.json'
    if not path.is_file():
        raise NotApproved('No approval recorded. No solver launched.')
    record = json.loads(path.read_text())
    if (record['approved'] != f'RUN {angle}' or record['command'] != list(command)
            or record['manifest_sha256'] != integrity.verify(root, angle)):
        raise NotApproved('Approval does not match the current inputs. No solver launched.')


def execute(command, root, angle):
    """Run the approved command. Every outcome after launch leaves an exit record."""
    check_approval(root, angle, command)
    require_open(root)
    case, status, failure, started = root/f'aoa{angle}', None, {}, now()
    with (root/'simpleFoam.log').open('x') as log:
        try:
            try:
                process = subprocess.Popen(
                    command, cwd=case, env=dict(os.environ, PWD=str(case)), text=True, errors='replace',
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            except OSError as error:
                status, failure = 127, dict(error=f'Solver could not run: {error}')
                return status
            with process:
                try:
                    for line in process.stdout:
                        log.write(line)
                        print(line, end='')
                    log.flush()  # A log that cannot be written is not a successful run.
                except BaseException:
                    process.kill()
                    raise
            status = process.returncode
        except BaseException as error:
            failure = dict(error=f'Interrupted: {type(error).__name__}')
            raise
        finally:
            (root/'exit.json').write_text(json.dumps(
                dict(command=list(command), returncode=status, started=started, finished=now(), **failure)))
    return status


def review_and_run(source, root, angle, command=SOLVER, ask=input, plan=None,
                   authorisation=None):
    """Stage, verify, describe, approve and execute one case. plan and
    authorisation are the bytes of those files."""
    fingerprint, bound = stage(source, root, angle), {}
    if plan is not None:
        execution = launch.check_plan(plan, authorisation, angle, fingerprint, command)['execution_id']
        bound = dict(execution_id=execution, plan_sha256=hashlib.sha256(plan).hexdigest())
        print('Execution', execution, '\nPlan', bound['plan_sha256'])
    print('Verified manifest', fingerprint)
    print((root/'versions.log').read_text())
    print(describe(angle))
    approve(root, angle, fingerprint, command, ask, **bound)
    return execute(command, root, angle)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('angle', type=int, choices=parameters.ANGLES)
    parser.add_argument('--plan', type=Path, help='authorised execution plan')
    parser.add_argument('--authorisation', type=Path, help='the decision about that plan')
    args = parser.parse_args()
    if bool(args.plan) != bool(args.authorisation):
        parser.error('--plan and --authorisation belong together')
    try:
        status = review_and_run(Path('/source'), Path('/work'), args.angle,
                                plan=args.plan and args.plan.read_bytes(),
                                authorisation=args.authorisation and args.authorisation.read_bytes())
    except integrity.IntegrityError as error:
        sys.exit(str(error))
    except (NotApproved, EOFError) as error:
        print(str(error) or 'No approval received. No solver launched.', file=sys.stderr)
        sys.exit(NOT_APPROVED)
    print('Solver exit code', status, '| Run failed. Results withheld.' if status else
          '| Convergence and yPlus review pending.')
    sys.exit(1 if status else 0)


if __name__ == '__main__':
    main()
