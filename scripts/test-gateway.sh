#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Test the gateway of the assistant offline, with a made-up credential. Its containers run on
# networks without a way out, where a stand-in has the name of the provider. Never opens the
# credential of an installation, and never touches the development services.
# Usage: scripts/test-gateway.sh [unit|live|denied|fake]   Without an argument all, at the same time.
#   unit: the tests in one container   live: the live image with the stand-in
#   denied: what must keep it from asking   fake: the made-up answers next to the workbench
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
[[ "$*" =~ ^(unit|live|denied|fake)?$ ]] || die 'Usage: scripts/test-gateway.sh [unit|live|denied|fake]'
cd "$root"
if [[ $# == 0 ]]; then
    # Each part has names and files of its own, so none can disturb another.
    logs=$(mktemp -d) parts=(unit live denied fake) running=() failed=()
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
own=(--project-name "$name-web" -f compose.web.yaml -f compose.copilot.yaml --profile live --profile fake)
compose() { docker compose "${own[@]}" -f "$work/isolated.yaml" "$@"; }
cleanup() {
    local status=$?
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    [[ $status == 0 ]] || { compose logs --tail 20; docker logs "$name-peer"; } 2>/dev/null || true
    docker rm --force "$name-peer" >/dev/null 2>&1 || true
    compose down >/dev/null 2>&1 || true
    docker network rm "$EC_API_NETWORK" >/dev/null 2>&1 || true
    for image in copilot copilot-fake web; do docker image rm "engineering-copilot/$image:$name" >/dev/null 2>&1 || true; done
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
assert on == {'web': {'api', 'copilot'}, 'dev': {'api', 'copilot'}, 'copilot': {'copilot', 'copilot-egress'}, 'copilot-fake': {'copilot'}}, on
assert config['networks']['copilot']['internal'] is True
assert [name for name, service in services.items() if secret in json.dumps(service)] == ['copilot']
PY
    pass 'only the live gateway has the credential and a way out, and neither gateway publishes a port'
    is 'no service of it starts without a profile' \
        "$(docker compose --project-name "$name-web" -f compose.web.yaml -f compose.copilot.yaml config --services | sort | xargs)" web
    is 'the bound compose.yaml and the usual scripts do not know it' "$(grep -lE 'compose\.copilot|copilot-egress' compose.yaml compose.web.yaml scripts/{app,web,worker,common}.sh || true)" ''

    is 'the live image has only its own files' \
        "$("${offline[@]}" --network=none --entrypoint sh "engineering-copilot/copilot:$name" -c 'cd /app && find . -type f | sort | xargs')" \
        './package.json ./src/contract.js ./src/failure.js ./src/key.js ./src/main.js ./src/openai.js ./src/serve.js ./src/server.js ./src/transport.js'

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
    [[ "$(scripts/copilot.sh live 2>&1)" == 'Nothing was started.'* ]] || die 'The live gateway needs no consent'
    pass 'the live gateway is not started without COPILOT_LIVE=yes'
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

"$1"
echo "PASS: $checks container checks, $1."
