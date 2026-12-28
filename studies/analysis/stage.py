# SPDX-License-Identifier: Apache-2.0
"""The mesh stage of a study revision, read back from its files by code that did not write it.

As a command it checks one sealed stage against the closed design and writes mesh-check.json. A
consistent grid is only what its records say it is. The design review stays pending, and no result
here is an approval.
"""
import argparse
import json
from pathlib import Path
import sys

from simulation import integrity, parameters
from simulation.integrity import mesh_hashes

from studies.analysis import design, inputs, meshes, records
from studies.analysis.records import Reasons, require

APP = Path(__file__).resolve().parents[2]
BASELINE = APP/'results/baseline/provenance/input-manifest.json'
PROTOCOL = APP/'docs/m12-protocol.md'
RECORD = 'meshes/provenance.json'
DICTIONARY = 'system/blockMeshDict'


def previous(root, revision, names):
    """Digest of the first of these records in the revision before this one."""
    folder = root.parent/str(revision-1)
    path = next((folder/n for n in names if (folder/n).is_file() and not (folder/n).is_symlink()), None)
    require(path is not None, f'Revision {revision-1} has no provenance to follow')
    return integrity.digest(path)


def check_parent(root, revision, parent, names):
    require((parent is None) == (revision == 1), 'Only the first revision has no parent')
    if parent is not None:
        require(previous(root, revision, names) == parent, 'The parent revision is not the one named')


def read(root, pinned=None):
    """The sealed stage record. Its files must all be there, unchanged, and nothing else."""
    record, digest = records.read(root/RECORD, 'mesh-provenance')
    require(pinned in (None, digest), 'meshes/provenance.json is not the pinned one')
    require((record['study_id'], str(record['revision'])) == (root.parent.name, root.name),
            'The mesh stage names another study or revision')
    files = records.inventory(root/'meshes')
    files.pop('provenance.json')
    found = records.differences(record['files'], files)
    require(not found, f'The mesh stage does not match its inventory. {found}')
    return record


def check_verdict(root, grid):
    """The audit record of one grid. The stage and its summary must say the same about it."""
    record, _ = records.read(root/RECORD, 'mesh-provenance')
    summary, _ = records.read(root/'meshes/summary.json', 'mesh-summary')
    quality, _ = records.read(root/f'meshes/{grid}/quality.json', 'quality')
    require(quality['image_id'] == record['image_id'], f'The audit of grid {grid} used another image than the mesh stage')
    stated = summary['grids'].get(grid, {})
    require(all(stated.get(key) == quality[key] for key in ('passed', 'reasons')),
            f'The audit of grid {grid} and summary.json give different verdicts')
    return quality


def check_series(summary):
    """A series passed if all of its grids did. The summary may not say anything else."""
    for factor, entry in summary['series'].items():
        passed = all(summary['grids'].get(grid, {}).get('passed') for grid in design.SERIES[factor])
        require(tuple(entry['roles']) == design.SERIES[factor] and (entry['status'] == 'mesh_passed') == passed,
                f'The verdict of summary.json on series {factor} does not follow from its grids')


def check(root, record):
    """The stage is finished, follows its own chain and was made from the inputs used here."""
    require(record['status'] == 'complete', 'The mesh stage is incomplete, so no series can use it')
    # Stages follow stages. A final provenance.json never takes the place of one.
    check_parent(root, record['revision'], record['parent_sha256'], (RECORD,))
    for key, path, name in (('protocol_doc_sha256', PROTOCOL, 'protocol document'),
                            ('baseline_manifest_sha256', BASELINE, 'baseline')):
        require(record[key] == integrity.digest(path), f'The mesh stage used another {name}')
    summary, _ = records.read(root/'meshes/summary.json', 'mesh-summary')
    costs, _ = records.read(root/'meshes/costs.json', 'mesh-costs')
    for name, other in (('summary.json', summary), ('costs.json', costs)):
        require((other['study_id'], other['revision']) == (record['study_id'], record['revision']),
                f'{name} is for another study or revision')
    quality = {path.split('/')[0]: digest for path, digest in record['files'].items()
               if path.count('/') == 1 and path.endswith('/quality.json')}
    require({g: v['quality_sha256'] for g, v in summary['grids'].items()} == quality,
            'summary.json does not list the quality records of this stage')
    for grid in sorted(quality):
        check_verdict(root, grid)
    check_series(summary)
    return True


def check_joined(root, protocol):
    """The join between a frozen protocol and the mesh stage of the same revision."""
    record = read(root)
    require(record['image_id'] == protocol['image_id'], 'The mesh stage used another image')
    check(root, record)
    require(protocol['solver_version'].split() in [v.split() for v in record['tool_versions']],
            'The mesh stage does not record the solver version of the protocol')


def check_grid(root, grid):
    """One grid from its record down to every point and face, against the regenerated design."""
    record = check_verdict(root, grid)
    payload = meshes.check_payload(root/f'meshes/{grid}', record)
    spec, files = record['mesh'], record['mesh_manifest']
    design.check_groups(record, grid, 0, ('mesh',))
    meshes.check_quality(record, payload, spec)
    if grid == 'M':
        published = json.loads(BASELINE.read_text())
        for case in (published[f'aoa{angle}'] for angle in parameters.ANGLES):
            require(mesh_hashes(files) | {DICTIONARY: files.get(DICTIONARY)} ==
                    mesh_hashes(case) | {DICTIONARY: case[DICTIONARY]}, 'M is not the mesh of the published baseline')
    inputs.check_rendered(files, grid, 0)
    mesh = meshes.Mesh(payload/'constant/polyMesh')
    meshes.check_topology(mesh, spec)
    if grid in design.OPEN:
        meshes.check_extrusion(mesh)
    else:
        meshes.check_geometry(mesh, inputs.points(grid), spec['surface'])


def report(root, pinned):
    """The mesh-check record."""
    reasons, grids = Reasons(), {}
    record = reasons.attempt('', read, root, pinned)
    if record:
        reasons.attempt('', check, root, record)
        for grid in sorted({p.split('/')[0] for p in record['files'] if '/' in p}):
            found = Reasons()
            found.attempt('', check_grid, root, grid)
            status = 'rejected' if found else 'open' if grid in design.OPEN else 'consistent'
            grids[grid] = dict(status=status, reasons=[*found, *([design.OPEN[grid]] if grid in design.OPEN else [])])
    return dict(schema='m12/mesh-check/1', study_id=root.parent.name, revision=int(root.name), provenance_sha256=pinned,
                producer_sha256=record['code_sha256'] if record else None, reasons=list(reasons), grids=grids,
                design_review='pending', physical_validation='not_validated')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision', type=Path)
    parser.add_argument('provenance_sha256')
    args = parser.parse_args()
    result = report(args.revision, args.provenance_sha256)
    with open('mesh-check.json', 'x') as out:
        out.write(json.dumps(result, indent=2)+'\n')
    for grid, entry in result['grids'].items():
        print(f"{grid}: {entry['status']}", *(f'\n    {r}' for r in entry['reasons']))
    print(f"Written by code {result['producer_sha256']}. Compare it with the reviewed studies/mesh.")
    if result['reasons'] or not result['grids'] or any(g['status'] == 'rejected' for g in result['grids'].values()):
        sys.exit('Mesh stage refused.\n  '+'\n  '.join(result['reasons'] or ['See the grids above']))
    print('The records and meshes are consistent. Design review: pending. Nothing is approved.')


if __name__ == '__main__':
    main()
