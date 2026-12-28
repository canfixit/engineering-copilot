# SPDX-License-Identifier: Apache-2.0
"""The closed case matrix of docs/m12-protocol.md, and what each case may change.

Reference values come from src/. Only the perturbations of the protocol are written here.
A case differs from the reference M at the same angle in the listed files and nowhere else.
"""
from dataclasses import replace
import math
import re

from meshing.cgrid import RADIUS, REVISED, WAKE_LENGTH, first_height
from simulation import case_files, integrity, parameters
from simulation.launch import tree_sha256
from validation.convergence import check
from validation.moment import CENTRE

SERIES = {'grid': ('C', 'M', 'F'), 'height': ('M', 'H'), 'radius': ('M', 'R'), 'downstream': ('M', 'D'),
          'return': ('M', 'B'), 'intensity': ('M', 'I'), 'scale': ('M', 'L')}
FACTOR = {role: factor for factor, roles in SERIES.items() for role in roles if role != 'M'}
GRID_OF = {role: role if role in 'CMFHRD' else 'M' for role in 'CMFHRDBIL'}
MESH_FILES = ('boundary', 'faces', 'neighbour', 'owner', 'points')
# Left open by the protocol. No series that needs one of these can be accepted.
OPEN = dict(R='The protocol has not fixed the outer layers of the larger radius',
            D='The protocol has not fixed the added wake strips',
            B='The return outlet has not been reviewed for OpenFOAM v1912')
COUNTS = dict(C=(120, 150, 84), M=(REVISED.surface, REVISED.wake, REVISED.radial), F=(220, 275, 154))
INTENSITY, SCALE = .001, .01  # fraction, m
SETTINGS = ('system/fvSchemes', 'system/fvSolution')
WAKE_STEP = .0004             # m, for the reference wake count
RELATIVE = 1e-9
NUMBER = r'([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)'


def pending_cases():
    """Every case of the matrix. None is approved and none has been run."""
    return [dict(key=f'{role}{angle}', factor=FACTOR.get(role, 'grid'), angle_deg=angle, status='pending',
                 reason=OPEN.get(role, 'Not approved and not run'))
            for angle in parameters.ANGLES for role in 'MCFHRDBIL']


def _turbulence(role):
    intensity, scale = INTENSITY*(2 if role == 'I' else 1), SCALE*(2 if role == 'L' else 1)
    k = 1.5*(parameters.SPEED*intensity)**2
    return dict(intensity=intensity, scale_m=scale, k_m2_s2=k, omega_s_inv=math.sqrt(k)/(.09**.25*scale))


def template_manifest():
    return integrity.hashes(case_files.TEMPLATE)


def _settings():
    return tree_sha256({k: v for k, v in template_manifest().items() if k in SETTINGS})


def expected(role, angle):
    """The specification of one case. Counts that the protocol leaves open are absent."""
    grid, plan = GRID_OF[role], parameters.propose(angle)
    surface, wake, radial = COUNTS.get(grid, COUNTS['M'])
    mesh = dict(grid=grid, surface=surface, wake=wake, radial=radial, wall_faces=2*surface,
                cells=2*(surface+wake)*radial, radius_m=RADIUS*(2 if grid == 'R' else 1),
                aft_m=WAKE_LENGTH*(2 if grid == 'D' else 1),
                first_m=first_height(REVISED, 0)-(.0003 if grid == 'H' else 0),
                wake_step_m=WAKE_STEP*REVISED.wake/wake, arc_shape=REVISED.arc_shape)
    for key in dict(R=('radial', 'cells'), D=('wake', 'cells')).get(grid, ()):
        del mesh[key]
    physics = dict(section='naca0012', chord_m=parameters.CHORD, span_m=parameters.SPAN,
                   area_m2=parameters.AREA, speed_m_s=parameters.SPEED, rho_kg_m3=parameters.RHO,
                   nu_m2_s=parameters.NU, re=parameters.reynolds(), **_turbulence(role),
                   outlet='return' if role == 'B' else 'baseline')
    return dict(mesh=mesh, physics=physics,
                numerics=dict(solver='simpleFoam', iterations=parameters.ITERATIONS, write_interval=500,
                              settings_sha256=_settings()),
                axes=dict(U_m_s=plan['U_m_s'], dragDir=plan['dragDir'], liftDir=plan['liftDir'],
                          centre_m=[*CENTRE, 0.], pitch_axis=[0., 0., -1.]))


def _same(a, b):
    if isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(map(_same, a, b))
    if isinstance(b, str):
        return a == b
    return math.isclose(a, b, rel_tol=RELATIVE, abs_tol=1e-15)


def check_groups(record, role, angle, groups):
    """Compare every value with the closed design, for a spec or the reference record."""
    target = expected(role, angle)
    wrong = [f'{group}.{key}' for group in groups for key, value in target[group].items()
             if not _same(record[group][key], value)]
    check(not wrong, f'Not the protocol value for {role}{angle}: {", ".join(wrong)}')


def check_spec(spec, role, angle):
    check((spec['role'], spec['angle_deg']) == (role, angle), 'The specification is for another role or angle')
    check_groups(spec, role, angle, ('mesh', 'physics', 'numerics', 'axes'))


def allowed_changes(role):
    """Files that must differ from M at the same angle. All others must be identical."""
    if role in 'CFHRD':
        return {'system/blockMeshDict'}  # polyMesh is handled apart, its cell sets may come and go
    return dict(M=set(), B={'0/U', '0/k', '0/omega'}, I={'0/k', '0/omega'}, L={'0/omega'})[role]


def check_manifest(files, role, angle, baseline):
    """The declared change and nothing else, against the published inputs."""
    reference, allowed = baseline[f'aoa{angle}'], allowed_changes(role)
    mesh = role in 'CFHRD'
    if mesh:
        present = {f'constant/polyMesh/{n}' for n in MESH_FILES}
        check(present <= files.keys(), 'The mesh is incomplete')
        extra = {k for k in files if k.startswith('constant/polyMesh/')
                 and k not in present and not k.startswith('constant/polyMesh/sets/')}
        check(not extra, 'Unexpected mesh file: '+', '.join(sorted(extra)))
        # Different counts or spacing always move points.
        allowed = allowed | {'constant/polyMesh/points'}
    differing = {k for k in files.keys() | reference.keys() if files.get(k) != reference.get(k)}
    undeclared = {k for k in differing-allowed if not (mesh and k.startswith('constant/polyMesh/'))}
    check(not undeclared, f'Undeclared difference from the baseline: {", ".join(sorted(undeclared))}')
    check(allowed <= differing, f'Declared change is missing, unchanged: {", ".join(sorted(allowed-differing))}')


def reference_text(name, angle):
    """One rendered case file of the reference. The mesh dictionary is not generated here."""
    return case_files.render(REVISED, parameters.propose(angle), 'not generated')[name]


def _outlet_return(text, values):
    number = r'\s+'.join([NUMBER]*len(values))
    value = rf'\(\s*{number}\s*\)' if len(values) > 1 else number
    entry = 'outlet { type zeroGradient; }'
    before, after = text.split(entry)
    pattern = (re.escape(before)+r'outlet\s*\{\s*type\s+inletOutlet;\s*'
               rf'inletValue\s+uniform\s+{value};\s*value\s+uniform\s+{value};\s*\}}'+re.escape(after))
    return pattern, [*values, *values]


def check_content(name, text, role, angle):
    """Inside a file that may change, only the declared entry may, and to the exact value."""
    reference = reference_text(name, angle)
    if role == 'B':
        physics, plan = _turbulence('M'), parameters.propose(angle)
        pattern, values = _outlet_return(reference, {
            '0/U': plan['U_m_s'], '0/k': [physics['k_m2_s2']], '0/omega': [physics['omega_s_inv']]}[name])
    else:
        literal, key = {'0/k': ('0.00135', 'k_m2_s2'), '0/omega': ('6.7082039325', 'omega_s_inv')}[name]
        parts = reference.split(literal)
        pattern, values = NUMBER.join(map(re.escape, parts)), [_turbulence(role)[key]]*(len(parts)-1)
    match = re.fullmatch(pattern, text)
    check(match is not None and all(map(_same, map(float, match.groups()), values)),
          f'{name} differs from the reference in more than the declared values')


def variant(mesh):
    """Counts of a specification in the form that meshing.cgrid.patch_faces expects."""
    return replace(REVISED, name=mesh['grid'], surface=mesh['surface'], wake=mesh['wake'], radial=mesh['radial'])
