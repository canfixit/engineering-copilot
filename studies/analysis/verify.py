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

from simulation import integrity, parameters
from simulation.launch import tree_sha256

from studies.analysis import design, inputs, meshes, records, runs, stage, wall
from studies.analysis.records import Reasons, require

APP = Path(__file__).resolve().parents[2]
METHOD = 'm12-analysis/1'
NO_TRUST = ('No independent execution record can be checked offline, so no run counts as solver '
            'evidence and no comparison is made')
# Checks that cannot be made yet. They are reasons too, so that no gap goes unnoticed.
GATES = ('No reviewed tool assembles a study, so the producer named in provenance.json is not identified',
         'No limit is reviewed for the field change from iteration 1500 to 2000, so it is not judged')
CODE = ('studies/analysis/*.py', 'src/**/*.py', 'scripts/common.sh', 'scripts/study-analysis.sh')


def protocol_doc_sha256():
    return integrity.digest(stage.PROTOCOL)


def code_sha256():
    """Identity of the analysis method with everything it imports. Separate from simulation.launch."""
    found = {pattern: [p for p in APP.glob(pattern) if p.is_file()] for pattern in CODE}
    missing = [pattern for pattern, files in found.items() if not files]
    require(not missing, f'Cannot identify the analysis code: {", ".join(missing)} is missing')
    return tree_sha256({p.relative_to(APP).as_posix(): integrity.digest(p) for files in found.values() for p in files})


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
    require(not found, f'The study does not match its inventory, so no other file was read. {found}')
    return True


def check_origins(provenance):
    """Every derived file has an origin, nothing else has one, and each source still has that digest."""
    files, origins = provenance['files'], provenance['origins']
    made = {p for p in files if '/derived/' in p or p.endswith('/result.json')}
    missing = sorted(p for p in made if not origins.get(p))
    require(not missing, f'Derived files have no origin: {", ".join(missing)}')
    require(origins.keys() == made, f'An origin is not for a derived file: {", ".join(sorted(origins.keys()-made))}')
    wrong = sorted(p for p, sources in origins.items() if any(files.get(s) != d for s, d in sources.items()))
    require(not wrong, f'An origin has another digest: {", ".join(wrong)}')
    for path in made:
        if path.endswith('/result.json'):
            require(set(origins[path]) == {path.removesuffix('result.json')+'members.json'},
                    f'The origin of {path} is not its members.json alone')


def check_sources(origins, member, angle):
    """The derived files of one run name every file they were made from, and no other."""
    run, derived = f"runs/{member['run_id']}", f"assessments/{member['assessment_id']}/derived"
    for name, sources in runs.sources(angle, run, derived).items():
        found = records.differences(dict.fromkeys(sources), dict.fromkeys(origins.get(f'{derived}/{name}', ())))
        require(not found, f'The origin of {name} is not its complete list of sources. {found}')


def check_parent(root, protocol):
    """A revision follows the final record of the one before, or its mesh stage if it went no further."""
    stage.check_parent(root, protocol['revision'], protocol['parent_sha256'], ('provenance.json', stage.RECORD))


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
    return records.check_inventory(folder, evidence['input_manifest'])


def check_other_angle(root, spec, protocol):
    """If the protocol also freezes this role at the other angle, both must be the same design."""
    other = next(f"{spec['role']}{a}" for a in parameters.ANGLES if a != spec['angle_deg'])
    if other in protocol['specs']:
        record = read_pinned(root/f'inputs/{other}.json', 'spec', protocol['specs'][other], 'the protocol')
        design.check_across_angles(spec['expected_inputs'], record['expected_inputs'])


def check_audited_mesh(spec, quality):
    mesh = {k: v for k, v in spec['expected_inputs'].items()
            if k.startswith('constant/polyMesh/') or k == 'system/blockMeshDict'}
    audited = {k: v for k, v in quality['mesh_manifest'].items() if k in mesh or k.startswith('constant/polyMesh/')}
    require(mesh == audited, 'The case mesh is not the audited mesh')


def read_quality(root, evidence, grid, protocol):
    """The audit of one grid and the payload it covers. Nothing else may choose that path."""
    folder = root/f'meshes/{grid}'
    record = read_pinned(folder/'quality.json', 'quality', evidence['quality_sha256'], 'the evidence of this run')
    require(record['image_id'] == protocol['image_id'], 'The mesh audit used another image')
    return record, meshes.check_payload(folder, record)


def check_member(reasons, root, member, provenance, protocol, angle):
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
    attempt(check_sources, provenance['origins'], member, angle)
    sealed = {}  # payloads that match their inventory. Nothing else is parsed.
    if assessment:
        attempt(check_assessment, assessment, member)
        sealed['derived'] = attempt(records.check_inventory, assessed/'derived', assessment['derived_manifest'])
    if evidence:
        attempt(check_origin, evidence)
        attempt(check_execution, evidence, member, protocol, provenance['protocol_sha256'])
        sealed['raw'] = attempt(records.check_inventory, run/'raw', evidence['raw_manifest'])
    if not (spec and evidence):
        return evidence
    if protocol['specs'].get(key) != member['spec_sha256']:
        reasons.append(f'{key}: The protocol pins another specification')
    attempt(design.check_spec, spec, role, angle)
    baseline = json.loads(stage.BASELINE.read_text())
    attempt(design.check_manifest, spec['expected_inputs'], role, angle, baseline)
    attempt(inputs.check_rendered, spec['expected_inputs'], role, angle)
    attempt(check_other_angle, root, spec, protocol)
    if role in 'CFH':
        reasons.append(f'{key}: {design.UNFROZEN.format(role)}')
    sealed['inputs'] = attempt(check_inputs, run/"inputs", evidence, spec)
    quality = attempt(read_quality, root, evidence, design.GRID_OF[role], protocol)
    if quality:
        record, payload = quality
        attempt(meshes.check_quality, record, payload, spec['mesh'])
        attempt(check_audited_mesh, spec, record)
    recheck_run(attempt, run, assessed/'derived', spec['mesh'], angle, sealed)
    if sealed.get('inputs') and sealed.get('raw') and evidence['input_manifest'] == baseline[f'aoa{angle}']:
        attempt(runs.check_regression, run, angle, spec['mesh'])
    return evidence


def recheck_run(attempt, run, derived, spec, angle, sealed):
    """Histories, fields, loads and stored tables, from the raw files only."""
    raw, case = run/'raw', run/f'raw/aoa{angle}'
    mesh = history = rows = sound = None
    if sealed.get('inputs'):
        mesh = attempt(meshes.Mesh, run/'inputs/constant/polyMesh')
    if mesh:
        sound = attempt(meshes.check_topology, mesh, spec)
        if sound and spec['grid'] in design.OPEN:
            sound = attempt(meshes.check_extrusion, mesh)
        elif sound:
            sound = attempt(meshes.check_geometry, mesh, inputs.points(spec['grid']), spec['surface'])
    if sealed.get('raw'):
        history = attempt(runs.read_history, raw, angle)
        attempt(runs.check_fields, case, spec['cells'], spec['wall_faces'])
    if history:
        log, steps, summary = history
        attempt(runs.check_continuity, log)
        attempt(runs.check_coefficients, case, log, steps, angle)
        attempt(runs.check_wall_history, case, log)
        if mesh:
            rows = attempt(wall.read_fields, mesh, case/str(runs.TIMES[-1]), angle, spec, summary['wall_stats'])
        if rows:
            attempt(runs.check_loads, case, log, steps[-1], rows, angle)
        if sound and angle == 0:
            attempt(runs.check_symmetry, case, mesh, steps[-1], spec)
    if sealed.get('derived'):
        attempt(runs.check_derived, derived, angle, history and history[1], rows)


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
    """The record for one series, with every reason found. Its status is always `withheld`.

    `pinned` is the SHA-256 of provenance.json from the review record, which is kept apart. Without a
    readable members file there is no series to give a result for, so the record is a rejection.
    """
    reasons, members_sha = Reasons(), None
    try:
        members_sha = verify_revision(reasons, root, factor, angle, pinned)
    except Exception as error:  # a defect of this tool must not end without a report
        reasons.append(f'The check stopped early, {type(error).__name__}')
    reasons.append(NO_TRUST)
    outcome = dict(status='withheld', reasons=list(reasons), physical_validation='not_validated')
    if members_sha:
        return dict(schema='m12/result/1', members_sha256=members_sha, quantities={}, **outcome)
    return dict(schema='m12/rejection/1', study_id=root.parent.name, revision=int(root.name), factor=factor,
                angle_deg=angle, provenance_sha256=pinned, **outcome)


def verify_revision(reasons, root, factor, angle, pinned):
    """Check from the pin downwards. Stops at the first level that the rest would depend on."""
    provenance = reasons.attempt('', check_provenance, root, pinned)
    if not provenance or not reasons.attempt('', check_files, root, provenance):
        return None
    reasons.attempt('', check_origins, provenance)
    protocol_sha = provenance['protocol_sha256']
    protocol = reasons.attempt('', read_pinned, root/'protocol.json', 'protocol', protocol_sha, 'provenance.json')
    if not protocol:
        return None
    reasons.attempt('', check_protocol, protocol, provenance)
    reasons.attempt('', check_parent, root, protocol)
    reasons.attempt('', stage.check_joined, root, protocol)
    reasons.attempt('', check_reference, root, protocol, angle)
    reasons.attempt('', check_targets, root, protocol, angle)
    reasons.extend(GATES)
    return verify_members(reasons, root, provenance, protocol, factor, angle)


def verify_members(reasons, root, provenance, protocol, factor, angle):
    protocol_sha = provenance['protocol_sha256']
    if (factor, angle) not in {(s['factor'], s['angle_deg']) for s in protocol['series']}:
        reasons.append(f'Series {factor} at {angle} degrees is not in the pinned protocol')
        return None
    folder = root/f'series/{factor}/{angle}'
    read = reasons.attempt('', records.read, folder/'members.json', 'members')
    if not read:
        return None
    record, members_sha = read
    reasons.attempt('', check_members, root, record, protocol_sha, factor, angle)
    evidence = [check_member(reasons, root, m, provenance, protocol, angle) for m in record['members']]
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
    with open(result['schema'].split('/')[1]+'.json', 'x') as out:
        out.write(json.dumps(result, indent=2)+'\n')
    sys.exit('Series withheld.\n  '+'\n  '.join(result['reasons']))


if __name__ == '__main__':
    main()
