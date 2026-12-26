#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Resolve frontend/package.json into exact, hashed versions. Needs the network.
# Usage: scripts/lock-frontend.sh [npm install arguments, such as --save-exact react@19]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
base=$(sed -n 's/^FROM \(node:[^ ]*\).*/\1/p' "$root/frontend/Dockerfile" | head -n 1)
docker run --rm --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
    --env HOME=/tmp --mount "type=bind,src=$root/frontend,dst=/frontend" --workdir /frontend "$base" \
    npm install --package-lock-only --ignore-scripts --no-fund --no-update-notifier "$@"
echo 'Updated frontend/package-lock.json. Rebuild and run the tests before committing.'
