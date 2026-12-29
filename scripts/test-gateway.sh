#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Test the gateway of the assistant offline, with a made-up credential. Its containers run on
# networks without a way out, where a stand-in has the name of the provider. Never opens the
# credential of an installation, and never touches the development services.
# Usage: scripts/test-gateway.sh [unit|live|denied|fake|rehearsal|stops|ledger|receipts]   Without an argument all, at the same time.
#   unit: the tests in one container   live: the live image with the stand-in
#   denied: what must keep it from asking   fake: the made-up answers next to the workbench
#   rehearsal: the three approved requests of ADR 0006, once each, and every other one refused
#   stops: an answer that is not the expected one ends the rehearsal for good
#   ledger: so does a lost sender, a damaged ledger, and another certificate or credential
#   receipts: and a right answer that is lost on its way to the page, or that the disk cannot record
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/rehearsal.sh"
[[ "$*" =~ ^(unit|live|denied|fake|rehearsal|stops|ledger|receipts)?$ ]] || die 'Usage: scripts/test-gateway.sh [unit|live|denied|fake|rehearsal|stops|ledger|receipts]'
cd "$root"
if [[ $# == 0 ]]; then
    # Each part has names and files of its own, so none can disturb another.
    logs=$(mktemp -d) parts=(unit live denied fake rehearsal stops ledger receipts) running=() failed=()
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
node=$(sed -n 's/^FROM \(node:[^ ]*\) AS runtime$/\1/p' gateway/Dockerfile)
python=$(sed -n 's/^FROM \(python:[^ ]*\) AS base$/\1/p' backend/Dockerfile)
[[ -n "$node" && -n "$python" ]] || die 'The base images were not found'
offline=(docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges --rm)

if [[ "$1" == unit ]]; then
    "${offline[@]}" --network=none --user 10001:10001 --tmpfs /tmp --workdir /app --env FRONTEND=/frontend \
        --mount "type=bind,src=$root/gateway,dst=/app,readonly" \
        --mount "type=bind,src=$root/frontend,dst=/frontend,readonly" \
        "$node" node --test --test-reporter=spec 'tests/*.test.js'
    exit
fi

work=$(mktemp -d)
name=$(unique ec-gateway-check)
# compose.copilot.yaml finds the credential from HOME. This one has a made-up file only.
export DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker} HOME="$work/home"
export COMPOSE_PROJECT_NAME=$name COPILOT_IMAGE_TAG=$name WEB_IMAGE_TAG=$name WEB_PORT=0 WEB_DEV_PORT=0
COPILOT_USER="$(id -u):$(id -g)"
export COPILOT_USER EC_API_NETWORK="${name}_localhost"
unset COPILOT_LIVE
# Compose would read the settings of an installation from .env. This test has none.
export COMPOSE_ENV_FILES="$work/none.env"; touch "$COMPOSE_ENV_FILES"
own=(--project-name "$name-web" -f compose.web.yaml -f compose.copilot.yaml --profile live --profile fake)
compose() { docker compose "${own[@]}" -f "$work/isolated.yaml" "$@"; }
cleanup() {
    local status=$?
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    [[ $status == 0 ]] || { compose logs --tail 20; rehearsal logs --tail 20; docker logs "$name-peer"; } 2>/dev/null || true
    docker rm --force "$name-peer" >/dev/null 2>&1 || true
    compose down >/dev/null 2>&1 || true
    rehearsal down >/dev/null 2>&1 || true
    docker network rm "$EC_API_NETWORK" >/dev/null 2>&1 || true
    for image in copilot copilot-fake copilot-sender copilot-provider web; do docker image rm "engineering-copilot/$image:$name" >/dev/null 2>&1 || true; done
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

# A made-up credential, a certificate for the stand-in, and networks without a way out.
prepare() {
    key="canary-credential-$(od -An -N8 -tx8 /dev/urandom | tr -d ' \n')"
    secret="$HOME/.config/engineering-copilot/openai_api_key"
    mkdir -p "$(dirname "$secret")" "$work/tls"
    (umask 077; echo "$key" > "$secret")
    is 'the made-up credential is a file with mode 0600 of this user' "$(stat -c '%a %u' "$secret")" "600 $(id -u)"
    "${offline[@]}" --network=none --user "$(id -u):$(id -g)" --mount "type=bind,src=$work/tls,dst=/tls" "$python" \
        openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=Disposable test' -addext subjectAltName=DNS:api.openai.com \
        -keyout /tls/key.txt -out /tls/cert.txt 2>/dev/null
    # Only disposable files, which the stand-in reads as another user.
    cp "$secret" "$work/tls/credential"
    chmod -R a+rX "$work/tls"
    trust() { # trust CA_FILE: write the additions to compose.copilot.yaml for this test
        cat > "$work/isolated.yaml" <<YAML
services:
  copilot:
    environment: {NODE_EXTRA_CA_CERTS: /ca.txt}
    volumes: ["$1:/ca.txt:ro"]
    networks: [copilot-egress]
networks:
  copilot-egress: {internal: true}
YAML
    }
    trust "$work/tls/cert.txt"

    compose build --quiet copilot copilot-fake
    compose create --no-build copilot >/dev/null 2>&1
    for network in copilot copilot-egress; do
        [[ "$(docker network inspect --format '{{.Internal}}' "$name-web_$network")" == true ]] || die "The network $network has a way out. Nothing was sent."
    done
    pass 'the networks of this test have no way out'
    docker run --detach --name "$name-peer" --network "$name-web_copilot-egress" --network-alias api.openai.com --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user 10001:10001 --init --mount "type=bind,src=$work/tls,dst=/tls,readonly" \
        --mount "type=bind,src=$root/gateway/tests,dst=/app/tests,readonly" --mount "type=bind,src=$root/gateway/src,dst=/app/src,readonly" \
        --mount "type=bind,src=$root/gateway/package.json,dst=/app/package.json,readonly" "$node" node /app/tests/peer.js >/dev/null
    for _ in {1..100}; do [[ "$(peer)" != *ready* ]] || break; sleep .1; done
    [[ "$(peer)" == *ready* ]] || die 'The stand-in did not start'
}

peer() { docker logs "$name-peer" 2>&1; }
requests() { peer | grep -c '^request' || true; }
gateway() { compose up --detach --wait --no-build --force-recreate copilot >/dev/null 2>&1 || die 'The gateway did not start'; }

live() {
    prepare
    searching=()
    for image in copilot copilot-fake; do # Every file in it, which "save" would compress. As bytes, which is much faster.
        files=$(docker create "engineering-copilot/$image:$name")
        (trap - EXIT; found=$(docker export "$files" | LC_ALL=C grep -caF "$key" || true)
         docker rm "$files" >/dev/null; [[ "$found" == 0 ]]) & searching+=($!)
    done
    docker compose "${own[@]}" --profile dev config --format json > "$work/config.json"
    python3 - "$work/config.json" "$secret" "$root/gateway" <<'PY' || die 'compose.copilot.yaml is not what ADR 0005 says'
import json, sys
config, secret, context = json.load(open(sys.argv[1])), *sys.argv[2:]
services = config['services']
live, fake = services['copilot'], services['copilot-fake']
for service in live, fake:
    assert not {'ports', 'depends_on', 'env_file', 'secrets', 'privileged', 'network_mode', 'extra_hosts', 'devices'} & service.keys(), service.keys()
    assert service['build']['context'] == context and service['read_only'] and service['cap_drop'] == ['ALL']
    assert service['security_opt'] == ['no-new-privileges:true'] and service['restart'] == 'no'
assert live['volumes'] == [{'type': 'bind', 'source': secret, 'target': '/run/secrets/openai_api_key', 'read_only': True,
                            'bind': {'create_host_path': False}}], live['volumes']
assert live['environment'] == {'COPILOT_LIVE': 'no'} and live['profiles'] == ['live'] and fake['profiles'] == ['fake']
assert not {'volumes', 'environment'} & fake.keys()
on = {name: set(service['networks']) for name, service in services.items()}
assert on == {'web': {'api', 'copilot'}, 'dev': {'api', 'copilot'}, 'copilot': {'copilot'}, 'copilot-fake': {'copilot'}}, on
assert set(config['networks']) == {'api', 'copilot'} and config['networks']['copilot']['internal'] is True
assert [name for name, service in services.items() if secret in json.dumps(service)] == ['copilot']
PY
    pass 'only the live gateway has the credential, and neither gateway has a way out or publishes a port'
    is 'no service of it starts without a profile' \
        "$(docker compose --project-name "$name-web" -f compose.web.yaml -f compose.copilot.yaml config --services | sort | xargs)" web
    is 'the bound compose.yaml and the usual scripts do not know it' "$(grep -lE 'compose\.(copilot|rehearsal)|copilot-egress' compose.yaml compose.web.yaml scripts/{app,web,worker,common}.sh || true)" ''

    is 'the live image has only its own files' \
        "$("${offline[@]}" --network=none --entrypoint sh "engineering-copilot/copilot:$name" -c 'cd /app && find . -type f | sort | xargs')" \
        './package.json ./src/contract.js ./src/failure.js ./src/key.js ./src/main.js ./src/openai.js ./src/plan.js ./src/sender.js ./src/serve.js ./src/server.js ./src/transport.js ./src/until.js'

    gateway
    is 'it is disabled unless it is enabled' "$(ask "$text")" '503 disabled disabled'
    is 'and has not even connected' "$(peer | grep -c '^connection' || true)" 0

    COPILOT_LIVE=yes gateway
    id=$(compose ps --quiet copilot)
    is 'the container is restricted' "$(docker inspect --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.Privileged}} {{len .HostConfig.PortBindings}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' "$id")" \
        "$COPILOT_USER true [ALL] [no-new-privileges:true] false 0 134217728 64"
    is 'its only mount of the host is the credential, read-only' \
        "$(docker inspect --format '{{range .Mounts}}{{.Destination}} {{.RW}}{{println}}{{end}}' "$id" | grep -v '^/ca.txt ' | xargs)" '/run/secrets/openai_api_key false'
    is 'it cannot write, not even the credential' "$(docker exec "$id" sh -c 'for f in /x /app/x /run/secrets/openai_api_key; do (echo x >> $f) 2>/dev/null && echo $f; done; true')" ''
    is 'the owner of the file with mode 0600 is answered' "$(ask "$text")" "200 live $valid"
    is 'over TLS, once, with that credential' "$(peer | grep '^request')" 'request POST api.openai.com/v1/responses store=false credential=ok'

    before=$(requests)
    is 'a redirect, an error, a lost connection and a slow answer are failures' "$(ask redirect broken reset slow | xargs)" \
        '502 live unavailable 502 live unavailable 502 live unavailable 504 live timeout'
    is 'and none was followed or asked again' "$(( $(requests) - before )) $(peer | grep -c elsewhere || true)" '4 0'
    is 'it still answers after them' "$(ask "$text")" "200 live $valid"

    { compose logs copilot; docker inspect "$id"; docker exec "$id" sh -c 'cat /proc/[0-9]*/cmdline /proc/[0-9]*/environ 2>/dev/null; true' | tr '\0' '\n'
      for image in copilot copilot-fake; do docker image inspect "engineering-copilot/$image:$name"; docker image history --no-trunc "engineering-copilot/$image:$name"; done
      ask "$text" broken redirect; } > "$work/seen" 2>&1
    for i in "${searching[@]}"; do wait "$i" || die 'The credential is in an image'; done
    grep -q '"upstream":500' "$work/seen" || die 'Nothing was collected to search'
    ! grep -qF "$key" "$work/seen" || die 'The credential is in a log, an answer, an argument, a setting or an image'
    ! grep -qF 'angle of attack' "$work/seen" || die 'The text of a request is in a log'
    pass 'the credential is in no log, answer, argument, setting or image, and no text is in a log'

    is 'another container of the proxies cannot leave' "$("${offline[@]}" --network "$name-web_copilot" --user 10001:10001 "$node" \
        node -e 'require("net").connect({host: "api.openai.com", port: 443, timeout: 3000}).on("connect", () => console.log("connected")).on("error", () => console.log("no")).on("timeout", function () { this.destroy(); console.log("no"); })')" no
}

denied() {
    prepare
    before=$(requests)
    COPILOT_USER=10001:10001 COPILOT_LIVE=yes gateway
    is 'another user cannot read the file with mode 0600' "$(ask "$text")" '503 live not_configured'
    chmod 644 "$secret"
    COPILOT_LIVE=yes gateway
    is 'a credential that others can read is not used' "$(ask "$text")" '503 live not_configured'
    chmod 600 "$secret"
    trust /dev/null
    COPILOT_LIVE=yes gateway
    is 'a certificate that nobody vouches for ends the connection' "$(ask "$text")" '502 live unavailable'
    is 'none of them sent a request' "$(requests)" "$before"
    ! COPILOT_LIVE=yes COPILOT_USER=0:0 compose up --detach --wait --no-build copilot >/dev/null 2>&1 || die 'It runs as root'
    pass 'it does not run as root'
    compose rm --stop --force copilot >/dev/null 2>&1
    rm "$secret"
    ! COPILOT_LIVE=yes compose up --detach --wait --no-build copilot >/dev/null 2>&1 || die 'It started without a credential'
    [[ ! -e "$secret" ]] || die 'Docker made the missing credential'
    pass 'without a credential it does not start, and Docker makes none'
}

fake() {
    # This part never has a credential, not even a made-up one.
    compose() { docker compose "${own[@]}" "$@"; }
    compose build --quiet copilot-fake & building=$!
    compose build --quiet web
    wait "$building" || die 'The image with the made-up answers was not built'
    docker network create --opt com.docker.network.bridge.enable_ip_masquerade=false "$EC_API_NETWORK" >/dev/null
    for consent in no yes; do
        [[ "$(COPILOT_LIVE=$consent scripts/copilot.sh live 2>&1)" == 'Nothing was started.'* ]] || die 'The live gateway was started'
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
    is 'the live network was not made for them' "$(docker network ls --quiet --filter "name=$name-web_copilot-egress")" ''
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
    is 'it is made by one command' "$(files) $(cat "$REHEARSAL_DIR/ledger/0-approved")" "./0-approved {\"approval\":\"$approval\",\"state\":\"approved\"}"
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
    is 'the ledger has the approval ID and states only' "$(cat "$REHEARSAL_DIR"/ledger/* | sed "s/$approval/ID/g" | tr -d '\n')" \
        "{\"approval\":\"ID\",\"state\":\"approved\"}$(for n in 1 2 3; do printf '{"approval":"ID","state":"%s","step":%s}' reserved $n answered $n acknowledged $n; done)"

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
    is 'the sender logs that it was sent' "$(log_of copilot-sender)" '{"outcome":"stopped","status":409,"sent":true,"step":1}'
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
        "$(steps 1) $(sent) $(connected) $(files)" '409 rehearsal stopped 0 0 ./0-approved ./1-reserved'
    both_logs
    is 'which both logs say' "$( (log_of copilot; log_of copilot-sender) | sort | uniq -c | xargs)" '2 {outcome:stopped,status:409,sent:false}'
    more=()
    rehearsal_renew copilot copilot-sender
    is 'nor does anything after a restart' "$(steps 1 2 3) $(sent) $(connected)" "$refused_all 0 0"
}

if [[ "$1" == rehearsal ]]; then approved; else "$1"; fi
echo "PASS: $checks container checks, $1."
