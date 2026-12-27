#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Follow the documented workflow in a separate Compose project: start, import, use,
# restart, back up and restore. Never touches the development services or their data.
# Usage: scripts/test-app.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
[[ $# == 0 ]] || die 'Usage: scripts/test-app.sh'
cd "$root"
work=$(mktemp -d)
COMPOSE_PROJECT_NAME=$(unique ec-check)
# The tag of an installation stays as it is.
export COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES="$work/env" API_PORT=0 API_IMAGE_TAG=$COMPOSE_PROJECT_NAME
cleanup() {
    local status=$?
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    [[ $status == 0 ]] || docker compose logs --tail 40 || true
    # This project, its volume, its image tag and its files were all created by this run.
    docker compose down --volumes >/dev/null 2>&1 || true
    docker compose --project-name "$COMPOSE_PROJECT_NAME-new" down --volumes >/dev/null 2>&1 || true
    docker image rm "engineering-copilot/api:$API_IMAGE_TAG" >/dev/null 2>&1 || true
    [[ -z "${backup:-}" ]] || rm -f -- "$backup"
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
claim "$COMPOSE_PROJECT_NAME"
pass() { echo "ok     $*"; }

scripts/app.sh init
scripts/app.sh build >/dev/null 2>&1
scripts/app.sh up 2>/dev/null
scripts/app.sh import-baseline | tail -n 1
again=$(scripts/app.sh import-baseline)
[[ "$again" == *' 0 records added'* ]] || die 'The second import added records'
pass 'repeated import adds nothing'
docker compose exec -T api python - < backend/tests/walkthrough.py

address=$(docker compose port api 8000)
[[ "$address" == 127.0.0.1:* ]] || die "API is published on $address"
curl --fail --silent --max-time 10 "http://$address/health/ready" >/dev/null
pass 'API reachable on localhost only'
[[ -z "$(docker compose ps --format '{{.Ports}}' db | grep -- '->' || true)" ]] || die 'PostgreSQL is published'
pass 'PostgreSQL has no published port'
if docker compose exec -T api python -c 'import socket; socket.create_connection(("1.1.1.1", 443), 3)' 2>/dev/null; then
    die 'The API container can reach the internet'
fi
pass 'API container cannot reach the internet'

# What another page could make the browser of the person here send to the published port.
before=$(scripts/db.sh fingerprint)
# answers STATUS PATH [curl arguments]
answers() {
    local status
    status=$(curl --silent --max-time 10 --output /dev/null --write-out '%{http_code}' -X POST "http://$address/api/v1/$2" "${@:3}")
    [[ "$status" == "$1" ]] || die "POST $2 (${*:3}) gave $status, not $1"
}
some=00000000-0000-4000-8000-000000000000 json='Content-Type: application/json'
for elsewhere in http://attacker.example "http://localhost:${address#*:}" http://127.0.0.1:1 null; do
    answers 403 "proposals/$some/validate" -H "Origin: $elsewhere"
    answers 403 "executions/$some/queue" -H "Origin: $elsewhere" -H 'Content-Type: text/plain'
    answers 403 projects -H "Origin: $elsewhere" -H "$json" -d '{"name": "Elsewhere"}'
done
answers 403 projects -H "Origin: http://$address" -H 'Sec-Fetch-Site: cross-site' -H "$json" -d '{"name": "Elsewhere"}'
answers 415 "proposals/$some/validate" -H "Origin: http://$address"
[[ "$(scripts/db.sh fingerprint)" == "$before" ]] || die 'A refused write changed a record'
answers 201 projects -H "Origin: http://$address" -H 'Sec-Fetch-Site: same-origin' -H "$json" -d '{"name": "Same origin"}'
answers 201 projects -H "$json" -d '{"name": "Local tool"}'
pass 'writes from another origin refused, from the same origin and local tools accepted'

before=$(scripts/db.sh fingerprint)
grep -q '^approvals|2|' <<< "$before" || die 'Unexpected approvals'
scripts/app.sh stop 2>/dev/null
scripts/app.sh up >/dev/null 2>&1
[[ "$(scripts/db.sh fingerprint)" == "$before" ]] || die 'Records changed across a restart'
pass 'every record kept after the containers were removed and recreated'

backup=$(scripts/db.sh backup | sed 's/^Backup: //')
scripts/db.sh restore "$backup" restore_check >/dev/null
[[ "$(scripts/db.sh fingerprint restore_check)" == "$before" ]] || die 'The restored database differs'
if scripts/db.sh restore "$backup" restore_check >/dev/null 2>&1; then die 'Restore overwrote a database'; fi
pass 'backup restored into a separate database, identical, and cannot overwrite one'
again=$(docker compose run --rm --no-deps -T -e EC_DB_NAME=restore_check api python -m app.cli import-baseline 2>/dev/null)
[[ "$again" == *' 0 records added'* ]] || die 'The application cannot use the restored database'
pass 'application works with the restored database'
databases() { docker compose exec -T db psql -X -U postgres -qAt -c 'SELECT datname FROM pg_database ORDER BY 1'; }
present=$(databases)
head -c 2000 "$backup" > "$work/header-only.dump"        # Unreadable from the start.
size=$(stat -c %s "$backup")
head -c $((size - 4000)) "$backup" > "$work/cut-short.dump"  # Readable list, missing data.
for damaged in header-only cut-short; do
    if scripts/db.sh restore "$work/$damaged.dump" damaged_check >/dev/null 2>&1; then die "Restored $damaged"; fi
    [[ "$(databases)" == "$present" ]] || die "A failed restore ($damaged) left a database behind"
done
pass 'damaged backups refused, nothing left behind'
if docker compose exec -T db psql -X -U postgres -d restore_check -c 'DELETE FROM approvals' >/dev/null 2>&1; then
    die 'The restored approvals can be deleted'
fi
pass 'restored records are still append-only'

COMPOSE_PROJECT_NAME+=-new docker compose up --detach --wait db >/dev/null 2>&1
COMPOSE_PROJECT_NAME+=-new scripts/db.sh restore "$backup" recovered >/dev/null
[[ "$(COMPOSE_PROJECT_NAME+=-new scripts/db.sh fingerprint recovered)" == "$before" ]] || die 'Recovery on a new server differs'
pass 'backup recovered on a new, empty PostgreSQL server, identical'
echo 'PASS: documented workflow. No solver was run.'
