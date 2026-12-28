# SPDX-License-Identifier: Apache-2.0
"""Builds a SYNTHETIC study revision in a temporary directory. No solver or mesh tool made it.

Runs are labelled `synthetic`, the pressure is an invented function and the mesh lists only
the wall faces, so the verifier must always refuse the result. The records are otherwise
consistent. Hooks change one record or file before the digests are taken, as a careful forger
would. Changes made after `build` leave the digests stale.
"""
import functools
import hashlib
import json
import math
from pathlib import Path
import re
import tempfile
import unittest

from geometry.naca0012 import upper_wall
from meshing.cgrid import REVISED, block_mesh_dict, vec
from postprocessing import plots
from simulation import case_files, parameters
from simulation.launch import tree_sha256
from studies.analysis import design, inputs as design_inputs, meshes, runs, stage, verify, wall
from validation import convergence, moment, pressure
from validation.convergence import Withheld

STUDY = '00000000-0000-4000-8000-0000000000aa'
IMAGE = 'sha256:'+'1'*64
COEFFICIENTS = 'postProcessing/coefficients/0/coefficient.dat'
WALL_HISTORY = 'postProcessing/wallResolution/0/yPlus.dat'
SOLVER = 'openfoam 1912.200626-1+b1'
HEAD = 'FoamFile\n{{\n version 2.0;\n format ascii;\n class {};\n object {};\n}}\n'
KINDS = dict(U=('Vector', '0 1 -1'), p=('Scalar', '0 2 -2'), k=('Scalar', '0 2 -2'), omega=('Scalar', '0 0 -1'),
             nut=('Scalar', '0 2 -1'), yPlus=('Scalar', '0 0 0'))
CHECK_LOG = """SYNTHETIC checkMesh report
    cells:            {cells}
    Max aspect ratio = 20 OK.
    Min volume = 1e-07. Max volume = 1.  Total volume = 1800.  Cell volumes OK.
    Mesh non-orthogonality Max: 45 average: 20
    Max skewness = 1 OK.
    Cell determinant (wellposedness) : minimum: 0.002 average: 0.2

Mesh OK.
"""

# The studies share a few identical logs. Each distinct exit record and log is assessed once.
_assessed, _read_history = {}, runs.read_history


def _read_once(raw, angle):
    key = angle, *((raw/n).read_bytes() if (raw/n).is_file() else None for n in ('exit.json', 'simpleFoam.log'))
    if key not in _assessed:
        _assessed[key] = _read_history(raw, angle)
    return _assessed[key]


runs.read_history = _read_once
parse_history = functools.cache(convergence.parse_history)


def sha(data):
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


def identifier(n):
    return f'00000000-0000-4000-8000-{n:012x}'


@functools.cache
def grid_dictionary():
    return block_mesh_dict(REVISED)


@functools.cache
def surface(count, angle):
    """Invented wall rows on the real section."""
    vertices, rows, face = upper_wall(count), [], 0
    for side, sign in (('upper', 1), ('lower', -1)):
        for (x0, y0), (x1, y1) in zip(vertices, vertices[1:]):
            xc = (x0+x1)/2
            rows.append(dict(angle=angle, side=side, face=face, xc=xc, y=sign*(y0+y1)/2,
                             p=450*(1-xc)*(.5-sign*.1*angle*(1-xc)), yPlus=40+10*xc, dx=x1-x0, dy=sign*(y1-y0)))
            face += 1
    return rows


def poly_mesh(count):
    vertices, points, faces = upper_wall(count), [], []
    for sign in (1, -1):
        for (x0, y0), (x1, y1) in zip(vertices, vertices[1:]):
            faces.append(vec(range(len(points), len(points)+4)))
            points += [f'({x!r} {sign*y!r} {z})' for x, y, z in ((x0, y0, 0), (x1, y1, 0), (x1, y1, 1), (x0, y0, 1))]

    def listing(name, rows):
        return HEAD.format('list', name)+f'{len(rows)}\n(\n'+'\n'.join(map(str, rows))+'\n)\n'

    patches = f'airfoil {{ type wall; nFaces {len(faces)}; startFace 0; }}\n'
    return dict(points=listing('points', points), faces=listing('faces', faces),
                owner=listing('owner', range(len(faces))), neighbour=listing('neighbour', []),
                boundary=HEAD.format('polyBoundaryMesh', 'boundary')+'1\n(\n'+patches+')\n')


def start(iteration):
    """An invented start-up offset of both coefficients. A constant history cannot be drawn."""
    return .01 if iteration <= 100 else 0.


@functools.cache
def raw_files(count, cells, angle):
    rows = surface(count, angle)
    solved = [dict(r, Cp=r['p']/450) for r in rows]
    load, cm = pressure.coefficients(solved, angle), moment.moment_z(solved)
    yplus = [r['yPlus'] for r in rows]
    y_line = (f'    patch airfoil y+ : min = {min(yplus)!r}, max = {max(yplus)!r}, '
              f'average = {sum(yplus)/len(yplus)!r}\n')
    step = ('Time = {0}\n\n'
            'smoothSolver:  Solving for Ux, Initial residual = 1e-07, Final residual = 1e-9, No Iterations 2\n'
            'smoothSolver:  Solving for Uy, Initial residual = 1e-07, Final residual = 1e-9, No Iterations 2\n'
            'GAMG:  Solving for p, Initial residual = 1e-06, Final residual = 1e-9, No Iterations 3\n'
            'GAMG:  Solving for p, Initial residual = 1e-08, Final residual = 1e-9, No Iterations 3\n'
            'time step continuity errors : sum local = 1e-10, global = 0, cumulative = 0\n'
            'smoothSolver:  Solving for omega, Initial residual = 1e-07, Final residual = 1e-9, No Iterations 2\n'
            'smoothSolver:  Solving for k, Initial residual = 1e-07, Final residual = 1e-9, No Iterations 2\n'
            '    Cd       : {1!r}\t(pressure: {2!r}\tviscous: 0.006)\n'
            '    Cl       : {3!r}\t(pressure: {3!r}\tviscous: 0)\n'
            f'    CmPitch       : {-cm!r}\t(pressure: {-cm!r}\tviscous: 0)\n\n')
    log = 'SYNTHETIC log, no solver ran\n'+''.join(
        step.format(i, load['Cd']+.006+start(i), load['Cd']+start(i), load['Cl']+start(i))
        + (y_line if i in runs.TIMES else '') for i in range(1, 2001))+'End\n\n'
    plan, case = parameters.propose(angle), f'aoa{angle}'
    axes = '\n'.join(f'# {name} : {vec(value)}' for name, value in dict(
        dragDir=plan['dragDir'], liftDir=plan['liftDir'], pitchAxis=(0, 0, -1), CofR=(.25, 0, 0)).items())
    files = {'exit.json': json.dumps(dict(returncode=0)), 'simpleFoam.log': log,
             f'{case}/{COEFFICIENTS}': f'{axes}\n# magUInf : 30\n# lRef : 1\n# Aref : 1\n# Time\tCd\tCs\tCl\tCmPitch\n'
             + ''.join(f"{i}\t{load['Cd']+.006+start(i)!r}\t0\t{load['Cl']+start(i)!r}\t{-cm!r}\n" for i in range(1, 2001)),
             f'{case}/{WALL_HISTORY}': '# y+ ()\n# Time\tpatch\tmin\tmax\taverage\n'+''.join(
                 f'{time}\tairfoil\t{min(yplus)!r}\t{max(yplus)!r}\t{sum(yplus)/len(yplus)!r}\n' for time in runs.TIMES)}
    wall_yplus = (f'boundaryField\n{{\n airfoil\n {{\n type calculated;\n value nonuniform List<scalar>\n{len(rows)}\n(\n'
                  + '\n'.join(map(repr, yplus))+'\n)\n;\n }\n}\n')
    for time in runs.TIMES:
        for name, (kind, dimensions) in KINDS.items():
            value = f'({time} 0 0)' if name == 'U' else time
            files[f'{case}/{time}/{name}'] = (
                HEAD.format(f'vol{kind}Field', f'{name};\n location "{time}"')+f'dimensions [{dimensions} 0 0 0 0];\n'
                f'internalField uniform {value};\n'+(wall_yplus if name == 'yPlus' else ''))
    wall_p = '\n'.join(repr(r['p']) for r in rows)
    files[f'{case}/2000/p'] = files[f'{case}/2000/p'].replace(
        'uniform 2000;\n', f'nonuniform List<scalar>\n{cells}\n(\n'+wall_p+'\n0'*(cells-len(rows))
        + '\n)\n;\nboundaryField\n{\n airfoil { type zeroGradient; }\n}\n')
    return files


def table(rows, columns):
    return '\r\n'.join([','.join(columns)]+[','.join(str(r[k]) for k in columns) for r in rows])+'\r\n'


class Study:
    """One series at one angle. `hooks` maps (kind, name) to a function that edits in place."""

    def __init__(self, parent, factor='intensity', angle=5, hooks=None, before=None):
        """`before` maps the provenance records of revision 1 to their text. The study is then revision 2."""
        self.revision, before = 2 if before else 1, before or {}
        self.root, self.factor, self.angle = Path(parent)/STUDY/str(self.revision), factor, angle
        for path, text in before.items():
            self.write(f'../1/{path}', text)
        digests = {path: sha(text) for path, text in before.items()}
        self.stage_parent = digests.get('meshes/provenance.json')
        self.parent = digests.get('provenance.json', self.stage_parent)
        self.roles, self.hooks, self.used = design.SERIES[factor], hooks or {}, set()
        self.build()
        assert self.used == set(self.hooks), f'Unused hooks: {set(self.hooks)-self.used}'

    def hook(self, kind, name, value):
        if (kind, name) in self.hooks:
            self.used.add((kind, name))
            self.hooks[kind, name](value)
        return value

    def record(self, path, kind, name, **fields):
        fields = self.hook(kind, name, dict(schema=f'm12/{kind}/1', **fields))
        return self.write(path, json.dumps(fields, indent=1))

    def write(self, path, text):
        path = self.root/path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode())
        return sha(text)

    def write_all(self, folder, files):
        return {name: self.write(f'{folder}/{name}', text) for name, text in sorted(files.items())}

    def inputs(self, role):
        grid = design.expected(role, self.angle)['mesh']
        files = case_files.render(REVISED, parameters.propose(self.angle), grid_dictionary())
        files |= {f'constant/polyMesh/{k}': v for k, v in poly_mesh(grid['surface']).items()}
        if grid['grid'] != 'M':
            files['system/blockMeshDict'] = design_inputs.dictionary(grid['grid']) if grid['grid'] in 'CFH' else (
                files['system/blockMeshDict']+f"// synthetic stand-in for grid {grid['grid']}\n")
        if role == 'I':
            files['0/k'] = files['0/k'].replace('0.00135', '0.0054')
            files['0/omega'] = files['0/omega'].replace('6.7082039325', '13.416407865')
        return self.hook('inputs', role, files)

    def build(self):
        angle, common = self.angle, dict(image_id=IMAGE, solver_version=SOLVER)
        reference = design.expected('M', angle)
        template = design.template_manifest()
        reference_sha = self.record('reference.json', 'reference', '', template_manifest=template,
                                    physics=reference['physics'], numerics=reference['numerics'])
        targets_sha = self.record(
            'targets.json', 'targets', '', intended_use='Synthetic test, not a reviewed budget',
            rules_sha256=verify.protocol_doc_sha256(),
            budgets={k: dict(unit='1', angles_deg=[0, 5], absolute_budget=2*v, screen_limit=v)
                     for k, v in (('Cl', .005), ('Cd', .0002))})
        specs, inputs, manifests, spec_shas = {}, {}, {}, {}
        for role in self.roles:
            key, inputs[role] = f'{role}{angle}', self.inputs(role)
            manifests[role] = {k: sha(v) for k, v in inputs[role].items()}
            fields = dict(role=role, angle_deg=angle, **design.expected(role, angle), expected_inputs=manifests[role])
            for name in dict(R=('radial', 'cells'), D=('wake', 'cells')).get(role, ()):
                fields['mesh'][name] = design.expected('M', angle)['mesh'][name]
            specs[role] = fields
            spec_shas[key] = self.record(f'inputs/{key}.json', 'spec', key, **fields)
        protocol_sha = self.record(
            'protocol.json', 'protocol', '', study_id=STUDY, revision=self.revision, parent_sha256=self.parent,
            protocol_doc_sha256=verify.protocol_doc_sha256(), method_version=verify.METHOD,
            code_sha256=verify.code_sha256(), template_sha256=tree_sha256(template), reference_sha256=reference_sha,
            targets_sha256=targets_sha, specs=spec_shas,
            series=[dict(factor=self.factor, angle_deg=angle, roles=list(self.roles))], **common)
        quality = {}
        for role in self.roles:
            mesh = specs[role]['mesh']
            if mesh['grid'] in quality:
                continue
            files = {k: v for k, v in inputs[role].items()
                     if k.startswith('constant/polyMesh/') or k == 'system/blockMeshDict'}
            files |= {f'logs/{name}.log': CHECK_LOG.format(**mesh) if name.endswith('checkMesh') else 'SYNTHETIC\n'
                      for name in meshes.LOGS}
            files['geometry.json'] = json.dumps(self.hook('geometry', mesh['grid'], dict(
                schema='m12/mesh-geometry/1', grid=mesh['grid'], **dict.fromkeys((
                    'changed_from_M', 'geometry', 'checkMesh_flags', 'flagged_cells', 'shared_with_M',
                    'baseline_identical')))))
            files = self.hook('payload', mesh['grid'], files)
            quality[mesh['grid']] = self.record(
                f"meshes/{mesh['grid']}/quality.json", 'quality', mesh['grid'], grid=mesh['grid'], mesh=mesh,
                image_id=IMAGE, commands=meshes.COMMANDS, exits=[0]*7,
                mesh_manifest=self.write_all(f"meshes/{mesh['grid']}/payload", files), reasons=[], passed=True,
                metrics=dict(cells=mesh['cells'], wall_faces=mesh['wall_faces'], min_volume_m3=1e-7, max_aspect=20.,
                             min_determinant=.002, max_nonorth_deg=45., max_skew=1., failed_checks=0,
                             high_aspect_cells=0, low_determinant_cells=0))
        self.seal_stage(quality)
        members, origins = [], {}
        for n, role in enumerate(self.roles, 1):
            key, mesh, run, assessment = f'{role}{angle}', specs[role]['mesh'], identifier(n), identifier(n+16)
            raw = self.hook('raw', role, dict(raw_files(mesh['surface'], mesh['cells'], angle)))
            folder = f'runs/{run}'
            evidence_sha = self.record(
                f'{folder}/evidence.json', 'evidence', role, run_id=run, protocol_sha256=protocol_sha,
                spec_sha256=spec_shas[key], quality_sha256=quality[mesh['grid']], origin='synthetic',
                execution='COMPLETED', plan_sha256=sha(run), authorisation_id=identifier(n+32), code_sha256='c'*64,
                commands=[['synthetic']], exits=[0],
                input_manifest=self.write_all(f'{folder}/inputs', inputs[role]),
                raw_manifest=self.write_all(f'{folder}/raw', raw), **common)
            rows = sorted((dict(r, Cp=r['p']/pressure.DYNAMIC_PRESSURE, ds=math.hypot(r['dx'], r['dy']))
                           for r in surface(mesh['surface'], angle)), key=lambda r: (r['side'], r['xc']))
            derived = self.hook('derived', role, self.derived(raw, rows))
            folder = f'assessments/{assessment}'
            manifest = self.write_all(f'{folder}/derived', derived)
            assessment_sha = self.record(
                f'{folder}/assessment.json', 'assessment', role, assessment_id=assessment, run_id=run,
                evidence_sha256=evidence_sha, method_version=verify.METHOD, numerical_convergence='converged',
                physical_validation='not_validated', reasons=[], derived_manifest=manifest)
            origins |= {f'{folder}/derived/{name}': {p: sha((self.root/p).read_bytes())
                                                     for p in sources if (self.root/p).is_file()}
                        for name, sources in runs.sources(angle, f'runs/{run}', f'{folder}/derived').items()
                        if name in derived}
            members.append(self.hook('member', role, dict(
                role=role, spec_sha256=spec_shas[key], run_id=run, assessment_id=assessment,
                evidence_sha256=evidence_sha, assessment_sha256=assessment_sha)))
        folder = f'series/{self.factor}/{angle}'
        members_sha = self.record(f'{folder}/members.json', 'members', '', protocol_sha256=protocol_sha,
                                  factor=self.factor, angle_deg=angle, members=members)
        self.hook('extra', '', dict(study=self, members_sha=members_sha, protocol_sha=protocol_sha,
                                    members=members, origins=origins))
        files = {p.relative_to(self.root).as_posix(): sha(p.read_bytes())
                 for p in self.root.rglob('*') if p.is_file()}
        self.pin = self.record('provenance.json', 'provenance', '', study_id=STUDY, revision=self.revision,
                               protocol_sha256=protocol_sha, created_utc='2026-01-01T00:00:00Z',
                               producer_sha256='d'*64, commands=[['synthetic']], files=files, origins=origins)

    def seal_stage(self, quality):
        """The records that studies/mesh writes after its last grid."""
        identity = dict(study_id=STUDY, revision=self.revision)
        self.record('meshes/summary.json', 'mesh-summary', '', **identity, scope='Synthetic', series={}, grids={
            g: dict(passed=True, reasons=[], quality_sha256=digest) for g, digest in quality.items()},
            design_review='pending', physical_validation='not_validated')
        self.record('meshes/costs.json', 'mesh-costs', '', **identity, measured='Nothing, synthetic', workers=1,
                    elapsed_s=0, grids={})
        folder = self.root/'meshes'
        self.stage_pin = self.record(
            'meshes/provenance.json', 'mesh-provenance', '', **identity, status='complete',
            parent_sha256=self.stage_parent, created_utc='2026-01-01T00:00:00Z', image_id=IMAGE, code_sha256='e'*64,
            tool_versions=['openfoam\t1912.200626-1+b1'], protocol_doc_sha256=verify.protocol_doc_sha256(),
            baseline_manifest_sha256=sha(stage.BASELINE.read_bytes()), commands=[['synthetic']],
            files={p.relative_to(folder).as_posix(): sha(p.read_bytes()) for p in folder.rglob('*') if p.is_file()})

    def derived(self, raw, rows):
        try:
            history = parse_history(raw['simpleFoam.log'])
        except Withheld:
            history = []
        return {'history.csv': table(history, runs.HISTORY), 'wall.csv': table(rows, wall.COLUMNS),
                'convergence.svg': plots.convergence({self.angle: history}) if history else '',
                'surface.svg': plots.surface({self.angle: rows})}

    def verify(self, pin=None):
        return verify.verify_series(self.root, self.factor, self.angle, pin or self.pin)


# Why a consistent synthetic series is refused.
STANDING = [r'^No independent execution record', r'^No reviewed tool assembles', r'^No limit is reviewed for the field',
            r"^\w[05]: Origin is 'synthetic', not executed",
            r'^\w[05]: Undeclared difference from the baseline: constant/polyMesh/[^,]+(, constant/polyMesh/[^,]+)*$',
            r'^\w[05]: The mesh lists \d+ faces, expected \d+',
            r'^[CFH][05]: No design review has frozen the mesh files of grid [CFH]']


def setter(**values):
    return lambda record: record.update(values)


def edit(name, old, new, count=-1):
    def change(files):
        assert old in files[name], name
        files[name] = files[name].replace(old, new, count)
    return change


class VerifyCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name)

    def study(self, hooks=None, **kw):
        return Study(tempfile.mkdtemp(dir=self.parent), hooks=hooks, **kw)

    def added(self, study, pin=None):
        """Reasons beyond the standing ones. No outcome may ever carry numbers."""
        result = study.verify(pin)
        self.assertEqual((result['status'], result.get('quantities', {}), result['physical_validation']),
                         ('withheld', {}, 'not_validated'))
        self.assertTrue(result['reasons'][-1].startswith('No independent execution record'))
        return [r for r in result['reasons'] if not any(re.search(s, r) for s in STANDING)]

    def assert_reason(self, pattern, hooks=None, study=None, **kw):
        reasons = self.added(study or self.study(hooks, **kw))
        self.assertTrue(any(re.search(pattern, r) for r in reasons), f'{pattern!r} not in {reasons}')

    def assert_pairs(self, cases):
        """Each case is (kind, hook, reason). Two at a time share a study, one in each run."""
        for i in range(0, len(cases), 2):
            pair = list(zip('IM', cases[i:i+2]))
            with self.subTest(reasons=[c[2] for _, c in pair]):
                reasons = self.added(self.study({(kind, role): hook for role, (kind, hook, _) in pair}))
                absent = [f'{role}5: {reason}' for role, (_, _, reason) in pair
                          if not any(re.search(f'^{role}5: .*{reason}', r) for r in reasons)]
                self.assertEqual(absent, [], f'The reasons were {reasons}')

    def assert_raw(self, *changes):
        self.assert_pairs([('raw', edit(f'aoa5/{name}', old, new, 1), reason) for name, old, new, reason in changes])
