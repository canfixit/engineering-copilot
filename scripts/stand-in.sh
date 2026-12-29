# SPDX-License-Identifier: Apache-2.0
# shellcheck shell=bash
# The live parts of docs/adr/0007-live-sender.md as the tests start them: compose.copilot.yaml itself, with a made-up
# credential, a stand-in that has the name of the provider, and no way out. Sourced after common.sh and disposable.sh by
# scripts/test-gateway.sh and scripts/test-browser.sh. Never opens the credential or the ledger of an installation.
#
# The caller sets work, a new directory of its own, and exports HOME="$work/home", COPILOT_IMAGE_TAG and COPILOT_USER. It sets
# live_project, calls base_images, and defines compose, which runs Compose for that project with compose.copilot.yaml and "$work/isolated.yaml".
# shellcheck disable=SC2154,SC2034  # What the caller sets, and what it reads.

# base_images: sets node and python. Not while this is sourced, because most of what sources it needs neither.
base_images() {
    node=$(sed -n 's/^FROM \(node:[^ ]*\) AS runtime$/\1/p' "$root/gateway/Dockerfile")
    python=$(sed -n 's/^FROM \(python:[^ ]*\) AS base$/\1/p' "$root/backend/Dockerfile")
    [[ -n "$node" && -n "$python" ]] || die 'The base images were not found'
}
offline=(docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges --rm)
alone=(--user "$(id -u):$(id -g)" --network=none)
parts=(copilot copilot-sender copilot-egress)

# certificate DIRECTORY NAME: one that is valid for this name, and nobody vouches for
certificate() {
    mkdir -p "$1"
    "${offline[@]}" "${alone[@]}" --mount "type=bind,src=$1,dst=/out" "$python" openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
        -subj '/CN=Disposable test' -addext "subjectAltName=DNS:$2" -keyout /out/key.txt -out /out/provider.txt 2>/dev/null
}
# trust CA_FILE: what a test adds to compose.copilot.yaml. The outside has no way out here, and the stand-in is on it.
trust() {
    cat > "$work/isolated.yaml" <<YAML
services:
  copilot-sender:
    environment: {NODE_EXTRA_CA_CERTS: /ca.txt}
    volumes: ["$1:/ca.txt:ro"]
networks:
  outside: {internal: true}
YAML
}
# prepare: a made-up credential, the images, and a certificate for the stand-in. Sets key, secret and state.
prepare() {
    local making
    # Everything below writes to HOME, and approve empties a directory in it.
    [[ -n "$work" && "$HOME" == "$work/home" ]] || die 'This is not the HOME of a test. Nothing was made.'
    state="$HOME/.local/state/engineering-copilot/openai-live"
    secret="$HOME/.config/engineering-copilot/openai_api_key"
    key="canary-credential-$(od -An -N16 -tx8 /dev/urandom | tr -d ' \n')"
    mkdir -p "$(dirname "$secret")"
    (umask 077; echo "$key" > "$secret")
    [[ "$(stat -c '%a %u %g' "$secret")" == "600 $(id -u) $(id -g)" ]] || die 'The made-up credential is not a file with mode 0600 of this user'
    certificate "$work/tls" api.openai.com & making=$!
    trust "$work/tls/provider.txt"
    compose build --quiet "${parts[@]}"
    wait "$making"
    cp "$secret" "$work/tls/credential"
}
# approve: a new ledger, as "scripts/copilot.sh provision" makes it.
approve() {
    [[ -n "$work" && "$state" == "$work/home/"* ]] || die 'This is not the ledger of a test. Nothing was changed.'
    rm -rf -- "$state"; mkdir -p "$(dirname "$state")"; mkdir -m 700 "$state"
    "${offline[@]}" "${alone[@]}" --mount "type=bind,src=$state,dst=/ledger" --entrypoint node "engineering-copilot/copilot-sender:$COPILOT_IMAGE_TAG" sender/provision.js >/dev/null
}
# stand_in FAULT [TLS_DIRECTORY]: a new stand-in with the name of the provider, once nothing has a way out.
stand_in() {
    local network
    compose create --no-build "${parts[@]}" >/dev/null 2>&1
    for network in copilot sender egress outside; do
        [[ "$(docker network inspect --format '{{.Internal}}' "${live_project}_$network")" == true ]] || die "The network $network has a way out. Nothing was sent."
    done
    docker rm --force "$live_project-peer" >/dev/null 2>&1 || true
    docker run --detach --name "$live_project-peer" --network "${live_project}_outside" --network-alias api.openai.com --network-alias elsewhere.test --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges "${alone[@]:0:2}" --init --env "FAULT=$1" --mount "type=bind,src=${2:-$work/tls},dst=/run/rehearsal,readonly" \
        --mount "type=bind,src=$root/gateway,dst=/app,readonly" "$node" node /app/fake/provider.js >/dev/null
    for _ in {1..100}; do [[ "$(peer)" != *'"ready"'* ]] || return 0; sleep .1; done
    die 'The stand-in did not start'
}
# What the stand-in saw since it was started: a line for each connection and each request.
peer() { docker logs "$live_project-peer" 2>&1; }
requests() { peer | grep -c '"event":"request"' || true; }
connections() { peer | grep -c '"event":"connection"' || true; }
# live_up: the live parts in new containers, which know only what is in the ledger. Only after stand_in.
live_up() { COPILOT_LIVE=yes compose up --detach --wait --no-build --force-recreate "${parts[@]}" >/dev/null 2>&1 || die 'The live parts did not start'; }
