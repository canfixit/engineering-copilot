#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Test the gateway of the assistant offline, with a made-up credential. Its containers run on
# networks without a way out, where a stand-in has the name of the provider. Never opens the
# credential of an installation, and never touches the development services.
# Usage: scripts/test-gateway.sh [unit|live|denied|fake|rehearsal|stops|ledger|receipts|diagnostic]
#   diagnostic: one linked step through the isolated relay, using only a disposable HOME
#   unit: the tests in one container   live: the live parts of ADR 0007 with a stand-in for OpenAI
#   denied: what must keep them from asking   fake: the made-up answers next to the workbench
#   rehearsal: the three approved requests of ADR 0006, once each, and every other one refused
#   stops: an answer that is not the expected one ends the rehearsal for good
#   ledger: so does a lost sender, a damaged ledger, and another certificate or credential
#   receipts: and a right answer that is lost on its way to the page, or that the disk cannot record
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/rehearsal.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/stand-in.sh"
[[ "$*" =~ ^(unit|live|denied|fake|rehearsal|stops|ledger|receipts|diagnostic)?$ ]] || die 'Usage: scripts/test-gateway.sh [unit|live|denied|fake|rehearsal|stops|ledger|receipts|diagnostic]'
cd "$root"
if [[ $# == 0 ]]; then
    # Each part has names and files of its own, so none can disturb another.
    logs=$(mktemp -d) parts=(unit live denied fake rehearsal stops ledger receipts diagnostic) running=() failed=()
    trap 'rm -rf -- "$logs"' EXIT
    for part in "${parts[@]}"; do scripts/test-gateway.sh "$part" > "$logs/$part" 2>&1 & running+=($!); done
    for i in "${!parts[@]}"; do
        wait "${running[$i]}" || failed+=("${parts[$i]}")
        echo "== ${parts[$i]}"; cat "$logs/${parts[$i]}"
    done
    [[ ${#failed[@]} == 0 ]] || die "FAILED: ${failed[*]}"
    echo 'PASS: gateway. No request left this computer, and no real credential was opened.'
    exit
fi
base_images

if [[ "$1" == unit ]]; then
    "${offline[@]}" --network=none --user 10001:10001 --tmpfs /tmp --workdir /app --env FRONTEND=/frontend \
        --mount "type=bind,src=$root/gateway,dst=/app,readonly" \
        --mount "type=bind,src=$root/frontend,dst=/frontend,readonly" \
        "$node" node --test --test-reporter=spec 'tests/*.test.js'
    exit
fi

work=$(mktemp -d)
name=$(unique ec-gateway-check)
# compose.copilot.yaml finds the credential and the ledger from HOME. This one has made-up files only.
export DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker} HOME="$work/home"
export COMPOSE_PROJECT_NAME=$name COPILOT_IMAGE_TAG=$name WEB_IMAGE_TAG=$name WEB_PORT=0 WEB_DEV_PORT=0
COPILOT_USER="$(id -u):$(id -g)"
export COPILOT_USER EC_API_NETWORK="${name}_localhost"
unset COPILOT_LIVE
# Compose would read the settings of an installation from .env. This test has none.
export COMPOSE_ENV_FILES="$work/none.env"; touch "$COMPOSE_ENV_FILES"
live_project="$name-web"
own=(--project-name "$live_project" -f compose.web.yaml -f compose.copilot.yaml --profile live --profile fake)
compose() { docker compose "${own[@]}" -f "$work/isolated.yaml" "$@"; }
cleanup() {
    local status=$?
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    [[ $status == 0 ]] || { compose logs --tail 20; rehearsal logs --tail 20; peer; } 2>/dev/null || true
    docker rm --force "$live_project-peer" "$name-second" >/dev/null 2>&1 || true
    compose down >/dev/null 2>&1 || true
    rehearsal down >/dev/null 2>&1 || true
    docker network rm "$EC_API_NETWORK" >/dev/null 2>&1 || true
    for image in copilot copilot-fake copilot-sender copilot-egress copilot-provider web; do docker image rm "engineering-copilot/$image:$name" >/dev/null 2>&1 || true; done
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
claim "$name"
checks=0
pass() { checks=$((checks + 1)); echo "ok     $*"; }
is() { [[ "$2" == "$3" ]] || die "$1: expected $3, found $2"; pass "$1"; }

text='Set the angle of attack to 5 degrees.'
valid='{"version":1,"intent":"suggest","slots":{"angle_of_attack":{"start":27,"end":36},"freestream_velocity":null,"density":null,"kinematic_viscosity":null,"chord":null,"span":null,"mesh":null},"field":null,"reason":null,"topic":null}'
ask() { # ask TEXT...: the answers to each, on the network of the proxies
    "${offline[@]}" --network "$name-web_copilot" --user 10001:10001 --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" \
        "$node" node /tests/client.js "$@"
}

# --- The live parts of docs/adr/0007-live-sender.md, with the stand-in for OpenAI of scripts/stand-in.sh ---

go() { # go WHAT...: as step.js says, through the live gateway
    "${offline[@]}" --network "$name-web_copilot" --user 10001:10001 --env MODE=live --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" \
        "$node" node /tests/step.js "$@" | xargs -d '\n'
}
within() { docker exec -i "$(compose ps --quiet "$1")" node - "${@:3}" < "gateway/tests/$2"; } # within SERVICE SCRIPT [arguments]
events() { (cd "$state" && find . -mindepth 1 | sort | xargs); }
# typed PHRASE COMMAND: run scripts/copilot.sh at a terminal of its own, where somebody types this. For the made-up HOME only.
typed() {
    [[ "$HOME" == "$work/home" ]] || die 'This is not the HOME of the test'
    { sleep 2; printf '%s\n' "$1"; sleep 3; } | script -qec "scripts/copilot.sh $2" /dev/null 2>&1 | tr -d '\r' || true
}
stopped_all='409 live stopped 409 live stopped 409 live stopped'

diagnostic() {
    local preview directory before
    prepare
    approve
    ! scripts/copilot.sh diagnostic-plan >/dev/null 2>&1 || die 'An unused approval was accepted as a prior failure'
    DIAGNOSTIC_PRIOR=$(cut -d'"' -f4 "$state/0-approved")
    # Synthetic historical M16 approval, recognised only as a prior reservation.
    printf '{"approval":"%s","state":"approved"}' "$DIAGNOSTIC_PRIOR" > "$state/0-approved"
    printf '{"approval":"%s","state":"reserved","step":1}' "$DIAGNOSTIC_PRIOR" > "$state/1-reserved"
    before=$(sha256sum "$state"/*)
    preview=$(scripts/copilot.sh diagnostic-plan)
    DIAGNOSTIC_ID=$(awk '/^Diagnostic /{print $2}' <<< "$preview")
    DIAGNOSTIC_IMAGE=$(image_id "engineering-copilot/copilot-sender:$name")
    export DIAGNOSTIC_PRIOR DIAGNOSTIC_ID DIAGNOSTIC_IMAGE
    [[ "$preview" == *"Prior approval $DIAGNOSTIC_PRIOR"* && "$preview" == *"$DIAGNOSTIC_IMAGE"* ]] || die 'Wrong approval or image'
    is 'preview binds only the first request' "$(grep '^Step ' <<< "$preview")" "Step 1 only  $(rehearsal_hashes | head -1)  $text"
    directory="$(dirname "$state")/diagnostic-$DIAGNOSTIC_ID"
    ! scripts/copilot.sh diagnostic-provision "$DIAGNOSTIC_ID" </dev/null || die 'No terminal was required'
    mkdir -m 700 "$directory"
    is 'new synthetic ledger has its own approval' "$("${offline[@]}" "${alone[@]}" \
        --mount "type=bind,src=$state,dst=/prior,readonly" --mount "type=bind,src=$directory,dst=/ledger" \
        --entrypoint node "$DIAGNOSTIC_IMAGE" sender/ready.js provision-diagnostic "$DIAGNOSTIC_ID" "$DIAGNOSTIC_IMAGE" "$DIAGNOSTIC_PRIOR")" "$DIAGNOSTIC_ID"
    own+=(-f compose.diagnostic.yaml)
    is 'Compose selects the approved image by ID' "$(compose config --images copilot-sender)" "$DIAGNOSTIC_IMAGE"
    stand_in none
    live_up
    is 'the running sender uses the approved image' "$(docker inspect --format '{{.Image}}' "$(compose ps --quiet copilot-sender)")" "$DIAGNOSTIC_IMAGE"
    is 'the new directory alone is the live ledger' "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/ledger"}}{{.Source}}{{end}}{{end}}' "$(compose ps --quiet copilot-sender)")" "$directory"
    is 'only step one reaches the isolated provider, once' "$(go 2 1 1 2 3)" \
        '403 live not_approved 200 live suggest 409 live stopped 403 live not_approved 403 live not_approved'
    is 'one request and one connection' "$(requests) $(connections)" '1 1'
    is 'the diagnostic relay independently refuses a second connection' "$(docker exec -i "$(compose ps --quiet copilot-sender)" node -e \
        'require("tls").connect({ host: "egress", port: 443, servername: "api.openai.com", ca: require("fs").readFileSync("/ca.txt") }, () => console.log("connected")).on("error", () => console.log("ended"))') $(connections)" 'ended 1'
    # Include hidden entries and quote each filename so spaces cannot mimic two entries.
    is 'successful acknowledgement exhausts the diagnostic' "$(
        cd "$directory" || exit 1
        shopt -s dotglob
        entries=(./*)
        printf '%q\n' "${entries[@]#./}"
    )" $'0-approved\n1-reserved\n2-answered\n3-acknowledged'
    is 'no restart even after success' "$(COPILOT_LIVE=yes scripts/copilot.sh diagnostic-live "$DIAGNOSTIC_ID" </dev/null 2>&1)" \
        'Missing, changed or spent approval. Stop.'
    is 'original history unchanged' "$(sha256sum "$state"/*)" "$before"
}

live() {
    command -v script >/dev/null || die 'This test needs the "script" command from util-linux.'
    prepare
    pass 'the made-up credential is a file with mode 0600 of this user'
    searching=()
    for image in "${parts[@]}"; do # Every file in it, which "save" would compress. As bytes, which is much faster.
        files=$(docker create "engineering-copilot/$image:$name")
        (trap - EXIT; found=$(docker export "$files" | LC_ALL=C grep -caF "$key" || true)
         docker rm "$files" >/dev/null; [[ "$found" == 0 ]]) & searching+=($!)
    done
    docker compose "${own[@]}" --profile dev config --format json > "$work/config.json"
    python3 -I - "$work/config.json" "$HOME" "$root/gateway" <<'PY' || die 'compose.copilot.yaml is not what ADR 0007 says'
import json, sys
config, home, context = json.load(open(sys.argv[1])), *sys.argv[2:]
services = config['services']
parts = {name: services[name] for name in ('copilot', 'copilot-sender', 'copilot-egress', 'copilot-fake')}
for name, service in parts.items():
    assert not {'ports', 'depends_on', 'env_file', 'secrets', 'privileged', 'network_mode', 'extra_hosts', 'devices', 'cap_add'} & service.keys(), service.keys()
    assert service['build']['context'] == context and service['read_only'] and service['cap_drop'] == ['ALL']
    assert service['security_opt'] == ['no-new-privileges:true'] and service['restart'] == 'no'
    assert service['profiles'] == ['fake' if name == 'copilot-fake' else 'live']
    # Nothing here can change whom the sender trusts, and nothing is on by itself.
    assert service.get('environment') == (None if name == 'copilot-fake' else {'COPILOT_LIVE': 'no'}), service.get('environment')
    assert service.get('dns') == (None if name == 'copilot-egress' else ['127.0.0.1']), service.get('dns')
assert [name for name, service in parts.items() if 'volumes' in service] == ['copilot-sender']
bind = {'create_host_path': False}
assert parts['copilot-sender']['volumes'] == [
    {'type': 'bind', 'source': home+'/.config/engineering-copilot/openai_api_key', 'target': '/run/secrets/openai_api_key', 'read_only': True, 'bind': bind},
    {'type': 'bind', 'source': home+'/.local/state/engineering-copilot/openai-live', 'target': '/ledger', 'bind': bind}], parts['copilot-sender']['volumes']
assert [name for name, service in services.items() if 'openai_api_key' in json.dumps(service)] == ['copilot-sender']
on = {name: set(service['networks']) for name, service in services.items()}
assert on == {'web': {'api', 'copilot'}, 'dev': {'api', 'copilot'}, 'copilot-fake': {'copilot'}, 'copilot': {'copilot', 'sender'},
              'copilot-sender': {'sender', 'egress'}, 'copilot-egress': {'egress', 'outside'}}, on
for name in ('copilot', 'sender', 'egress'):
    network = config['networks'][name]
    assert network['internal'] is True and network['driver_opts'] == {'com.docker.network.bridge.gateway_mode_ipv4': 'isolated'}, network
assert set(config['networks']) == {'api', 'copilot', 'sender', 'egress', 'outside'}
PY
    pass 'only the sender has the credential and the ledger, only the relay has a way out, and no part publishes a port'
    is 'no service of it starts without a profile' \
        "$(docker compose --project-name "$name-web" -f compose.web.yaml -f compose.copilot.yaml config --services | sort | xargs)" web
    is 'the bound compose.yaml and the usual scripts do not know it' "$(grep -lE 'compose\.(copilot|rehearsal)|copilot-egress|openai-live' compose.yaml compose.web.yaml scripts/{app,web,worker,common}.sh || true)" ''
    shared='./package.json ./src/contract.js ./src/failure.js ./src/key.js ./src/localise.js ./src/main.js ./src/openai.js ./src/plan.js ./src/sender.js ./src/serve.js ./src/server.js ./src/transport.js ./src/until.js'
    contents() { "${offline[@]}" --network=none --entrypoint sh "engineering-copilot/$1:$name" -c 'cd /app && find . /frontend -type f | sort | xargs'; }
    is 'each image has only its own files' "$(contents copilot) $(contents copilot-sender) $(contents copilot-egress)" \
        "$shared /frontend/src/copilot/grammar.ts ./package.json ./sender/ledger.js ./sender/live.js ./sender/main.js ./sender/provision.js ./sender/ready.js ./sender/server.js ${shared#* } /frontend/src/copilot/grammar.ts ./egress/hello.js ./egress/main.js ./egress/server.js $shared /frontend/src/copilot/grammar.ts"

    # The commands of the operator, in a HOME that is made up. "live" is only ever refused here.
    for consent in '' no YES; do
        [[ "$(COPILOT_LIVE=$consent scripts/copilot.sh live 2>&1)" == 'Nothing was started. Live use is off'* ]] || die 'The live parts were started'
    done
    [[ "$(COPILOT_LIVE=yes scripts/copilot.sh live 2>&1)" == 'Nothing was started. There is no approval.'* ]] || die 'It started without an approval'
    [[ "$(scripts/copilot.sh provision </dev/null 2>&1)" == 'Nothing was done. This needs a person'* ]] || die 'It approved without a terminal'
    mkdir "$work/bin"; printf '#!/bin/sh\necho 0\n' > "$work/bin/id"; chmod +x "$work/bin/id"  # Only says that this is root.
    for command in provision live; do
        [[ "$(COPILOT_LIVE=yes PATH="$work/bin:$PATH" scripts/copilot.sh "$command" </dev/null 2>&1)" == 'Nothing was done. Root must not'* ]] || die "Root was not refused: $command"
    done
    pass 'root can neither approve nor start it'
    # Without a terminal, so that none of these could start it either.
    unready() { [[ "$(COPILOT_LIVE=yes scripts/copilot.sh live </dev/null 2>&1)" == "Nothing was started. $state has no approval"* ]] || die "It would go on with $1"; }
    mkdir -p "$(dirname "$state")"; mkdir -m 700 "$state"
    unready 'an empty ledger'
    is 'an empty ledger is no approval, and stays empty' "$(events)" ''
    rmdir "$state"
    typed 'APPROVE' provision > "$work/asked"
    phrase=$(sed -n 's/^Type "\(APPROVE [0-9a-f]\{12\}\)" to go on:$/\1/p' "$work/asked")
    [[ -n "$phrase" && "$(cat "$work/asked")" == *'That is not the phrase'* && ! -e "$state" ]] || { cat "$work/asked"; die 'A wrong phrase was not refused'; }
    is 'the person sees the three reviewed requests' "$(grep -oE '[0-9a-f]{64}' "$work/asked" | xargs)" "$(rehearsal_hashes | xargs)"
    typed "$phrase" provision > "$work/asked"
    is 'the right phrase makes the approval, and nothing else' "$(events) $(stat -c %a "$state") $(docker ps --all --quiet --filter "name=$name-web")" './0-approved 700 '
    [[ "$(typed "$phrase" provision)" == *'There is an approval already'* && "$(events)" == ./0-approved ]] || die 'A second approval was made'
    [[ "$(COPILOT_LIVE=yes scripts/copilot.sh live </dev/null 2>&1)" == 'Nothing was done. This needs a person'* ]] || die 'It started without a terminal'
    cp -a "$state" "$work/good"
    approval=$(cut -d'"' -f4 "$state/0-approved")
    event() { printf '{"approval":"%s","state":"%s","step":%s}' "$approval" "$2" "$3" > "$state/$1-$2"; }
    : > "$state/0-approved"; unready 'an approval without content'
    cp -a "$work/good/." "$state"; : > "$state/changing"; unready 'a change that never ended'; rm "$state/changing"
    event 1 reserved 1; unready 'a step without an answer'
    event 2 answered 1; event 3 acknowledged 1
    [[ "$(COPILOT_LIVE=yes scripts/copilot.sh live </dev/null 2>&1)" == 'Nothing was done. This needs a person'* ]] || die 'The second step could not follow'
    for step in 2 3; do event $((3 * step - 2)) reserved $step; event $((3 * step - 1)) answered $step; event $((3 * step)) acknowledged $step; done
    unready 'three requests that were sent'
    find "$state" -mindepth 1 -delete; cp -a "$work/good/." "$state"
    is 'nor is one that is damaged, stopped or used up, and it is as it was' "$(events) $(cat "$state/0-approved")" "./0-approved $(cat "$work/good/0-approved")"
    [[ "$(COPILOT_LIVE=yes typed "$phrase" live)" == *'That is not the phrase'* ]] || die 'The phrase of the approval started it'
    is 'without the setting, an approval, a terminal and a phrase of its own nothing was started' "$(docker ps --all --quiet --filter "name=$name-web")" ''

    stand_in none
    pass 'the networks of this test have no way out'
    compose up --detach --wait --no-build copilot >/dev/null 2>&1 || die 'The gateway did not start'
    is 'the gateway is off unless it is enabled' "$(go 1) $(ask "$text")" '503 disabled disabled 503 disabled disabled'
    for part in copilot-sender copilot-egress; do
        ! compose up --detach --wait --no-build "$part" >/dev/null 2>&1 || die "$part started without COPILOT_LIVE=yes"
        [[ "$(compose logs --no-log-prefix "$part" 2>&1)" == *'{"outcome":"disabled"}'* ]] || die "$part does not say that it is off"
    done
    is 'and so are the sender and the relay' "$(connections) $(events)" '0 ./0-approved'

    live_up
    restrictions() { docker inspect --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.Privileged}} {{len .HostConfig.PortBindings}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' "$(compose ps --quiet "$1")"; }
    limits='true [ALL] [no-new-privileges:true] false 0 134217728 64'
    is 'each container is restricted, and only the sender is the owner of the credential' "$(for part in "${parts[@]}"; do restrictions "$part"; done | xargs)" \
        "10001:10001 $limits $COPILOT_USER $limits 10001:10001 $limits"
    mounts() { docker inspect --format '{{range .Mounts}}{{.Destination}} {{.RW}}{{println}}{{end}}' "$(compose ps --quiet "$1")" | sed '/^$/d; /^\/ca.txt /d' | sort | xargs; }
    is 'only the sender has a mount: the credential, read-only, and the ledger' "$(mounts copilot)|$(mounts copilot-sender)|$(mounts copilot-egress)" '|/ledger true /run/secrets/openai_api_key false|'
    is 'it cannot write anywhere else, not even the credential' "$(docker exec "$(compose ps --quiet copilot-sender)" sh -c 'for f in /x /app/x /run/secrets/openai_api_key; do (echo x >> $f) 2>/dev/null && echo $f; done; true')" ''

    outside=(name:api.openai.com name:elsewhere.test name:outside.invalid 192.0.2.1:443 198.51.100.1:443 '2001:db8::1:443')
    address() { docker inspect --format "{{(index .NetworkSettings.Networks \"$name-web_$2\").IPAddress}}" "$1"; }
    standin=$(address "$live_project-peer" outside) relay=$(compose ps --quiet copilot-egress)
    is 'the relay finds the outside, so there is something to be kept from' "$(within copilot-egress routes.js name:api.openai.com name:elsewhere.test)" "api.openai.com is $standin, elsewhere.test is $standin"
    is 'the sender has no way to it but the relay' "$(within copilot-sender routes.js "${outside[@]}" "$standin:443" "$(address "$relay" outside):443")" none
    is 'the gateway has none at all' "$(within copilot routes.js "${outside[@]}" name:egress "$standin:443" "$(address "$relay" egress):443" "$(address "$relay" outside):443")" none
    is 'nor has a container of the proxies' "$("${offline[@]}" --network "$name-web_copilot" --dns 127.0.0.1 --user 10001:10001 --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" \
        "$node" node /tests/routes.js "${outside[@]}" name:sender name:egress "$standin:443")" none
    is 'the relay listens to the sender only' "$("${offline[@]}" --network "$name-web_outside" --user 10001:10001 --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" \
        "$node" node /tests/routes.js "$(address "$relay" outside):443")" none
    is 'and passes on nothing for another name, a proxy request or plain HTTP' "$(within copilot-sender bypass.js)" '9 of 9 ended'
    tried=$("${offline[@]}" --network "$name-web_sender" --user 10001:10001 --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" "$node" node /tests/intruder.js)
    [[ "$tried" =~ ^([0-9]+)\ of\ ([0-9]+)\ refused$ && ${BASH_REMATCH[1]} == "${BASH_REMATCH[2]}" ]] || die "The sender accepted something: $tried"
    pass "the sender refuses every other method, address, path, header and body ($tried)"
    is 'other words, the usual request, one of a rehearsal and another order are refused' "$(go 'text:Set the angle of attack to 0 degrees.' "usual:$text" other:1 2 3)" \
        '403 live not_approved 400 live invalid_request 400 live invalid_request 409 live out_of_order 409 live out_of_order'
    is 'none of that reached the provider, connected to it or used up a step' "$(requests) $(connections) $(events)" '0 0 ./0-approved'

    is 'twenty requests at once send one' "$(go 1x20) $(requests)" '1 answered 19 refused 1'
    is 'the second and the third step go once each, over TLS through the relay' "$(go 2 3) $(requests) $(connections)" '200 live refuse 200 live explain 3 3'
    peer | grep '"event":"request"' > "$work/three"
    is 'the provider got the three reviewed bodies, in order' "$(sed 's/.*"sha256":"\([0-9a-f]*\)".*/\1/' "$work/three" | xargs)" "$(rehearsal_hashes | xargs)"
    is 'at one address, with fixed headers and the credential of the file' "$(sed 's/"sha256":"[0-9a-f]*","bytes":[0-9]*,//' "$work/three" | sort -u)" \
        '{"event":"request","method":"POST","host":"api.openai.com","path":"/v1/responses","headers":"accept accept-encoding authorization connection content-length content-type host","credential":"made up"}'
    three='409 live out_of_order 409 live out_of_order 409 live out_of_order'
    is 'a fourth request is refused' "$(go 1 2 3) $(requests)" "$three 3"
    is 'the relay has a limit of its own, whatever the sender does' "$(within copilot-sender routes.js name:egress | grep -c egress) $(docker exec -i "$(compose ps --quiet copilot-sender)" node -e \
        'require("tls").connect({ host: "egress", port: 443, servername: "api.openai.com", ca: require("fs").readFileSync("/ca.txt") }, () => console.log("connected")).on("error", () => console.log("ended"))') $(connections)" '1 ended 3'
    compose logs --no-color --no-log-prefix > "$work/logs" 2>&1
    is 'both logs count three' "$(for part in copilot copilot-sender; do compose logs --no-color --no-log-prefix "$part" | grep -c '"sent":true'; done | xargs)" '3 3'
    live_up
    is 'also after a restart of every part' "$(go 1 2 3) $(requests) $(connections)" "$three 3 3"

    { cat "$work/logs"; compose logs; go 1; cat "$state"/*
      for part in "${parts[@]}"; do
          docker inspect "$(compose ps --quiet "$part")"
          docker exec "$(compose ps --quiet "$part")" sh -c 'cat /proc/[0-9]*/cmdline /proc/[0-9]*/environ 2>/dev/null; true' | tr '\0' '\n'
          docker image inspect "engineering-copilot/$part:$name"; docker image history --no-trunc "engineering-copilot/$part:$name"
      done; } > "$work/seen" 2>&1
    for i in "${searching[@]}"; do wait "$i" || die 'The credential is in an image'; done
    grep -q '"outcome":"answered"' "$work/seen" || die 'Nothing was collected to search'
    ! grep -qF "$key" "$work/seen" || die 'The credential is in a log, an answer, the ledger, a setting or an image'
    ! grep -qiE 'angle of attack|Approve the|Explain the' "$work/logs" || die 'The text of a request is in a log'
    pass 'the credential is in no log, answer, ledger, setting or image, and no text is in a log'
}

denied() {
    prepare
    pass 'the made-up credential is a file with mode 0600 of this user'
    approve
    stand_in none
    COPILOT_USER=10001:10001 live_up
    is 'another user cannot read the file with mode 0600' "$(go 1)" '503 live not_configured'
    chmod 644 "$secret"
    live_up
    is 'a credential that others can read is not used' "$(go 1)" '503 live not_configured'
    chmod 600 "$secret"
    is 'neither used up a step or connected' "$(events) $(connections)" './0-approved 0'

    rm -rf -- "$state"; mkdir -m 700 "$state"
    live_up
    is 'without an approval nothing is sent, and starting makes none' "$(go 1 2 3) $(events) $(connections)" "$stopped_all  0"

    approve
    trust /dev/null
    live_up
    is 'a certificate that no public authority vouches for ends it' "$(go 1 2) $(requests)" '502 live unavailable 409 live stopped 0'
    [[ "$(peer)" == *'"event":"not trusted"'* ]] || die 'It was not refused because of the certificate'

    certificate "$work/other" elsewhere.test
    cp "$secret" "$work/other/credential"
    trust "$work/other/provider.txt"
    approve
    stand_in none "$work/other"
    live_up
    is 'so does a trusted one of another name' "$(go 1 2) $(requests)" '502 live unavailable 409 live stopped 0'
    trust "$work/tls/provider.txt"

    for fault in redirect broken; do
        approve
        stand_in "$fault"
        live_up
        is "$fault: it fails, and nothing follows" "$(go 1 1 2 3)" "502 live unavailable $stopped_all"
        live_up
        is "$fault: nor after a restart, and it was sent once" "$(go 1 2 3) $(requests) $(connections) $(events)" "$stopped_all 1 1 ./0-approved ./1-reserved"
    done

    approve
    stand_in none
    live_up
    compose stop copilot-egress >/dev/null 2>&1
    is 'without the relay there is no way, and no second attempt' "$(go 1 2) $(connections)" '502 live unavailable 409 live stopped 0'

    ! COPILOT_LIVE=yes COPILOT_USER=0:0 compose up --detach --wait --no-build copilot-sender >/dev/null 2>&1 || die 'It runs as root'
    is 'the sender does not run as root, and does not even try the credential' "$(compose logs --no-color --no-log-prefix copilot-sender 2>/dev/null)" '{"outcome":"refused to run as root"}'
    compose rm --stop --force "${parts[@]}" >/dev/null 2>&1
    rm -r -- "$state"
    ! COPILOT_LIVE=yes compose up --detach --wait --no-build copilot-sender >/dev/null 2>&1 || die 'It started without a ledger'
    [[ ! -e "$state" ]] || die 'Docker made the missing ledger'
    approve
    rm "$secret"
    ! COPILOT_LIVE=yes compose up --detach --wait --no-build copilot-sender >/dev/null 2>&1 || die 'It started without a credential'
    [[ ! -e "$secret" ]] || die 'Docker made the missing credential'
    pass 'without a ledger or a credential it does not start, and Docker makes neither'
}

fake() {
    # This part never has a credential, not even a made-up one.
    compose() { docker compose "${own[@]}" "$@"; }
    compose build --quiet copilot-fake & building=$!
    compose build --quiet web
    wait "$building" || die 'The image with the made-up answers was not built'
    docker network create --opt com.docker.network.bridge.enable_ip_masquerade=false "$EC_API_NETWORK" >/dev/null
    for consent in no yes; do
        [[ "$(COPILOT_LIVE=$consent scripts/copilot.sh live </dev/null 2>&1)" == 'Nothing was started.'* ]] || die 'The live gateway was started'
    done
    is 'the live gateway is not started, with or without COPILOT_LIVE=yes' "$(docker ps --all --quiet --filter "name=$name")" ''
    scripts/copilot.sh fake > "$work/fake" 2>&1 || { cat "$work/fake"; die 'The made-up answers were not served'; }
    page=$(sed -n 's/^Workbench: //p' "$work/fake")
    [[ "$page" == http://127.0.0.1:* ]] || die "The workbench is at $page"
    is 'the workbench is still served next to them' "$(curl --silent --max-time 20 --output /dev/null --write-out '%{http_code}' "$page/")" 200
    is 'they are labelled fake, and every fault has its code' "$(ask "$text" 'fake refusal' 'fake malformed' 'fake unavailable' | xargs -d '\n')" \
        "200 fake $valid 502 fake refused 502 fake invalid_reply 502 fake unavailable"
    [[ "$(compose exec -T web wget -S -q -O /dev/null http://copilot:8090/ 2>&1)" == *'HTTP/1.1 421 '* ]] || die 'The proxy does not reach the gateway'
    pass 'the proxy reaches the gateway'
    is 'the network of the API does not' "$("${offline[@]}" --network "$EC_API_NETWORK" --user 10001:10001 "$node" \
        node -e 'require("dns").lookup("copilot", (error) => console.log(error ? "unknown" : "found"))')" unknown
    id=$(compose ps --quiet copilot-fake)
    is 'they have no mount, no setting of a credential and one network without a way out' \
        "$(docker inspect --format '{{len .Mounts}} {{len .NetworkSettings.Networks}} {{len .HostConfig.PortBindings}}' "$id") $(docker inspect --format '{{.Config.Env}}' "$id" | grep -ciE 'key|secret|live' || true)" '0 1 0 0'
    is 'the networks of the live parts were not made for them' "$(docker network ls --format '{{.Name}}' | grep -cE "^$name-web_(sender|egress|outside)$" || true)" 0
    scripts/copilot.sh stop >/dev/null 2>&1
    is 'stopping removes the gateway and leaves the workbench' "$(compose ps --services | xargs)" web
}

# --- The rehearsal of docs/adr/0006-rehearsal-sender.md ---

more=()  # Another Compose file, for what one check changes.
rehearsal() { docker compose --project-name "$name-rehearsal" -f compose.web.yaml -f compose.rehearsal.yaml "${more[@]}" "$@"; }
said="$work/provider" stages=0
# stage FAULT [unprovisioned]: a new ledger, credential and certificate, and new containers.
stage() {
    keep
    stages=$((stages + 1))
    export REHEARSAL_DIR="$work/stage-$stages" REHEARSAL_FAULT=$1
    rehearsal_files "$REHEARSAL_DIR"
    [[ "${2:-}" == unprovisioned ]] || approval=$(rehearsal_provision "$REHEARSAL_DIR")
    rehearsal_renew "${rehearsal_parts[@]}"
    before=$(outbound)
}
keep() { provider_log >> "$said"; }  # Before its container is replaced.
outbound() { { cat "$said" 2>/dev/null; provider_log; } | grep -c '"event":"request"' || true; }
sent() { echo $(( $(outbound) - before )); }  # Since this stage began.
inside() { # inside SERVICE SCRIPT [arguments]: run a script of the tests in a container of the rehearsal
    docker exec -i "$(rehearsal ps --quiet "$1")" node - "${@:3}" < "gateway/tests/$2"
}
near() { # near NETWORK SCRIPT [arguments]: run it in a container of its own on one of the networks
    "${offline[@]}" --network "$name-rehearsal_$1" --dns 127.0.0.1 --user 10001:10001 \
        --mount "type=bind,src=$root/gateway/tests,dst=/tests,readonly" "$node" node "/tests/$2" "${@:3}"
}
steps() { near copilot step.js "$@" | xargs -d '\n'; }
files() { (cd "$REHEARSAL_DIR/ledger" && find . -mindepth 1 | sort | xargs); }
address_of() { docker inspect --format "{{(index .NetworkSettings.Networks \"$name-rehearsal_$2\").IPAddress}}" "$(rehearsal ps --quiet "$1")"; }
refused_all='409 rehearsal stopped 409 rehearsal stopped 409 rehearsal stopped'

rehearsal_images() {
    # The variables only have to be there. Nothing of an installation is named by them.
    export REHEARSAL_DIR="$work/none"
    rehearsal build --quiet "${rehearsal_parts[@]}"
}

approved() {
    rehearsal_images
    evidence_before=$(git status --porcelain -- evidence results; git ls-files -s evidence results | sha256sum)
    stage none unprovisioned
    rehearsal config --format json > "$work/config.json"
    python3 -I - "$work/config.json" "$REHEARSAL_DIR" <<'PY' || die 'compose.rehearsal.yaml is not what ADR 0006 says'
import json, sys
config, here = json.load(open(sys.argv[1])), sys.argv[2]
services = config['services']
parts = {name: services[name] for name in ('copilot', 'copilot-sender', 'copilot-provider')}
for service in parts.values():
    assert not {'ports', 'env_file', 'secrets', 'privileged', 'network_mode', 'extra_hosts', 'devices'} & service.keys(), service.keys()
    assert service['read_only'] and service['cap_drop'] == ['ALL'] and service['security_opt'] == ['no-new-privileges:true']
    assert service['restart'] == 'no' and service['dns'] == ['127.0.0.1']
on = {name: set(service['networks']) for name, service in services.items()}
assert on == {'web': {'api', 'copilot'}, 'copilot': {'copilot', 'sender'}, 'copilot-sender': {'sender', 'provider'}, 'copilot-provider': {'provider'}}, on
for name in ('copilot', 'sender', 'provider'):
    network = config['networks'][name]
    assert network['internal'] is True and network['driver_opts'] == {'com.docker.network.bridge.gateway_mode_ipv4': 'isolated'}, network
assert 'volumes' not in parts['copilot'] and parts['copilot']['environment'] == {'COPILOT_REHEARSAL': 'yes'}
mounts = {name: {(v['source'].removeprefix(here), v.get('read_only', False)) for v in service.get('volumes', [])} for name, service in parts.items()}
assert mounts['copilot-sender'] == {('/credential', True), ('/provider.txt', True), ('/ledger', False)}, mounts
assert mounts['copilot-provider'] == {('/credential', True), ('/provider.txt', True), ('/key.txt', True)}, mounts
PY
    pass 'the gateway has no mount and no credential, only the sender has the ledger, and no part publishes a port'

    # What is on the outside is only named or numbered in ways that lead nowhere real.
    outside=(name:elsewhere.test name:outside.invalid 192.0.2.1:443 198.51.100.1:443 '2001:db8::1:443')
    provider=$(address_of copilot-provider provider)
    for network in copilot sender provider; do
        [[ "$(docker network inspect --format '{{.Internal}}' "$name-rehearsal_$network")" == true ]] || die "The network $network has a way out"
        bridge="br-$(docker network inspect --format '{{.Id}}' "$name-rehearsal_$network" | cut -c1-12)"
        [[ -z "$(ip -o address show dev "$bridge" scope global)" ]] || die "This computer has an address on the network $network"
    done
    pass 'each network is internal, and this computer has no address on it'
    is 'the gateway has no way to the provider or anywhere else' \
        "$(inside copilot routes.js "${outside[@]}" name:api.openai.com name:copilot-provider "$provider:443")" none
    is 'it reaches the sender' "$(inside copilot routes.js sender:8091)" 'connected to sender:8091'
    is 'the sender has only the stand-in' "$(inside copilot-sender routes.js "${outside[@]}" name:api.openai.com)" "api.openai.com is $provider"
    is 'the stand-in cannot turn round' \
        "$(inside copilot-provider routes.js "${outside[@]}" name:sender name:copilot "$(address_of copilot-sender provider):8091" "$(address_of copilot-sender sender):8091")" none
    is 'nor can a container next to the gateway' "$(near copilot routes.js "${outside[@]}" name:api.openai.com name:sender "$provider:443")" none

    is 'without an approval nothing is sent' "$(steps 1 2 3)" "$refused_all"
    is 'and starting made none' "$(files)" ''
    approval=$(rehearsal_provision "$REHEARSAL_DIR")
    is 'it is made by one command' "$(files) $(cat "$REHEARSAL_DIR/ledger/0-approved")" "./0-approved {\"approval\":\"$approval\",\"state\":\"approved\",\"plan\":\"705a788c36bc3130ef087415a58ec12f7290a5c3c2084e3530cebe0e804a03b8\"}"
    ! rehearsal_provision "$REHEARSAL_DIR" >/dev/null 2>&1 || die 'A second approval was made'
    pass 'which refuses to be repeated'

    is 'other words, the usual request and another order are refused' \
        "$(steps 'text:Set the angle of attack to 0 degrees.' 'text:set the angle of attack to 5 degrees.' 'usual:Set the angle of attack to 5 degrees.' 2 3)" \
        '403 rehearsal not_approved 403 rehearsal not_approved 400 rehearsal invalid_request 409 rehearsal out_of_order 409 rehearsal out_of_order'
    tried=$(near sender intruder.js)
    [[ "$tried" =~ ^([0-9]+)\ of\ ([0-9]+)\ refused$ && ${BASH_REMATCH[1]} == "${BASH_REMATCH[2]}" ]] || die "The sender accepted something: $tried"
    pass "the sender refuses every other method, address, path, header and body ($tried)"
    is 'none of that reached the provider, connected to it or used up a step' "$(sent) $(connected) $(files)" '0 0 ./0-approved'

    is 'twenty requests at once send one' "$(steps 1x20) $(sent)" '1 answered 19 refused 1'
    is 'the second and the third step go once each' "$(steps 2 3) $(sent)" '200 rehearsal refuse 200 rehearsal explain 3'
    provider_log | grep '"event":"request"' > "$work/three"
    is 'the provider got the three reviewed bodies, in order' "$(sed 's/.*"sha256":"\([0-9a-f]*\)".*/\1/' "$work/three" | xargs)" "$(rehearsal_hashes | xargs)"
    is 'at one address, with fixed headers and the made-up credential' "$(sed 's/"sha256":"[0-9a-f]*","bytes":[0-9]*,//' "$work/three" | sort -u)" \
        '{"event":"request","method":"POST","host":"api.openai.com","path":"/v1/responses","headers":"accept accept-encoding authorization connection content-length content-type host","credential":"made up"}'
    is 'a fourth request is refused' "$(steps 1 2 3 3x20) $(sent)" \
        '409 rehearsal out_of_order 409 rehearsal out_of_order 409 rehearsal out_of_order 0 answered 20 refused 3'
    rehearsal logs > "$work/logs"
    rehearsal_renew copilot copilot-sender
    is 'also after a restart' "$(steps 1 2 3) $(sent) $(connected)" '409 rehearsal out_of_order 409 rehearsal out_of_order 409 rehearsal out_of_order 3 3'
    is 'the ledger has the approval ID, plan digest and states only' "$(cat "$REHEARSAL_DIR"/ledger/* | sed "s/$approval/ID/g" | tr -d '\n')" \
        "{\"approval\":\"ID\",\"state\":\"approved\",\"plan\":\"705a788c36bc3130ef087415a58ec12f7290a5c3c2084e3530cebe0e804a03b8\"}$(for n in 1 2 3; do printf '{"approval":"ID","state":"%s","step":%s}' reserved $n answered $n acknowledged $n; done)"

    { cat "$work/logs"; rehearsal logs; steps 1; cat "$REHEARSAL_DIR"/ledger/*
      for part in "${rehearsal_parts[@]}"; do
          docker inspect "$(rehearsal ps --quiet "$part")"
          docker exec "$(rehearsal ps --quiet "$part")" sh -c 'cat /proc/[0-9]*/cmdline /proc/[0-9]*/environ 2>/dev/null; true' | tr '\0' '\n'
          docker image inspect "engineering-copilot/$part:$name"; docker image history --no-trunc "engineering-copilot/$part:$name"
      done; } > "$work/seen" 2>&1
    grep -q '"outcome":"answered"' "$work/seen" || die 'Nothing was collected to search'
    ! grep -qF "$(cat "$REHEARSAL_DIR/credential")" "$work/seen" || die 'The made-up credential is in a log, an answer, the ledger, a setting or an image'
    ! grep -qiE 'angle of attack|Approve the|Explain the' "$work/logs" || die 'The text of a request is in a log'
    pass 'the made-up credential is in no log, answer, ledger, setting or image, and no text is in a log'
    is 'the evidence of this repository is as it was' "$(git status --porcelain -- evidence results; git ls-files -s evidence results | sha256sum)" "$evidence_before"
}

stops() {
    rehearsal_images
    for row in 'redirect unavailable' 'broken unavailable' 'reset unavailable' 'wrong invalid_reply' 'silent timeout'; do
        read -r fault code <<< "$row"
        stage "$fault"
        [[ $code == timeout ]] && status=504 || status=502
        is "$fault: it fails, and nothing follows" "$(steps 1 1 2 3)" "$status rehearsal $code $refused_all"
        # A provider that would answer now, and parts that remember only what is in the ledger.
        keep; REHEARSAL_FAULT=none rehearsal_renew "${rehearsal_parts[@]}"
        is "$fault: nor after a restart, and it was sent once" "$(steps 1 2 3) $(sent) $(files)" "$refused_all 1 ./0-approved ./1-reserved"
    done

    stage none
    is 'a failure of a later step stops the ones after it too' "$(steps 1)" '200 rehearsal suggest'
    keep; REHEARSAL_FAULT=broken rehearsal_renew copilot-provider
    is 'whatever was answered before' "$(steps 2 2 3 1) $(sent)" "502 rehearsal unavailable $refused_all 2"

}

ledger() {
    rehearsal_images
    stage silent
    steps 1 > "$work/first" & waiting=$!
    for _ in {1..100}; do [[ "$(sent)" != 0 ]] && break; sleep .1; done
    docker kill "$(rehearsal ps --quiet copilot-sender)" >/dev/null
    wait "$waiting"
    keep; REHEARSAL_FAULT=none rehearsal_renew "${rehearsal_parts[@]}"
    is 'a sender that is killed while it waits has not finished' "$(cat "$work/first") $(files)" '502 rehearsal unavailable ./0-approved ./1-reserved'
    is 'and sends nothing after it starts again' "$(steps 1 2 3) $(sent)" "$refused_all 1"

    stage none
    local ledger="$REHEARSAL_DIR/ledger"
    is 'before the ledger is damaged a step goes' "$(steps 1) $(sent)" '200 rehearsal suggest 1'
    cp -a "$ledger" "$work/good"
    for damage in 'rm 0-approved' 'truncate -s 0 0-approved' 'truncate -s 20 3-acknowledged' 'rm 1-reserved' 'touch notes' 'cp 3-acknowledged 6-acknowledged' 'rm 3-acknowledged' 'rm -r .'; do
        # shellcheck disable=SC2086
        (cd "$ledger" && if [[ $damage == 'rm -r .' ]]; then find . -mindepth 1 -delete; else $damage; fi)
        is "a damaged ledger, $damage: nothing is sent" "$(steps 2) $(sent)" '409 rehearsal stopped 1'
        find "$ledger" -mindepth 1 -delete; cp -a "$work/good/." "$ledger"
    done
    is 'and as it was, the next step goes' "$(steps 2) $(sent)" '200 rehearsal refuse 2'

    stage none
    rehearsal_files "$work/other"
    cp "$work/other/provider.txt" "$REHEARSAL_DIR/provider.txt"  # The stand-in has read its own, the sender reads this one.
    rehearsal_renew copilot-sender
    is 'a certificate that is not the expected one gets nothing' "$(steps 1 2) $(sent)" '502 rehearsal unavailable 409 rehearsal stopped 0'
    [[ "$(provider_log)" == *'"event":"not trusted"'* ]] || die 'It was not refused because of the certificate'
    pass 'because the sender ended the connection'

    stage none
    chmod 600 "$REHEARSAL_DIR/credential"
    echo 'a-credential-that-is-not-made-up-for-this' > "$REHEARSAL_DIR/credential"
    rehearsal_renew copilot-sender
    is 'any credential but a made-up one is not used' "$(steps 1) $(sent) $(files)" '503 rehearsal not_configured 0 ./0-approved'
}

# log_of SERVICE: what it wrote about requests since it was started. "sent" is false only if the provider was certainly not asked.
log_of() { rehearsal logs --no-color --no-log-prefix "$1" 2>/dev/null | grep -v '"outcome":"ready"' | sed 's/,"ms":[0-9]*//'; }
both_logs() {
    local part
    for part in copilot copilot-sender; do echo "       $part: $(log_of "$part" | xargs -d '\n')"; done
}
receipts() {
    rehearsal_images

    stage none
    is 'the sender gives the right answer, and the gateway is gone' "$(near sender take.js) $(sent)" '200 suggest, and then gone 1'
    both_logs
    rehearsal_renew copilot copilot-sender
    is 'with a new gateway and a new sender nothing is sent again, and nothing follows' "$(steps 1 2 3) $(sent)" "$refused_all 1"
    both_logs

    stage none
    is 'the gateway gives the right answer, and the page never gets it' "$(steps lost:1) $(sent)" '200 rehearsal suggest, and then lost 1'
    is 'then nothing is sent again, and nothing follows' "$(steps 1 2 3) $(sent)" "$refused_all 1"
    both_logs
    rehearsal_renew copilot copilot-sender
    is 'nor with a new gateway and a new sender' "$(steps 1 2 3) $(sent)" "$refused_all 1"
    is 'and a receipt that was made up changes nothing' "$(steps stale:1 2) $(sent) $(connected) $(files)" \
        '409 rehearsal stale_receipt 409 rehearsal stopped 1 1 ./0-approved ./1-reserved ./2-answered'

    stage none
    is 'an answer that is acknowledged lets the next step go, and that asks nobody' "$(steps 1 stale:2 2) $(sent) $(connected) $(files)" \
        '200 rehearsal suggest 409 rehearsal stale_receipt 200 rehearsal refuse 2 2 ./0-approved ./1-reserved ./2-answered ./3-acknowledged ./4-reserved ./5-answered ./6-acknowledged'
    both_logs

    stage late
    steps 1 > "$work/first" & waiting=$!
    for _ in {1..100}; do [[ "$(sent)" != 0 ]] && break; sleep .1; done
    chmod 500 "$REHEARSAL_DIR/ledger"  # The provider has the request, and nothing can be recorded any more.
    wait "$waiting"
    is 'a disk that fails while the provider answers stops the rehearsal' "$(cat "$work/first") $(sent)" '409 rehearsal stopped 1'
    both_logs
    is 'the sender logs that it was sent' "$(log_of copilot-sender)" '{"outcome":"stopped","status":409,"sent":true,"step":1,"reply":{"model":"gpt-5.4-mini","outputCount":1,"outputTypes":["message"]}}'
    is 'and the gateway does not deny it' "$(log_of copilot)" '{"outcome":"stopped","status":409,"sent":true}'
    chmod 700 "$REHEARSAL_DIR/ledger"
    keep; REHEARSAL_FAULT=none rehearsal_renew "${rehearsal_parts[@]}"
    is 'a disk that works again changes nothing, nor does a restart' "$(steps 1 2 3) $(sent)" "$refused_all 1"
    both_logs
    is 'these were certainly not sent, in both logs' "$( (log_of copilot; log_of copilot-sender) | sort | uniq -c | xargs)" '6 {outcome:stopped,status:409,sent:false}'

    cat > "$work/short.yaml" <<YAML
services:
  copilot-sender:
    environment: {NODE_OPTIONS: --require=/short.cjs}
    volumes: ["$root/gateway/tests/short.cjs:/short.cjs:ro"]
YAML
    more=(-f "$work/short.yaml")
    stage none
    is 'a reservation of which only a part was written sends nothing, and does not even connect' \
        "$(steps 1) $(sent) $(connected) $(files)" '409 rehearsal stopped 0 0 ./0-approved ./1-reserved ./changing'
    both_logs
    is 'which both logs say' "$( (log_of copilot; log_of copilot-sender) | sort | uniq -c | xargs)" '2 {outcome:stopped,status:409,sent:false}'
    more=()
    rehearsal_renew copilot copilot-sender
    is 'nor does anything after a restart' "$(steps 1 2 3) $(sent) $(connected)" "$refused_all 0 0"

    # Two senders with one ledger. The first has written that step 1 is acknowledged, and waits for its disk.
    sed 's/short\.cjs/slow.cjs/g' "$work/short.yaml" > "$work/slow.yaml"
    more=(-f "$work/slow.yaml")
    stage none
    "${offline[@]}" --detach --name "$name-second" --network "$name-rehearsal_provider" --network-alias sender --user "$COPILOT_USER" \
        --mount "type=bind,src=$REHEARSAL_DIR/credential,dst=/run/rehearsal/credential,readonly" \
        --mount "type=bind,src=$REHEARSAL_DIR/provider.txt,dst=/run/rehearsal/provider.txt,readonly" \
        --mount "type=bind,src=$REHEARSAL_DIR/ledger,dst=/ledger" "engineering-copilot/copilot-sender:$name" >/dev/null
    second() { # Step 2 from the second one. Prints "waiting" only if the first one still did.
        docker exec "$name-second" node -e 'fetch("http://sender:8091/send", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ step: 2, sha256: process.argv[1] }) }).then(async (response) => { console.log(response.status, (await response.json()).error?.code ?? "answered"); })' "$(rehearsal_hashes | sed -n 2p)"
        ! kill -0 "$waiting" 2>/dev/null || echo waiting
    }
    for _ in {1..100}; do [[ "$(docker logs "$name-second")" != *'"ready"'* ]] || break; sleep .1; done
    steps 1 > "$work/first" & waiting=$!
    for _ in {1..100}; do [[ ! -s "$REHEARSAL_DIR/ledger/3-acknowledged" ]] || break; sleep .05; done
    is 'a second sender sends nothing while the acknowledgement of the first is not synced' "$(second | xargs) $(sent) $(connected)" '409 stopped waiting 1 1'
    wait "$waiting"
    is 'nor after that has failed' "$(cat "$work/first"), $(second) $(sent) $(connected) $(files)" \
        '200 rehearsal suggest, and then 409 rehearsal stopped, 409 stopped 1 1 ./0-approved ./1-reserved ./2-answered ./3-acknowledged ./changing'
    docker rm --force "$name-second" >/dev/null
    more=()
    rehearsal_renew copilot copilot-sender
    is 'nor after a restart' "$(steps 1 2 3) $(sent) $(connected)" "$refused_all 1 1"
}

if [[ "$1" == rehearsal ]]; then approved; else "$1"; fi
echo "PASS: $checks container checks, $1."
