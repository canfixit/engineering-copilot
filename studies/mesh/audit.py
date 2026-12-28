# SPDX-License-Identifier: Apache-2.0
"""Generate the closed designs, run the mesh checks and keep the evidence, passed or not.

Writes one new `meshes` directory in the layout of docs/adr/0004-study-isolation.md. It holds
mesh files and records only: no fields, no solver settings, no case. Start it with
scripts/study-mesh.sh.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import datetime, timezone
import gc
import json
import math
import multiprocessing
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid

from meshing import polymesh, quality
from simulation import case_files, integrity, launch
from studies.mesh import designs
from studies.mesh.measure import Mesh, measure, shared_part

APP = Path(__file__).resolve().parents[2]
BASELINE = APP/'results/baseline/provenance/input-manifest.json'
PROTOCOL = APP/'docs/m12-protocol.md'
CODE = ('studies/mesh/*.py', 'scripts/study-mesh.sh', 'scripts/common.sh', 'src/**/*.py', 'cases/**/*')
VERSIONS = ['dpkg-query', '-W', 'openfoam', 'libopenfoam']
BLOCK = ['blockMesh']
CHECK = ['checkMesh', '-allTopology', '-allGeometry']
PARSE = ['foamDictionary', 'system/blockMeshDict', '-entry', 'scale', '-value']
METRICS = ('cells', 'wall_faces', 'min_volume_m3', 'max_aspect', 'min_determinant', 'max_nonorth_deg',
           'max_skew', 'failed_checks', 'high_aspect_cells', 'low_determinant_cells')
WORKERS = 4  # grids audited at the same time, once M is done
SERIES = dict(grid=('C', 'M', 'F'), height=('M', 'H'), radius=('M', 'R'), downstream=('M', 'D'))


def write(path, record):
    """Write one record once. An existing file is never replaced."""
    with path.open('x') as out:
        json.dump(record, out, indent=2, allow_nan=False)
        out.write('\n')


def scratch_settings():
    """What the mesh tools need to start. Names no solver, and never leaves the scratch directory."""
    precision = re.search(r'\bwritePrecision\s+(\d+)\s*;', (case_files.TEMPLATE/'system/controlDict').read_text())[1]
    head = 'FoamFile {{ version 2.0; format ascii; class dictionary; object {}; }}\n'
    return {'controlDict': head.format('controlDict')+'application blockMesh; startFrom startTime; startTime 0; '
            'stopAt endTime; endTime 0; deltaT 1; writeControl timeStep; writeInterval 1; '
            f'writeFormat ascii; writePrecision {precision};\n',
            'fvSchemes': head.format('fvSchemes')+'ddtSchemes {} gradSchemes {} divSchemes {} laplacianSchemes {} '
            'interpolationSchemes {} snGradSchemes {}\n',
            'fvSolution': head.format('fvSolution')}


class Tools:
    """Runs the mesh tools and keeps each command, exit code, log and cost."""

    def __init__(self, logs, prefix=''):
        self.logs, self.prefix, self.commands, self.exits, self.costs = logs, prefix, [], [], []

    def run(self, cwd, name, command):
        path = self.logs/f'{self.prefix}{name}.log'
        started, cost = time.monotonic(), {}
        with path.open('x') as out:
            try:
                process = subprocess.Popen(command, cwd=cwd, stdout=out, stderr=subprocess.STDOUT)
            except OSError as error:
                out.write(f'{command[0]} could not be started: {error.strerror}\n')
                code = 127  # as a shell reports it
            else:
                _, status, usage = os.wait4(process.pid, 0)
                code = process.returncode = os.waitstatus_to_exitcode(status)
                cost = dict(cpu_s=round(usage.ru_utime+usage.ru_stime, 3), peak_rss_kib=usage.ru_maxrss)
        self.commands.append(list(command))
        self.exits.append(code)
        self.costs.append(dict(log=path.name, elapsed_s=round(time.monotonic()-started, 3), **cost))
        return path.read_text(errors='replace')


def generate(text, tools):
    """blockMesh and checkMesh in a scratch directory. Returns it and the checkMesh report."""
    work = Path(tempfile.mkdtemp(prefix='mesh-'))
    (work/'system').mkdir()
    for name, content in (scratch_settings() | {'blockMeshDict': text}).items():
        (work/'system'/name).write_text(content)
    report = ''
    tools.run(work, 'foamDictionary', PARSE)
    if tools.exits[-1] == 0:
        tools.run(work, 'blockMesh', BLOCK)
        if tools.exits[-1] == 0:
            report = tools.run(work, 'checkMesh', CHECK)
    return work, report


def is_mesh(name):
    return name.startswith('constant/polyMesh/') or name == 'system/blockMeshDict'


def mesh_files(work):
    return {k: v for k, v in integrity.hashes(work).items() if is_mesh(k)}


def read_metrics(report):
    """Contract metrics from a checkMesh report. What the report does not say is None."""
    parsed = quality.parse_check_mesh(report)
    verdict = parsed['passed'] or re.search(r'Failed \d+ mesh checks', report)
    volume = re.search(r'Min volume = ([-+0-9.eE]+)', report)
    result = dict(cells=parsed['cells'], wall_faces=None,
                  min_volume_m3=float(volume[1].rstrip('.')) if volume else None,
                  max_aspect=parsed['max_aspect_ratio'], min_determinant=parsed['min_determinant'],
                  max_nonorth_deg=parsed['max_non_orthogonality_deg'], max_skew=parsed['max_skewness'],
                  # The parser counts an absent warning as zero. That only holds for a finished report.
                  failed_checks=parsed['failed_checks'] if verdict else None,
                  high_aspect_cells=parsed['high_aspect_ratio_cells'] if verdict else None,
                  low_determinant_cells=parsed['small_determinant_cells'] if verdict else None)
    return {k: v if v is None or math.isfinite(v) else None for k, v in result.items()}, parsed['passed']


def judge(spec, metrics, passed):
    """Reasons to reject a mesh. The limits themselves are those of checkMesh."""
    reasons = [f'No finite {name}' for name in METRICS if metrics[name] is None]
    if not passed:
        reasons.append('checkMesh does not report Mesh OK')
    for name in ('cells', 'wall_faces'):
        if metrics[name] is not None and metrics[name] != spec[name]:
            reasons.append(f'{metrics[name]} {name}, expected {spec[name]}')
    for name in ('failed_checks', 'high_aspect_cells', 'low_determinant_cells'):
        if metrics[name]:
            reasons.append(f'{metrics[name]} {name}')
    if metrics['min_volume_m3'] is not None and metrics['min_volume_m3'] <= 0:
        reasons.append('A cell has no positive volume')
    return reasons


def flagged_cells(mesh):
    """Sets that checkMesh wrote, and where the cells with a small determinant are."""
    folder = mesh/'sets'
    found = {p.name: len(polymesh.labels(p)) for p in sorted(folder.iterdir())} if folder.is_dir() else {}
    return dict(sets=found, small_determinant=quality.locate_flagged(mesh)
                if 'underdeterminedCells' in found else None)


def audit_text(design, text, out, image, reference=None):
    """Audit one dictionary against one design. Returns (quality record, costs, shared parts).

    `reference` holds the shared parts of M. The tools finish before the mesh is read, because
    Linux counts the memory of this process as the tools' own.
    """
    started = time.monotonic()
    out.mkdir()
    payload = out/'payload'
    (payload/'logs').mkdir(parents=True)
    tools, repeat, spec, shared = Tools(payload/'logs'), Tools(payload/'logs', 'repeat-'), design.spec(), {}
    tools.run(payload, 'versions', VERSIONS)
    with ThreadPoolExecutor(2) as pool:
        (work, report), (again, _) = pool.map(lambda t: generate(text, t), (tools, repeat))
    files, repeated = mesh_files(work), mesh_files(again)
    # Two generations that differ are both evidence. Equal ones are kept once.
    for source, target, names in ((work, payload, files), (again, payload/'repeat', repeated if repeated != files else ())):
        for name in names:
            (target/name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source/name, target/name)
    shutil.rmtree(work)
    shutil.rmtree(again)
    commands, exits = tools.commands+repeat.commands, tools.exits+repeat.exits
    metrics, passed = read_metrics(report)
    # Every key is always there. What could not be found out stays None.
    record = dict(grid=design.grid, changed_from_M=designs.changed(design)) | dict.fromkeys(
        ('geometry', 'checkMesh_flags', 'flagged_cells', 'shared_with_M', 'baseline_identical'))
    reasons = [f'{" ".join(c)} exited with {e}' for c, e in zip(commands, exits) if e]
    if repeated != files:
        reasons.append('A repeated generation gave a different mesh. Both are kept')
    if tools.exits[-1] == 0:
        folder = payload/'constant/polyMesh'
        gc.disable()  # millions of small tuples and no cycles
        try:
            mesh = Mesh(folder)
            metrics['wall_faces'] = mesh.patches['airfoil'][1]
            record['geometry'], found = measure(mesh, design)
            reasons += found
            record['checkMesh_flags'] = [s.strip() for s in report.splitlines() if re.match(r'\s*\*+[A-Z]', s)]
            record['flagged_cells'] = flagged_cells(folder)
            if not found:
                record['shared_with_M'] = shared = shared_part(mesh, design)
                for region, part in shared.items():
                    if design.grid != 'M' and (reference or {}).get(region) != part:
                        reasons.append(f'The mesh does not keep {region}')
        except (ValueError, KeyError, IndexError) as error:
            reasons.append(f'The mesh could not be read: {error}')
        finally:
            gc.enable()
    if design.grid == 'M':
        published = json.loads(BASELINE.read_text())
        record['baseline_identical'] = {case: files == {
            k: v for k, v in published[case].items() if is_mesh(k)} for case in ('aoa0', 'aoa5')}
        if not all(record['baseline_identical'].values()):
            reasons.append('M is not the mesh of the solved baseline')
    reasons = judge(spec, metrics, passed)+reasons
    write(payload/'geometry.json', dict(schema='m12/mesh-geometry/1', **record))
    result = dict(schema='m12/quality/1', grid=design.grid, mesh=spec, image_id=image, commands=commands,
                  exits=exits, mesh_manifest=inventory(payload), metrics=metrics, reasons=reasons,
                  passed=not reasons)
    write(out/'quality.json', result)
    costs = dict(tools=tools.costs+repeat.costs, audit_elapsed_s=round(time.monotonic()-started, 3),
                 payload_bytes=sum(p.stat().st_size for p in payload.rglob('*') if p.is_file()),
                 mesh_bytes=sum((payload/k).stat().st_size for k in files))
    return result, costs, shared


def inventory(folder):
    """Digest of every regular file, logs included."""
    return {p.relative_to(folder).as_posix(): integrity.digest(p) for p in sorted(folder.rglob('*')) if p.is_file()}


def series_status(results):
    """Which comparisons these meshes could serve. One bad member withholds its whole series."""
    status = {}
    for factor, roles in SERIES.items():
        reasons = [f'{g} was not audited' if g not in results else f'{g} was rejected'
                   for g in roles if g not in results or not results[g]['passed']]
        entry = dict(roles=roles, status='withheld' if reasons else 'mesh_passed', reasons=reasons, size_ratios=None)
        if factor == 'grid' and not reasons:
            cells = [results[g]['metrics']['cells'] for g in roles]
            entry['size_ratios'] = [math.sqrt(b/a) for a, b in zip(cells, cells[1:])]
        status[factor] = entry
    return status


def code_sha256():
    """Identity of everything that decides a mesh. Separate from the launch identity in simulation.launch."""
    files = [p for pattern in CODE for p in APP.glob(pattern) if p.is_file()]
    return launch.tree_sha256({p.relative_to(APP).as_posix(): integrity.digest(p) for p in files})


def check_identity(study, revision, image, parent):
    if str(uuid.UUID(study)) != study or revision < 1 or not launch.IMAGE_ID.fullmatch(image):
        raise ValueError('Expected a canonical study ID, a positive revision and an image ID')
    if (revision > 1) != (parent is not None):
        raise ValueError('A revision after the first names the provenance of the one before it')


def seal(root, study, revision, image, parent, status, commands):
    """Write provenance.json as the last file of a stage and make the stage read-only.

    `incomplete` means that a grid has no quality record or that the audit was interrupted.
    """
    versions = root/'M/payload/logs/versions.log'
    write(root/'provenance.json', dict(
        schema='m12/mesh-provenance/1', study_id=study, revision=revision, status=status, parent_sha256=parent,
        created_utc=datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), image_id=image,
        code_sha256=code_sha256(), tool_versions=versions.read_text().splitlines() if versions.is_file() else [],
        protocol_doc_sha256=integrity.digest(PROTOCOL), baseline_manifest_sha256=integrity.digest(BASELINE),
        commands=commands, files=inventory(root)))
    for path in root.rglob('*'):
        if path.is_file():
            path.chmod(0o444)


def close(output, study, revision, image, parent=None):
    """Seal what an interrupted audit left behind, unchanged. Its grids serve no series."""
    check_identity(study, revision, image, parent)
    root = Path(output)/'meshes'
    root.mkdir(exist_ok=True)
    seal(root, study, revision, image, parent, 'incomplete', [['scripts/study-mesh.sh', 'close', study, str(revision)]])


def end_group(group, patience=10):
    """Kill the tools that a dead worker left running, or they would go on writing into a sealed stage."""
    deadline = time.monotonic()+patience
    while time.monotonic() < deadline:
        try:
            os.killpg(group, signal.SIGKILL)
            os.waitpid(-group, 0)  # as process 1 of the container, this one inherits them
        except ProcessLookupError:
            return
        except ChildProcessError:
            time.sleep(.05)
    raise RuntimeError('Tools of a stopped audit are still running, so this stage is not sealed')


def isolated(*arguments):
    """audit_text in a process group of its own. Returns its result, or the reason why there is none.

    A new process for each grid, or the tools of the next one would be charged with its memory. If
    it is killed, only this grid is lost.
    """
    with ProcessPoolExecutor(1, multiprocessing.get_context('spawn'), initializer=os.setpgrp) as pool:
        group = pool.submit(os.getpid).result()
        try:
            return pool.submit(audit_text, *arguments).result()
        except Exception as error:
            reason = f'The audit of this grid stopped, {type(error).__name__}. It has no quality record'
    end_group(group)
    return reason


def audit(output, grids, study, revision, image, parent=None):
    """Audit M and the named grids into output/meshes, which must not exist. Returns the summary."""
    check_identity(study, revision, image, parent)
    chosen = [designs.design(g) for g in designs.DESIGNS if g == 'M' or g in grids]
    if len(set(grids) | {'M'}) != len(chosen):
        raise ValueError(f'The designs are {", ".join(designs.DESIGNS)}')
    root = Path(output)/'meshes'
    root.mkdir()
    started, results, costs = time.monotonic(), {}, {}

    def keep(design, outcome):
        """Take over one outcome and return the parts it shares with M."""
        grid, shared = design.grid, None
        if isinstance(outcome, str):
            results[grid] = dict(passed=False, reasons=[outcome])
        else:
            results[grid], costs[grid], shared = outcome
        print(f'{grid}: {design.spec()["cells"]:,} cells', flush=True)
        for reason in results[grid]['reasons'] or ['passed']:
            print(f'    {reason}', flush=True)
        return shared

    def arguments(design, reference=None):
        return design, designs.dictionary(design), root/design.grid, image, reference

    medium, *others = chosen
    reference = keep(medium, isolated(*arguments(medium)))
    with ThreadPoolExecutor(WORKERS) as pool:
        # Largest first, so that the long one does not run alone at the end.
        queued = {d.grid: pool.submit(isolated, *arguments(d, reference))
                  for d in sorted(others, key=lambda d: -d.spec()['cells'])}
        for design in others:
            keep(design, queued[design.grid].result())
    identity = dict(study_id=study, revision=revision)
    records = {g: root/g/'quality.json' for g in results}
    summary = dict(schema='m12/mesh-summary/1', **identity, scope='Mesh checks only. No case, approval or solver run.',
                   grids={g: dict(passed=r['passed'], reasons=r['reasons'],
                                  quality_sha256=integrity.digest(records[g]) if g in costs else None)
                          for g, r in results.items()},
                   series=series_status(results), design_review='pending', physical_validation='not_validated')
    write(root/'summary.json', summary)
    write(root/'costs.json', dict(schema='m12/mesh-costs/1', **identity, measured='Mesh tools and audit only. '
                                  'Says nothing about solver time or memory.', workers=WORKERS,
                                  elapsed_s=round(time.monotonic()-started, 3), grids=costs))
    seal(root, study, revision, image, parent, 'complete' if costs.keys() == results.keys() else 'incomplete',
         [['scripts/study-mesh.sh', 'audit', study, str(revision), *results]])
    return summary


def main():
    parser = argparse.ArgumentParser(description='Mesh-only audit of the closed M12 designs. Never starts a solver.')
    parser.add_argument('--study', required=True)
    parser.add_argument('--revision', type=int, required=True)
    parser.add_argument('--image', required=True)
    parser.add_argument('--close', action='store_true', help='only seal an interrupted revision')
    parser.add_argument('grids', nargs='*')
    args = parser.parse_args()
    parent = Path('/parent.json')
    parent = integrity.digest(parent) if parent.is_file() else None
    if args.close:
        close('/output', args.study, args.revision, args.image, parent)
        print('Closed as incomplete. Its files are kept and no series can use them.')
        return
    summary = audit('/output', args.grids or list(designs.DESIGNS), args.study, args.revision, args.image, parent)
    rejected = [g for g, r in summary['grids'].items() if not r['passed']]
    if rejected:
        sys.exit(f'Rejected: {", ".join(rejected)}. The evidence is kept and their series are withheld.')
    print('PASS: every mesh passed its checks. No solver was started and no case was written.')


if __name__ == '__main__':
    main()
