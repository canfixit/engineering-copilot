#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Generate both mesh variants. The revised one must match the solved baseline.
# The original one must be rejected for its documented reasons.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || die 'Usage: scripts/check-mesh-variants.sh'
image=$(image_id "$OPENFOAM_IMAGE")
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
"$root/scripts/generate-mesh.sh" revised >"$work/revised.log" 2>&1 || { cat "$work/revised.log"; die 'Revised mesh failed'; }
if "$root/scripts/generate-mesh.sh" original >"$work/original.log" 2>&1; then die 'Original mesh was accepted'; fi
revised=$(sed -n 's/^Mesh evidence: //p' "$work/revised.log"); original=$(sed -n 's/^Mesh evidence: //p' "$work/original.log")
[[ -n "$revised" && -n "$original" ]] || { cat "$work"/*.log; die 'Mesh evidence not found'; }
sandbox -i --mount "type=bind,src=$root/$revised,dst=/revised,readonly" \
    --mount "type=bind,src=$root/$original,dst=/original,readonly" \
    --mount "type=bind,src=$root/results/baseline,dst=/baseline,readonly" "$image" python - <<'PY'
import json
from pathlib import Path
from simulation import integrity

load = lambda path: json.loads(Path(path).read_text())
published, quality = load('/baseline/provenance/input-manifest.json'), load('/baseline/summaries/mesh-quality.json')
fresh = load('/revised/manifest.json')['sha256']
for case in ('aoa0', 'aoa5'):
    assert integrity.hashes(Path('/revised')/case) == fresh[case] == published[case], f'{case} differs from the baseline'
assert integrity.mesh_hashes(fresh['aoa0']) == integrity.mesh_hashes(fresh['aoa5']), 'Cases do not share a mesh'
for name in ('revised', 'original'):
    record = load(f'/{name}/mesh-quality.json')
    assert record.pop('variant') == name and record == quality[name], f'{name} quality differs: {record}'
assert quality['revised']['passed'] and quality['revised']['cells'] == 80640
rejected = quality['original']
assert not rejected['passed'] and rejected['failed_checks'] == 2 and rejected['small_determinant_cells'] == 10064
assert not Path('/original/manifest.json').exists(), 'A rejected mesh must have no manifest'
print('ok    revised mesh: 80,640 cells, identical to the baseline, shared by both cases')
print(f"ok    original mesh rejected: aspect ratio {rejected['max_aspect_ratio']:,.0f}, "
      f"{rejected['small_determinant_cells']:,} small determinants")
PY
grep -q 'Mesh rejected' "$work/original.log" || die 'Original mesh failed for another reason'
echo "Mesh evidence: $revised"
