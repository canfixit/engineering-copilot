#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the opt-in gateway of the assistant next to the workbench. Usage: scripts/copilot.sh <command>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/copilot.sh build|fake|provision|live|status|logs|stop
       scripts/copilot.sh diagnostic-plan
       scripts/copilot.sh diagnostic-provision|diagnostic-live UUID

  build      Build the images. Needs the network.
  fake       Serve the workbench with made-up answers. No credential, no way out.
  provision  Make the approval of three live requests, once and at a terminal. Starts and sends nothing.
  live       Serve the workbench with the way to OpenAI. Not approved for use. Needs COPILOT_LIVE=yes, the
             approval and a typed phrase at a terminal. See docs/adr/0007-live-sender.md.
  status     Show the services
  logs       Follow the logs of the gateway and of the parts behind it
  stop       Remove them. scripts/web.sh up then takes the workbench off their network.'
cd "$root"
case "${1:-}" in
    diagnostic-provision|diagnostic-live) [[ $# == 2 ]] || die "$usage";;
    *) [[ $# == 1 ]] || die "$usage";;
esac
app=${COMPOSE_PROJECT_NAME:-engineering-copilot}
EC_API_NETWORK="${app}_localhost" COPILOT_USER="$(id -u):$(id -g)"
export EC_API_NETWORK COPILOT_USER
sender="engineering-copilot/copilot-sender:${COPILOT_IMAGE_TAG:-dev}"
ledger="$HOME/.local/state/engineering-copilot/openai-live"
live=(copilot copilot-sender copilot-egress)
extra=()
compose() { docker compose --project-name "$app-web" -f compose.web.yaml -f compose.copilot.yaml "${extra[@]}" --profile fake --profile live "$@"; }
remove() { compose rm --stop --force "${live[@]}" copilot-fake; }
up() { # up SERVICE...: the workbench with these and no other part of a gateway
    docker network inspect "$EC_API_NETWORK" >/dev/null 2>&1 ||
        die "The network $EC_API_NETWORK does not exist. Run scripts/app.sh up first."
    # Two of them have the same name on the network.
    remove >/dev/null 2>&1
    compose up --detach --wait --no-build web "$@" || { remove >/dev/null 2>&1; die 'It did not start, and its parts were removed.'; }
    echo "Workbench: http://$(compose port web 8080)"
}
offline() { docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --user "$COPILOT_USER" "$@"; }
not_root() { [[ "$(id -u)" != 0 ]] || die 'Nothing was done. Root must not own or open the approval or the credential. Run this as yourself.'; }
has_image() { docker image inspect "$sender" >/dev/null 2>&1 || die "Nothing was done. The image $sender is missing. Run scripts/copilot.sh build."; }
agree() { # agree VERB: a person at a terminal has to type a phrase that is bound to the requests in the image
    local plan phrase typed
    [[ -t 0 ]] || die 'Nothing was done. This needs a person at a terminal.'
    has_image
    if [[ $# == 2 ]]; then
        plan=$2
    else
        # shellcheck disable=SC2016  # For Node, not for this shell.
        plan=$(offline --entrypoint node "$sender" --input-type=module --eval \
            'import { PLAN } from "/app/src/plan.js"; for (const { step, sha256, text } of PLAN) console.log(`  ${step}  ${sha256}  ${text}`);')
    fi
    phrase="$1 $(sha256sum <<< "$plan" | cut -c1-12)"
    cat <<TEXT
These requests can be sent to OpenAI, each once and in this order. They cost money and leave this computer:

$plan

Go on only if live use was approved, and if the OpenAI project enforces a hard limit. A budget or an alert
alone stops nothing. See docs/adr/0007-live-sender.md#before-live-use.

Type "$phrase" to go on:
TEXT
    read -r typed
    [[ "$typed" == "$phrase" ]] || die 'Nothing was done. That is not the phrase.'
}

diagnostic() {
    local action=$1 id=$2 preview directory summary
    not_root
    [[ "$id" =~ ^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$ ]] || die 'Expected a diagnostic UUID.'
    [[ -d "$ledger" && ! -L "$ledger" ]] || die 'Missing original ledger or unsafe link.'
    directory="$(dirname "$ledger")/diagnostic-$id"
    DIAGNOSTIC_ID=$id
    DIAGNOSTIC_IMAGE=$(image_id "$sender")
    local -a prior=(--mount "type=bind,src=$ledger,dst=/prior,readonly" --entrypoint node)
    preview=$(offline "${prior[@]}" "$DIAGNOSTIC_IMAGE" sender/ready.js preview "$id" "$DIAGNOSTIC_IMAGE") ||
        die 'Expected an original approval with only step 1 reserved. Check the sender build.'
    DIAGNOSTIC_PRIOR=${preview%%$'\n'*}
    [[ "$preview" == *$'\nStep 1 only  '* ]] || die 'Missing diagnostic preview.'
    summary="Diagnostic $id
Sender $DIAGNOSTIC_IMAGE
Prior approval $preview"
    case "$action" in
        diagnostic-plan)
            printf '%s\n' "$summary"
            echo 'Preview only. Obtain separate approval before provisioning.';;
        diagnostic-provision)
            [[ ! -e "$directory" && ! -L "$directory" ]] || die 'That attempt already exists. Stop.'
            agree APPROVE-DIAGNOSTIC "$summary"
            mkdir -m 700 "$directory"
            offline "${prior[@]}" --mount "type=bind,src=$directory,dst=/ledger" "$DIAGNOSTIC_IMAGE" \
                sender/ready.js provision-diagnostic "$id" "$DIAGNOSTIC_IMAGE" "$DIAGNOSTIC_PRIOR" ||
                die 'Provisioning failed. Preserve the directory and stop.';;
        diagnostic-live)
            [[ "${COPILOT_LIVE:-}" == yes ]] || die 'Live use is off.'
            [[ -d "$directory" && ! -L "$directory" ]] || die 'No diagnostic approval.'
            offline "${prior[@]}" --mount "type=bind,src=$directory,dst=/ledger,readonly" "$DIAGNOSTIC_IMAGE" \
                sender/ready.js check-diagnostic "$id" "$DIAGNOSTIC_IMAGE" "$DIAGNOSTIC_PRIOR" ||
                die 'Missing, changed or spent approval. Stop.'
            agree LIVE-DIAGNOSTIC "$summary"
            [[ "$(image_id "$sender")" == "$DIAGNOSTIC_IMAGE" ]] || die 'Sender image changed. Stop.'
            export COPILOT_LIVE DIAGNOSTIC_ID DIAGNOSTIC_IMAGE DIAGNOSTIC_PRIOR
            extra=(-f compose.diagnostic.yaml)
            up "${live[@]}"
            echo "Diagnostic $id is LIVE. Step 1 once only. Stop after the outcome.";;
    esac
}

case "$1" in
    diagnostic-plan) diagnostic "$1" "$(cat /proc/sys/kernel/random/uuid)";;
    diagnostic-provision|diagnostic-live) diagnostic "$1" "$2";;
    build) compose build "${live[@]}" copilot-fake;;
    fake) up copilot-fake; echo 'The answers of the assistant are SYNTHETIC.';;
    provision)
        not_root
        [[ ! -L "$ledger" ]] || die "Nothing was done. $ledger is a link."
        [[ ! -e "$ledger" || -z "$(ls -A "$ledger")" ]] || die 'Nothing was done. There is an approval already, and only one is ever made here.'
        agree APPROVE
        mkdir -p "$(dirname "$ledger")"
        [[ -d "$ledger" ]] || mkdir -m 700 "$ledger"
        approval=$(offline --mount "type=bind,src=$ledger,dst=/ledger" --entrypoint node "$sender" sender/provision.js)
        echo "Approval $approval was made in $ledger. Nothing was started or sent.";;
    live)
        [[ "${COPILOT_LIVE:-}" == yes ]] || die 'Nothing was started. Live use is off and not approved. See docs/adr/0007-live-sender.md#before-live-use.'
        not_root
        [[ -d "$ledger" && ! -L "$ledger" ]] || die 'Nothing was started. There is no approval. See scripts/copilot.sh provision.'
        has_image  # A directory is no approval. This looks into it without a network or the credential.
        offline --mount "type=bind,src=$ledger,dst=/ledger,readonly" --entrypoint node "$sender" sender/ready.js ||
            die "Nothing was started. $ledger has no approval with a request that can still be sent."
        agree LIVE
        export COPILOT_LIVE
        up "${live[@]}"; echo 'The assistant is LIVE. Each confirmed request goes to OpenAI.';;
    status) compose ps;;
    logs) compose logs --follow --tail 100 "${live[@]}" copilot-fake;;
    stop) remove;;
    *) die "$usage";;
esac
