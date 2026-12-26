#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Assess convergence, wall data and pressure integration for two solved runs.
# Usage: scripts/assess.sh evidence/<0-degree run> evidence/<5-degree run>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 2 ]] || die 'Usage: scripts/assess.sh evidence/<0-degree run> evidence/<5-degree run>'
zero=$(existing_dir "$1"); five=$(existing_dir "$2")
image=$(image_id "$OPENFOAM_IMAGE")
out=$(new_dir evidence/review)
echo "Assessment: ${out#"$root"/}"
printf '%s\n' "$(run_name "$zero")" "$(run_name "$five")" > "$out/runs.txt"
sandbox --mount "type=bind,src=$zero,dst=/zero,readonly" --mount "type=bind,src=$five,dst=/five,readonly" \
    --mount "type=bind,src=$out,dst=/work" "$image" \
    python -m validation.assess /zero /five 2>&1 | tee "$out/review.log"
