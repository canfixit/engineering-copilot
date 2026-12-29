# SPDX-License-Identifier: Apache-2.0
# shellcheck shell=bash
# What the offline rehearsal of docs/adr/0006-rehearsal-sender.md needs next to its containers. Sourced after
# common.sh by the tests, which give a new directory of their own. Never opens a real credential.
# shellcheck disable=SC2154  # root is set there.

# No network, no capabilities, read-only root and the caller's user ID, for what makes or reads REHEARSAL_DIR.
rehearsal_offline() {
    docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" "$@"
}

# rehearsal_files DIRECTORY: a made-up credential, a certificate of the stand-in and an empty ledger, which is
# not provisioned.
rehearsal_files() {
    local python
    python=$(sed -n 's/^FROM \(python:[^ ]*\) AS base$/\1/p' "$root/backend/Dockerfile")
    mkdir "$1"
    mkdir -m 700 "$1/ledger"
    (umask 077; echo "canary-credential-$(od -An -N16 -tx8 /dev/urandom | tr -d ' \n')" > "$1/credential")
    rehearsal_offline --mount "type=bind,src=$1,dst=/out" "$python" \
        openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=Disposable rehearsal' \
        -addext subjectAltName=DNS:api.openai.com -keyout /out/key.txt -out /out/provider.txt 2>/dev/null
}

# rehearsal_provision DIRECTORY: the one explicit approval. Prints its ID. Refuses a ledger that is not empty.
rehearsal_provision() {
    rehearsal_offline --mount "type=bind,src=$1/ledger,dst=/ledger" \
        --entrypoint node "engineering-copilot/copilot-sender:$COPILOT_IMAGE_TAG" sender/provision.js
}

# The caller defines rehearsal, which runs Compose with compose.rehearsal.yaml for its own project.

# shellcheck disable=SC2034  # Used by the callers.
rehearsal_parts=(copilot copilot-sender copilot-provider)
# rehearsal_renew SERVICE...: start them in new containers, which know only what is in REHEARSAL_DIR.
rehearsal_renew() {
    rehearsal up --detach --wait --no-build --no-deps --force-recreate "$@" >/dev/null 2>&1 || die 'The rehearsal did not start'
}
# What the stand-in saw since it was started: a line for each connection and each request.
provider_log() { rehearsal logs --no-color --no-log-prefix copilot-provider 2>/dev/null || true; }
connected() { provider_log | grep -c '"event":"connection"' || true; }

# rehearsal_hashes: the reviewed hashes of docs/copilot-smoke-test.md, as they were when Codex reviewed them.
rehearsal_hashes() {
    local found
    found=$(git -C "$root" show 736a3819c12fea995c580fced2bac001694f9635:docs/copilot-smoke-test.md | grep -oE '`[0-9a-f]{64}`' | tr -d '`')
    [[ $(wc -l <<< "$found") == 3 ]] || die 'The reviewed hashes were not found'
    echo "$found"
}
