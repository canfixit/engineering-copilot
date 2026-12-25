#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Resolve backend/pyproject.toml into exact, hashed versions. Needs the network.
# Usage: scripts/lock-backend.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
base=$(sed -n 's/^FROM \(python:[^ ]*\).*/\1/p' "$root/backend/Dockerfile" | head -n 1)
docker run --rm --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
    --env HOME=/tmp --mount "type=bind,src=$root/backend,dst=/backend" --workdir /backend "$base" bash -ec '
        python -m venv /tmp/uv
        /tmp/uv/bin/pip install --quiet --disable-pip-version-check uv==0.9.18
        lock() { /tmp/uv/bin/uv pip compile --quiet --python-version 3.12 --python-platform x86_64-manylinux_2_28 \
            --generate-hashes --no-header "$@"; }
        lock pyproject.toml -o requirements/runtime.txt
        lock pyproject.toml --extra dev -c requirements/runtime.txt -o requirements/dev.txt'
echo 'Updated backend/requirements. Rebuild and run the tests before committing.'
