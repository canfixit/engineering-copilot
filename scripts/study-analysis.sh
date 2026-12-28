#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Offline analysis of M12 sensitivity studies. Starts no solver and writes no evidence.
#   scripts/study-analysis.sh test [NAME]     all test files, or tests/test_NAME.py
#   scripts/study-analysis.sh archive
#   scripts/study-analysis.sh verify REVISION_DIR FACTOR ANGLE PROVENANCE_SHA256
# Hold the shared lock while it runs: flock /tmp/engineering-copilot-m11-m13.lock scripts/study-analysis.sh test
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

usage() { die 'Usage: scripts/study-analysis.sh test [NAME] | archive | verify REVISION_DIR FACTOR ANGLE PROVENANCE_SHA256'; }

analysis() {
    sandbox --tmpfs /tmp:rw,nosuid,nodev,size=512m --memory=4g --cpus=4 --pids-limit=128 \
        --env PYTHONPATH=/app:/app/src --env PYTHONDONTWRITEBYTECODE=1 \
        --mount "type=bind,src=$root/studies/analysis,dst=/app/studies/analysis,readonly" \
        --mount "type=bind,src=$root/results/baseline,dst=/app/results/baseline,readonly" \
        --mount "type=bind,src=$root/docs/m12-protocol.md,dst=/app/docs/m12-protocol.md,readonly" "$@"
}

case "${1:-}" in
    test)
        [[ $# -eq 1 || ( $# -eq 2 && "$2" =~ ^[a-z_]+$ ) ]] || usage
        image=$(image_id "$OPENFOAM_IMAGE")
        echo "Suite: analysis. Image: $image"
        analysis --workdir /app "$image" python studies/analysis/tests/run.py "${@:2}"
        ;;
    archive)
        [[ $# -eq 1 ]] || usage
        image=$(image_id "$OPENFOAM_IMAGE")
        out=$(new_dir local-archive/m12-reports/archive)
        analysis --mount "type=bind,src=$out,dst=/work" --workdir /work "$image" \
            python -m studies.analysis.archive
        echo "Report: $out"
        ;;
    verify)
        [[ $# -eq 5 ]] || usage
        [[ "$3" =~ ^[a-z]+$ && "$4" =~ ^[05]$ && "$5" =~ ^[0-9a-f]{64}$ ]] || usage
        revision=$(existing_dir "$2")
        number=$(basename "$revision")
        study=$(dirname "$revision")
        name=$(basename "$study")
        # The directory names are part of the record, so they are kept inside the container.
        [[ "$number" =~ ^[1-9][0-9]*$ && "$name" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] ||
            die 'Expected a <study_id>/<revision> directory'
        image=$(image_id "$OPENFOAM_IMAGE")
        out=$(new_dir local-archive/m12-reports/verify)
        echo "Report: $out"
        analysis --mount "type=bind,src=$study,dst=/studies/$name,readonly" \
            --mount "type=bind,src=$out,dst=/work" --workdir /work "$image" \
            python -m studies.analysis.verify "/studies/$name/$number" "$3" "$4" "$5"
        ;;
    *) usage ;;
esac
