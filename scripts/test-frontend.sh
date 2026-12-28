#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Check the workbench offline: API types, type checking, lint, tests and build. No services
# are started. Usage: scripts/test-frontend.sh [vitest arguments, to run only those tests]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
cd "$root"
export EC_API_NETWORK=unused  # compose.web.yaml requires a name.
docker compose --project-name engineering-copilot-web -f compose.web.yaml build --quiet dev
mounts=()
for name in src tests public index.html package.json tsconfig.json vite.config.ts eslint.config.js; do
    mounts+=(--mount "type=bind,src=$root/frontend/$name,dst=/app/$name,readonly")
done
# frontend/ is /app here, so ../results in the repository is /results. Tests read the published histories.
mounts+=(--mount "type=bind,src=$root/results/baseline/data,dst=/results/baseline/data,readonly")
# The sandbox of common.sh, without the engineering source.
in_image() {
    docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
        --user "$(id -u):$(id -g)" --env NO_COLOR=1 --tmpfs /tmp:rw,nosuid,nodev,size=256m "${mounts[@]}" \
        "engineering-copilot/web-dev:${WEB_IMAGE_TAG:-dev}" "$@"
}
if [[ $# -gt 0 ]]; then in_image npm run --silent test -- "$@"; exit; fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
names=(types typecheck lint test build)
pids=()
scripts/frontend-types.sh --check > "$work/types" 2>&1 & pids+=($!)
in_image npm run --silent typecheck > "$work/typecheck" 2>&1 & pids+=($!)
in_image npm run --silent lint > "$work/lint" 2>&1 & pids+=($!)
in_image npm run --silent test > "$work/test" 2>&1 & pids+=($!)
in_image npm run --silent build -- --outDir /tmp/dist > "$work/build" 2>&1 & pids+=($!)
failed=0
for i in "${!pids[@]}"; do
    if wait "${pids[$i]}"; then echo "ok     ${names[$i]}"; else echo "FAILED ${names[$i]}"; cat "$work/${names[$i]}"; failed=1; fi
done
grep -E 'Tests  |Test Files ' "$work/test" || true
[[ $failed == 0 ]] || die 'FAILED'
echo 'PASS: workbench checks'
