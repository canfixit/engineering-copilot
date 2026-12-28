# SPDX-License-Identifier: Apache-2.0
"""Verify one same-angle study series and say why it is withheld.

Read-only on the study. Every linked byte is hashed again and every run is rechecked from its
raw files. Digests prove that nothing changed, not that a solver ran, and this offline tool has
no way to check an execution record. It therefore withholds every series, whatever the records
claim, and lists each further defect. A source of trust needs a new decision record.
"""
import argparse
import json
from pathlib import Path
import sys

from simulation import integrity
from simulation.launch import tree_sha256
from validation.convergence import Withheld

from studies.analysis import design, meshes, records, runs, wall
from studies.analysis.records import require

APP = Path(__file__).resolve().parents[2]
BASELINE = APP/'results/baseline/provenance/input-manifest.json'
METHOD = 'm12-analysis/1'
NO_TRUST = ('No independent execution record can be checked offline, so no run counts as solver '
            'evidence and no comparison is made')
DAMAGED = (OSError, ValueError, LookupError, TypeError, ArithmeticError)


def protocol_doc_sha256():
    return integrity.digest(APP/'docs/m12-protocol.md')


def code_sha256():
    """Identity of the analysis method. Separate from the launch identity in simulation.launch."""
    folder = Path(__file__).parent
    return tree_sha256({p.name: integrity.digest(p) for p in folder.glob('*.py')})


class Reasons(list):
    """Runs checks one by one, so that one defect does not hide the next."""

    def attempt(self, label, function, *args):
        try:
            return function(*args)
        except Withheld as error:
            self.append(f'{label}: {error}' if label else str(error))
        except DAMAGED as error:
            self.append(f'{label or "Study"}: Unreadable evidence, {type(error).__name__}')
        return None


def read_pinned(path, kind, pinned, owner):
    record, digest = records.read(path, kind)
    require(digest == pinned, f'{path.name} is not the one pinned by {owner}')
    return record


def check_provenance(root, pinned):
    record, digest = records.read(root/'provenance.json', 'provenance')
    require(digest == pinned, 'provenance.json is not the pinned one')
    require((record['study_id'], str(record['revision'])) == (root.parent.name, root.name),
            'provenance.json names another study or revision')
    return record


def check_files(root, provenance):
    files = records.inventory(root)
    files.pop('provenance.json', None)
    found = records.differences(provenance['files'], files)
    require(not found, f'The study does not match its inventory. {found}')


def check_origins(provenance):
    files, origins = provenance['files'], provenance['origins']
    made = {p for p in files if '/derived/' in p or p.endswith('/result.json')}
    missing = sorted(p for p in made if not origins.get(p))
    require(not missing, f'Derived files have no origin: {", ".join(missing)}')
    wrong = sorted(p for p, sources in origins.items()
                   if p not in files or any(files.get(s) != d for s, d in sources.items()))
    require(not wrong, f'An origin has another digest: {", ".join(wrong)}')


def check_parent(root, protocol):
    parent, revision = protocol['parent_sha256'], protocol['revision']
    require((parent is None) == (revision == 1), 'Only the first revision has no parent')
    if parent is not None:
        require(integrity.digest(root.parent/str(revision-1)/'provenance.json') == parent,
                'The parent revision is not the one named')


def check_protocol(protocol, provenance):
    for key in ('study_id', 'revision'):
        require(protocol[key] == provenance[key], f'protocol.json has another {key}')
    for key, actual, name in (('protocol_doc_sha256', protocol_doc_sha256(), 'protocol document'),
                              ('method_version', METHOD, 'method version'),
                              ('code_sha256', code_sha256(), 'analysis code'),
                              ('template_sha256', tree_sha256(design.template_manifest()), 'case template')):
        require(protocol[key] == actual, f'The study was frozen with another {name}')
    seen = set()
    for series in protocol['series']:
        key = series['factor'], series['angle_deg']
        require(key not in seen, 'A series is listed twice')
        seen.add(key)
        require(tuple(series['roles']) == design.SERIES[key[0]], 'A series does not have the protocol order')
        require(all(f'{r}{key[1]}' in protocol['specs'] for r in series['roles']), 'A case has no specification')


def check_reference(root, protocol, angle):
    record = read_pinned(root/'reference.json', 'reference', protocol['reference_sha256'], 'the protocol')
    require(record['template_manifest'] == design.template_manifest(), 'The reference uses another template')
    design.check_groups(record, 'M', angle, ('physics', 'numerics'))


def check_targets(root, protocol, angle):
    record = read_pinned(root/'targets.json', 'targets', protocol['targets_sha256'], 'the protocol')
    require(record['rules_sha256'] == protocol_doc_sha256(), 'The targets pin other decision rules')
    missing = [k for k in ('Cl', 'Cd') if angle not in record['budgets'].get(k, {}).get('angles_deg', ())]
    require(not missing, f'There is no reviewed limit for {", ".join(missing)}')


def check_members(root, record, protocol_sha, factor, angle):
    require(record['protocol_sha256'] == protocol_sha, 'members.json does not name the pinned protocol')
    require((record['factor'], record['angle_deg']) == (factor, angle), 'members.json is for another angle or factor')
    members = record['members']
    require(tuple(m['role'] for m in members) == design.SERIES[factor], 'The members are not in the protocol order')
    for key in ('run_id', 'assessment_id', 'evidence_sha256', 'assessment_sha256'):
        require(len({m[key] for m in members}) == len(members), f'The members do not have a distinct {key}')
    reference = next(m for m in members if m['role'] == 'M')
    for path in sorted((root/'series').glob(f'*/{angle}/members.json')):
        other, _ = records.read(path, 'members')
        require(all(m == reference for m in other['members'] if m['role'] == 'M'),
                f'Series {other["factor"]} does not use the same M run')


def check_execution(evidence, member, protocol, protocol_sha):
    require(evidence['run_id'] == member['run_id'], 'The evidence is for another run')
    require(evidence['protocol_sha256'] == protocol_sha, 'The evidence is for another protocol')
    require(evidence['spec_sha256'] == member['spec_sha256'], 'The evidence is for another specification')
    for key, name in (('image_id', 'image'), ('solver_version', 'solver version')):
        require(evidence[key] == protocol[key], f'The run used another {name}')
    require(evidence['execution'] == 'COMPLETED' and evidence['commands'] and
            len(evidence['commands']) == len(evidence['exits']) and not any(evidence['exits']),
            'The run did not complete')


def check_origin(evidence):
    require(evidence['origin'] == 'executed', f"Origin is {evidence['origin']!r}, not executed")


def check_assessment(record, member):
    require((record['assessment_id'], record['run_id'], record['evidence_sha256']) ==
            (member['assessment_id'], member['run_id'], member['evidence_sha256']), 'The assessment is for another run')
    require(record['method_version'] == METHOD, 'The assessment used another method')
    require(record['numerical_convergence'] == 'converged' and not record['reasons'], 'The run is not converged')
    require(record['physical_validation'] == 'not_validated', 'No study can claim physical validation')


def check_inputs(folder, evidence, spec):
    require(evidence['input_manifest'] == spec['expected_inputs'], 'The run used other inputs than specified')
    records.check_inventory(folder, evidence['input_manifest'])


def check_audited_mesh(spec, quality):
    mesh = {k: v for k, v in spec['expected_inputs'].items()
            if k.startswith('constant/polyMesh/') or k == 'system/blockMeshDict'}
    audited = {k: v for k, v in quality['mesh_manifest'].items() if k in mesh or k.startswith('constant/polyMesh/')}
    require(mesh == audited, 'The case mesh is not the audited mesh')


def read_quality(root, evidence, grid, protocol):
    folder = root/f'meshes/{grid}'
    record = read_pinned(folder/'quality.json', 'quality', evidence['quality_sha256'], 'the evidence of this run')
    require(record['image_id'] == protocol['image_id'], 'The mesh audit used another image')
    records.check_inventory(folder/'payload', record['mesh_manifest'])
    return record


def check_member(reasons, root, member, protocol, protocol_sha, angle):
    """Recheck one run from the specification down to its raw files. Returns its evidence record."""
    role = member['role']
    key = f'{role}{angle}'

    def attempt(function, *args):
        return reasons.attempt(key, function, *args)

    if role in design.OPEN:
        reasons.append(f'{key}: {design.OPEN[role]}')
    run, assessed = root/f"runs/{member['run_id']}", root/f"assessments/{member['assessment_id']}"
    spec = attempt(read_pinned, root/f'inputs/{key}.json', 'spec', member['spec_sha256'], 'members.json')
    evidence = attempt(read_pinned, run/'evidence.json', 'evidence', member['evidence_sha256'], 'members.json')
    assessment = attempt(read_pinned, assessed/'assessment.json', 'assessment', member['assessment_sha256'],
                         'members.json')
    if assessment:
        attempt(check_assessment, assessment, member)
        attempt(records.check_inventory, assessed/'derived', assessment['derived_manifest'])
    if evidence:
        attempt(check_origin, evidence)
        attempt(check_execution, evidence, member, protocol, protocol_sha)
        attempt(records.check_inventory, run/'raw', evidence['raw_manifest'])
    if not (spec and evidence):
        return evidence
    if protocol['specs'].get(key) != member['spec_sha256']:
        reasons.append(f'{key}: The protocol pins another specification')
    attempt(design.check_spec, spec, role, angle)
    attempt(design.check_manifest, spec['expected_inputs'], role, angle, json.loads(BASELINE.read_text()))
    attempt(check_inputs, run/"inputs", evidence, spec)
    if role in 'BIL':
        for name in sorted(design.allowed_changes(role)):
            attempt(lambda n=name: design.check_content(n, (run/'inputs'/n).read_text(), role, angle))
    quality = attempt(read_quality, root, evidence, design.GRID_OF[role], protocol)
    if quality:
        attempt(meshes.check_quality, quality, root/f"meshes/{quality['grid']}/payload", spec['mesh'])
        attempt(check_audited_mesh, spec, quality)
    recheck_run(attempt, run, assessed/'derived', spec['mesh'], angle)
    return evidence


def recheck_run(attempt, run, derived, spec, angle):
    """Histories, fields, loads and stored tables, from the raw files only."""
    raw, case = run/'raw', run/f'raw/aoa{angle}'
    history = attempt(runs.read_history, raw, angle)
    attempt(runs.check_fields, case, spec['cells'])
    mesh = attempt(meshes.Mesh, run/'inputs/constant/polyMesh')
    rows, sound = None, False
    if mesh:
        sound = attempt(lambda: meshes.check_topology(mesh, spec) or True)
    if history:
        log, steps, summary = history
        attempt(runs.check_continuity, log)
        if mesh:
            rows = attempt(wall.read_fields, mesh, case/str(runs.TIMES[-1]), angle, spec, summary['wall_stats'])
        if rows:
            attempt(runs.check_loads, case, log, steps[-1], rows, angle)
        if sound and angle == 0:
            attempt(runs.check_symmetry, case, mesh, steps[-1], spec)
    attempt(runs.check_derived, derived, history and history[1], rows)


def check_across(evidence):
    """Runs of one series share the code and image, and nothing that identifies an attempt."""
    require(len({e['code_sha256'] for e in evidence}) == 1, 'The runs used different launch code')
    for key in ('plan_sha256', 'authorisation_id'):
        require(len({e[key] for e in evidence}) == len(evidence), f'Two runs share one {key}')


def check_stored_result(folder, members_sha):
    if (folder/'result.json').exists():
        record, _ = records.read(folder/'result.json', 'result')
        require(record['members_sha256'] == members_sha and record['status'] == 'withheld' and
                not record['quantities'] and record['physical_validation'] == 'not_validated',
                'The stored result is not a withheld result for these members')


def verify_series(root, factor, angle, pinned):
    """The result record for one series, with every reason found. Its status is always `withheld`.

    `pinned` is the SHA-256 of provenance.json from the review record, which is kept apart.
    """
    reasons, members_sha = Reasons(), None
    provenance = reasons.attempt('', check_provenance, root, pinned)
    if provenance:
        reasons.attempt('', check_files, root, provenance)
        reasons.attempt('', check_origins, provenance)
        protocol = reasons.attempt('', read_pinned, root/'protocol.json', 'protocol',
                                   provenance['protocol_sha256'], 'provenance.json')
        if protocol:
            reasons.attempt('', check_protocol, protocol, provenance)
            reasons.attempt('', check_parent, root, protocol)
            reasons.attempt('', check_reference, root, protocol, angle)
            reasons.attempt('', check_targets, root, protocol, angle)
            members_sha = verify_members(reasons, root, protocol, provenance['protocol_sha256'], factor, angle)
    reasons.append(NO_TRUST)
    return dict(schema='m12/result/1', members_sha256=members_sha, status='withheld', reasons=list(reasons),
                quantities={}, physical_validation='not_validated')


def verify_members(reasons, root, protocol, protocol_sha, factor, angle):
    if (factor, angle) not in {(s['factor'], s['angle_deg']) for s in protocol['series']}:
        reasons.append(f'Series {factor} at {angle} degrees is not in the pinned protocol')
        return None
    folder = root/f'series/{factor}/{angle}'
    read = reasons.attempt('', records.read, folder/'members.json', 'members')
    if not read:
        return None
    record, members_sha = read
    reasons.attempt('', check_members, root, record, protocol_sha, factor, angle)
    evidence = [check_member(reasons, root, m, protocol, protocol_sha, angle) for m in record['members']]
    if all(evidence):
        reasons.attempt('', check_across, evidence)
    reasons.attempt('', check_stored_result, folder, members_sha)
    return members_sha


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision', type=Path)
    parser.add_argument('factor', choices=design.SERIES)
    parser.add_argument('angle', type=int, choices=(0, 5))
    parser.add_argument('provenance_sha256')
    args = parser.parse_args()
    result = verify_series(args.revision, args.factor, args.angle, args.provenance_sha256)
    # Without a readable members file there is no result to record, only a rejection.
    name = 'result.json' if result['members_sha256'] else 'rejection.json'
    with open(name, 'x') as out:
        out.write(json.dumps(result, indent=2)+'\n')
    sys.exit('Series withheld.\n  '+'\n  '.join(result['reasons']))


if __name__ == '__main__':
    main()
