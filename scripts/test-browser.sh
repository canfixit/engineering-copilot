#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Check the comparison of two runs in a real browser, with the workbench built from this tree.
# No solver is started and nothing is stored. The workbench on port 8080 is not touched.
# Usage: scripts/test-browser.sh [live]
#
#   (none)  Recorded API answers, served without an API. Synthetic, incompatible and missing
#           evidence are covered here only.
#   live    The API that scripts/app.sh started, through nginx and through the development
#           server. Needs the two runs of the v0.3.0 acceptance, which only the installation
#           that made them has. Also takes the screenshots.
#
# Writes observations and screenshots to a new directory, evidence/browser-*.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 || "$*" == live ]] || die 'Usage: scripts/test-browser.sh [live]'
cd "$root"
# Chromium with its libraries and Node.js. Playwright itself is not used. About 1 GB to download.
browser=mcr.microsoft.com/playwright@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
docker image inspect "$browser" >/dev/null 2>&1 || die "The browser image is missing. Run: docker pull $browser"
project="ec-browser-$$"
export WEB_IMAGE_TAG="browser-$$" WEB_PORT=0 WEB_DEV_PORT=0 EC_API_NETWORK=$project
[[ $# == 0 ]] || EC_API_NETWORK="${COMPOSE_PROJECT_NAME:-engineering-copilot}_localhost"
web() { docker compose --project-name "$project" -f compose.web.yaml --profile dev "$@"; }
work=$(mktemp -d)
cleanup() {
    local status=$?
    # The containers, the images' tags and the network were created by this run.
    web down >/dev/null 2>&1 || true
    docker image rm "engineering-copilot/web:$WEB_IMAGE_TAG" "engineering-copilot/web-dev:$WEB_IMAGE_TAG" >/dev/null 2>&1 || true
    [[ "$EC_API_NETWORK" != "$project" ]] || docker network rm "$project" >/dev/null 2>&1 || true
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT

if [[ $# == 0 ]]; then
    docker network create --internal "$project" >/dev/null
else
    docker network inspect "$EC_API_NETWORK" >/dev/null 2>&1 || die 'The API is not running. Run scripts/app.sh up first.'
fi
web build web dev >/dev/null 2>&1 || die 'The workbench images were not built'
docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    "engineering-copilot/web-dev:$WEB_IMAGE_TAG" cat node_modules/axe-core/axe.min.js > "$work/axe.min.js"
out=$(new_dir evidence/browser)
{ git rev-parse HEAD 'HEAD^{tree}'; git status --porcelain; echo "$browser"; } > "$out/source.txt"

# check MODE SERVICE PORT: the browser shares the network of the service, so that the page has
# the address 127.0.0.1, the only one its proxy accepts. It has no other network.
check() {
    web up --detach --wait "$2" >/dev/null 2>&1 || die "The service $2 did not start"
    mkdir "$out/$2"
    echo "== $2, $1"
    docker run --rm --network "container:$(web ps --quiet "$2")" --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user "$(id -u):$(id -g)" --init --shm-size=512m --env HOME=/tmp \
        --tmpfs /tmp:rw,nosuid,nodev,size=512m \
        --mount "type=bind,src=$root/frontend,dst=/app,readonly" \
        --mount "type=bind,src=$root/results/baseline,dst=/baseline,readonly" \
        --mount "type=bind,src=$work,dst=/axe,readonly" \
        --mount "type=bind,src=$out/$2,dst=/out" \
        "$browser" node /app/tests/browser/acceptance.ts "$1" "http://127.0.0.1:$3" /out | tee "$out/$2/checks.txt"
}
if [[ $# == 0 ]]; then
    check recorded web 8080
else
    check live web 8080
    check live dev 5173
fi
echo "PASS: comparison in a browser. No solver was run. Written to ${out#"$root"/}"
