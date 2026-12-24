#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Confirm the ParaView image renders off screen, without WSLg or a GPU.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
image=$(image_id "$PARAVIEW_IMAGE")
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir "$work/src" "$work/out"
mkdir "$work/src/postprocessing"
cp "$root/tests/fixtures/paraview_smoke.py" "$work/src/postprocessing/"
docker run --rm --init --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=512m --shm-size=256m \
    -e MODE=png --mount "type=bind,src=$work/src,dst=/app/src,readonly" \
    --mount "type=bind,src=$work/out,dst=/exports" "$image" paraview_smoke.py
[[ -s "$work/out/smoke.png" ]]
