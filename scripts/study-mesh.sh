#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# M12 mesh-only audits. Runs blockMesh, checkMesh and foamDictionary, never a solver.
# The output holds no solver case, so nothing here can be launched or approved.
# Usage: scripts/study-mesh.sh test
#        scripts/study-mesh.sh audit <study uuid> <revision> [C|M|F|H|R|D ...]
# M is always audited, because every other grid is compared with it. All grids by default.
# This is heavy work. Hold the shared lock while it runs:
#        flock /tmp/engineering-copilot-m11-m13.lock scripts/study-mesh.sh ...
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/study-mesh.sh test | audit <study uuid> <revision> [C|M|F|H|R|D ...]'
mode=${1:-}; [[ $# == 0 ]] || shift
options=(--cpus=4 --pids-limit=256 --memory=6g --memory-swap=6g --tmpfs '/tmp:rw,nosuid,nodev,size=2g'
    --workdir /app --env PYTHONPATH=/app:/app/src --env PYTHONDONTWRITEBYTECODE=1)
for path in studies/mesh results/baseline docs/m12-protocol.md scripts/common.sh scripts/study-mesh.sh; do
    options+=(--mount "type=bind,src=$root/$path,dst=/app/$path,readonly")
done
case "$mode" in
    test)
        [[ $# == 0 ]] || die "$usage"
        image=$(image_id "$OPENFOAM_IMAGE")
        echo "Suite: studies/mesh, image $image"
        logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
        # Each file in a container of its own, at the same time. Two of them make real meshes.
        pids=(); names=()
        for file in "$root"/studies/mesh/tests/test_*.py; do
            name=$(basename "$file"); names+=("$name")
            sandbox "${options[@]}" "$image" python -m unittest discover -s studies/mesh/tests -p "$name" -v \
                >"$logs/$name" 2>&1 & pids+=($!)
        done
        failed=0 count=0
        for i in "${!pids[@]}"; do
            wait "${pids[i]}" || failed=1
            cat "$logs/${names[i]}"
            ran=$(sed -nE 's/^Ran ([0-9]+) tests? in .*/\1/p' "$logs/${names[i]}")
            [[ "${ran:-0}" -gt 0 ]] || { echo "No test ran in ${names[i]}"; failed=1; }
            count=$((count+${ran:-0}))
        done
        [[ "$failed" == 0 ]] || die "FAILED: studies/mesh, $count tests"
        echo "PASS: studies/mesh, $count tests"
        ;;
    audit)
        [[ $# -ge 2 && "$1" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ && "$2" =~ ^[1-9][0-9]{0,5}$ ]] || die "$usage"
        study=$1 revision=$2; shift 2
        for grid in "$@"; do [[ "$grid" =~ ^[CMFHRD]$ ]] || die "$usage"; done
        base=$root/local-archive/m12/$study
        for path in "$root/local-archive" "$root/local-archive/m12" "$base"; do
            [[ ! -L "$path" ]] || die "Refusing a link: ${path#"$root"/}"
        done
        # A correction is a new revision that names the one before it. Nothing is overwritten.
        if ((revision > 1)); then
            parent=$base/$((revision-1))/meshes/provenance.json
            [[ -f "$parent" && ! -L "$parent" ]] || die "Revision $((revision-1)) has no mesh provenance."
            options+=(--mount "type=bind,src=$parent,dst=/parent.json,readonly")
        fi
        [[ ! -e "$base/$revision" && ! -L "$base/$revision" ]] ||
            die "Revision $revision of this study exists. Nothing was changed. Use a new revision."
        image=$(image_id "$OPENFOAM_IMAGE")
        mkdir -p "$base"; mkdir "$base/$revision"
        echo "Mesh audit: ${base#"$root"/}/$revision"
        sandbox "${options[@]}" --mount "type=bind,src=$base/$revision,dst=/output" "$image" \
            python -m studies.mesh.audit --study "$study" --revision "$revision" --image "$image" "$@"
        ;;
    *) die "$usage";;
esac
