#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Compare fresh runs and their assessment with the archived baseline.
# Usage: scripts/verify-release.sh <0-degree run> <5-degree run> <review directory>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 3 ]] || die 'Usage: scripts/verify-release.sh <0-degree run> <5-degree run> <review directory>'
zero=$(existing_dir "$1"); five=$(existing_dir "$2"); review=$(existing_dir "$3")
[[ -f "$review/summary.json" ]] || die "No accepted assessment in $3. Run scripts/assess.sh first."
image=$(image_id "$OPENFOAM_IMAGE")
out=$(new_dir evidence/release)
echo "Release verification: ${out#"$root"/}"
sandbox --mount "type=bind,src=$zero,dst=/runs/$(run_name "$zero"),readonly" \
    --mount "type=bind,src=$five,dst=/runs/$(run_name "$five"),readonly" \
    --mount "type=bind,src=$review,dst=/review,readonly" \
    --mount "type=bind,src=$root/results/baseline,dst=/baseline,readonly" \
    --mount "type=bind,src=$out,dst=/work" "$image" python -m validation.release \
    "/runs/$(run_name "$zero")" "/runs/$(run_name "$five")" /review /baseline 2>&1 | tee "$out/release.log"
