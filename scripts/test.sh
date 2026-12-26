#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the deterministic test suite in the OpenFOAM image. No solver is started.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
image=$(image_id "$OPENFOAM_IMAGE")
sandbox --tmpfs /tmp:rw,nosuid,nodev,size=256m --workdir /app \
    --mount "type=bind,src=$root/tests,dst=/app/tests,readonly" \
    --mount "type=bind,src=$root/results,dst=/app/results,readonly" \
    --mount "type=bind,src=$root/docs,dst=/app/docs,readonly" \
    --mount "type=bind,src=$root/scripts,dst=/app/scripts,readonly" \
    --mount "type=bind,src=$root/backend/app,dst=/app/backend/app,readonly" \
    --mount "type=bind,src=$root/compose.yaml,dst=/app/compose.yaml,readonly" \
    "$image" python -m unittest discover -s tests "$@"
