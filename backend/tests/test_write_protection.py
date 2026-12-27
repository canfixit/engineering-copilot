# SPDX-License-Identifier: Apache-2.0
"""Which direct callers may change a record. ADR 0002, "Browser and direct API controls".

Any website can make a browser send a simple POST to localhost. The browser hides the reply,
but the change would already have happened. Local tools without an Origin keep working.
"""

import uuid

import pytest
from sqlalchemy import text

from tests.conftest import RUNS
from tests.executions import act, authorised, get, planned
from tests.helpers import awaiting, decide, draft, error, new_case, ok

FOREIGN = {"Origin": "https://attacker.example", "Sec-Fetch-Site": "cross-site"}


def stored(env):
    """Everything a write could change, including reserved keys."""
    tables = ("projects", "simulation_cases", "case_revisions", "proposals", "approvals")
    tables += ("executions", "execution_authorisations", "execution_events", "idempotency_keys")
    with env.sessions() as session:
        return {
            t: session.scalars(text(f"SELECT t::text FROM {t} t ORDER BY 1")).all() for t in tables
        }


@pytest.mark.parametrize("content_type", [None, "text/plain", "application/x-www-form-urlencoded"])
@pytest.mark.parametrize("action", ["validate", "queue"])
def test_another_website_cannot_validate_or_queue_without_a_body(env, action, content_type):
    """These two need no body, so before the check a plain HTML form was enough."""
    headers = FOREIGN | ({"Content-Type": content_type} if content_type else {})
    if action == "validate":
        path = f"proposals/{draft(env.client, new_case(env.client))['id']}/validate"
    else:
        path = f"executions/{authorised(env)['id']}/queue"
    before = stored(env)
    response = env.client.post(f"/api/v1/{path}", headers=headers)
    assert stored(env) == before
    error(response, 403, "cross_origin_refused")


def test_local_tools_need_no_browser_headers(env):
    """curl, the walkthrough and the worker checks: no Origin, no key, body optional."""
    json_type = {"Content-Type": "application/json"}
    for sent in ({}, {"headers": json_type}, {"json": {}}):
        proposal = draft(env.client, new_case(env.client))
        path = f"/api/v1/proposals/{proposal['id']}/validate"
        assert ok(env.client.post(path, **sent))["status"] == "AWAITING_APPROVAL"
        execution = authorised(env)
        path = f"/api/v1/executions/{execution['id']}/queue"
        assert ok(env.client.post(path, **sent))["status"] == "QUEUED"
        assert ok(act(env, execution, "cancel"))["status"] == "CANCELLED"
        assert get(env, execution)["run_id"] is None


HERE = {"Host": "localhost:8000", "Origin": "http://localhost:8000"}
JSON = {"Content-Type": "application/json"}


def writes(client):
    """Every POST except the comparison, which stores nothing. New routes join by themselves."""
    paths = client.get("/openapi.json").json()["paths"]
    found = [path for path, item in paths.items() if "post" in item]
    found.remove("/api/v1/comparisons")
    assert len(found) == 12
    return [path.replace("{", "").replace("}", "") for path in found]


def pairs(*headers):
    """httpx sends a header twice only if it is given a list."""
    return [item for group in headers for item in group.items()]


ELSEWHERE = [
    {"Host": "localhost:8000", "Origin": "http://localhost:3000"},
    {"Host": "localhost:8000", "Origin": "http://localhost"},
    {"Host": "localhost:8000", "Origin": "http://127.0.0.1:8000"},
    {"Host": "127.0.0.1:8000", "Origin": "http://localhost:8000"},
    {"Host": "localhost:8000", "Origin": "https://localhost:8000"},
    {"Host": "localhost:443", "Origin": "https://localhost"},
    {"Host": "localhost:8000", "Origin": "http://localhost:8000/"},
    {"Host": "localhost:8000", "Origin": "http://localhost:8000.attacker.example"},
    {"Host": "localhost:8000", "Origin": "http://localhost:8000@attacker.example"},
    {"Host": "localhost:8000", "Origin": "http://localhost:8000, http://localhost:8000"},
    {"Host": "localhost:8000", "Origin": "null"},
    {"Host": "localhost:8000", "Origin": ""},
    # What a proxy in front might add is written by the client, and proves nothing.
    {
        "Host": "localhost:8000",
        "Origin": "https://attacker.example",
        "X-Forwarded-Host": "attacker.example",
        "X-Forwarded-Proto": "https",
        "Forwarded": "host=attacker.example;proto=https",
    },
    HERE | {"Sec-Fetch-Site": "cross-site"},
    HERE | {"Sec-Fetch-Site": "same-site"},
    HERE | {"Sec-Fetch-Site": "none"},
    HERE | {"Sec-Fetch-Site": ""},
    # A browser that does not say where the request comes from.
    {"Sec-Fetch-Site": "same-origin"},
    {"Sec-Fetch-Site": "cross-site"},
    {"Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "empty"},
]


def test_every_write_refuses_another_origin(env):
    before, paths = stored(env), writes(env.client)
    for headers in ELSEWHERE:
        for path in paths:
            for spelling in (path, path + "/", path.replace("/api", "/%61pi")):
                sent = {"json": {}, "headers": headers, "follow_redirects": False}
                error(env.client.post(spelling, **sent), 403, "cross_origin_refused")
    assert stored(env) == before


@pytest.mark.parametrize("name", ["Origin", "Sec-Fetch-Site"])
def test_a_repeated_browser_header_is_refused(client, name):
    genuine = HERE | JSON | {"Sec-Fetch-Site": "same-origin"}
    for value in (genuine[name], "https://attacker.example"):
        for headers in (pairs(genuine, {name: value}), pairs({name: value}, genuine)):
            response = client.post("/api/v1/projects", content=b"{}", headers=headers)
            error(response, 403, "cross_origin_refused")


@pytest.mark.parametrize(
    ("host", "origin"),
    [
        ("localhost:8000", "http://localhost:8000"),
        ("127.0.0.1:8000", "http://127.0.0.1:8000"),
        ("LocalHost:8000", "http://localhost:8000"),
        ("localhost", "http://localhost"),
        ("localhost:80", "http://localhost"),
        ("localhost", "http://localhost:80"),
    ],
)
def test_the_same_origin_can_write(client, host, origin):
    """The workbench proxies pass on the Host and Origin that the browser sent."""
    for metadata in ({}, {"Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors"}):
        headers = {"Host": host, "Origin": origin} | metadata
        name = {"name": str(uuid.uuid4())}
        ok(client.post("/api/v1/projects", json=name, headers=headers), 201)


def test_a_write_needs_a_plain_local_host(env):
    before = stored(env)
    ports = ["localhost:0", "localhost:65536", "localhost:08000", "localhost:"]
    names = ["localhost.", "127.1", "[::1]:8000", "attacker.example", ""]
    for host in ports + names + ["localhost:8000, localhost:8000"]:
        for origin in ({}, {"Origin": f"http://{host}"}):
            headers = {"Host": host} | origin
            response = env.client.post("/api/v1/projects", json={"name": "x"}, headers=headers)
            assert response.status_code == 400, (host, response.text)
    assert stored(env) == before


def test_a_write_needs_exactly_one_host(env):
    before = stored(env)
    for hosts in (("localhost", "localhost"), ("localhost", "attacker.example")):
        headers = pairs(JSON, *({"Host": host} for host in hosts))
        response = env.client.post("/api/v1/projects", content=b'{"name": "x"}', headers=headers)
        error(response, 400, "invalid_host")
    assert stored(env) == before


NOT_JSON = [
    [],
    [""],
    ["text/plain"],
    ["application/x-www-form-urlencoded"],
    ["multipart/form-data; boundary=x"],
    ["text/plain; application/json"],
    ["application/problem+json"],
    ["application/jsonp"],
    ["application/json; charset=latin-1"],
    ["application/json; charset=utf-8; x=y"],
    ["application/json, text/plain"],
    ["application/json", "application/json"],
    ["application/json", "text/plain"],
]


def test_a_browser_has_to_send_json(env):
    before, paths = stored(env), writes(env.client)
    for types in NOT_JSON:
        headers = pairs(HERE, *({"Content-Type": t} for t in types))
        for path in paths:
            response = env.client.post(path, content=b"{}", headers=headers)
            error(response, 415, "json_required")
    assert stored(env) == before


@pytest.mark.parametrize("kind", ["application/json", "Application/JSON ; charset=UTF-8"])
def test_a_browser_can_validate_and_queue_with_json(env, kind):
    headers = HERE | {"Content-Type": kind, "Sec-Fetch-Site": "same-origin"}
    for content in (b"{}", b""):
        proposal = draft(env.client, new_case(env.client))
        path = f"/api/v1/proposals/{proposal['id']}/validate"
        ok(env.client.post(path, content=content, headers=headers))
        path = f"/api/v1/executions/{authorised(env)['id']}/queue"
        assert ok(env.client.post(path, content=content, headers=headers))["status"] == "QUEUED"


@pytest.mark.parametrize("action", ["validate", "queue"])
def test_an_action_without_fields_refuses_them(env, action):
    """Ignoring a field would let a caller believe that it had an effect."""
    if action == "validate":
        path = f"/api/v1/proposals/{draft(env.client, new_case(env.client))['id']}/validate"
    else:
        path = f"/api/v1/executions/{authorised(env)['id']}/queue"
    before, headers = stored(env), JSON | {"Idempotency-Key": "k" * 8}
    for content in (b'{"force": true}', b"[]", b"null", b"{", b"\xff", b"[" * 60_000, b"9" * 5000):
        response = env.client.post(path, content=content, headers=headers)
        error(response, 422, "invalid_request")
    for kind in ({}, {"Content-Type": "text/plain"}):
        error(env.client.post(path, content=b"{}", headers=kind), 422, "invalid_request")
    assert stored(env) == before
    ok(env.client.post(path, content=b" { } ", headers=headers))


def test_local_tools_still_have_to_send_json_bodies(client):
    for kind in ({}, {"Content-Type": "text/plain"}):
        response = client.post("/api/v1/projects", content=b'{"name": "x"}', headers=kind)
        error(response, 422, "invalid_request")


def test_a_refused_origin_gets_no_replay_and_uses_no_key(env):
    execution = authorised(env)
    path, key = f"/api/v1/executions/{execution['id']}/queue", {"Idempotency-Key": "queue-once"}
    error(env.client.post(path, json={}, headers=key | FOREIGN), 403, "cross_origin_refused")
    first = env.client.post(path, json={}, headers=key | HERE)
    assert (ok(first)["status"], first.headers.get("Idempotency-Replayed")) == ("QUEUED", None)
    again = env.client.post(path, json={}, headers=key | HERE)
    assert (ok(again), again.headers["Idempotency-Replayed"]) == (first.json(), "true")
    # The same request from a local tool is the same intent.
    assert ok(env.client.post(path, headers=key)) == first.json()
    refused = env.client.post(path, json={}, headers=key | FOREIGN)
    error(refused, 403, "cross_origin_refused")
    assert "Idempotency-Replayed" not in refused.headers


def test_a_browser_decision_needs_the_reviewed_hash(env):
    """Passing the origin check gives no right to decide about anything else."""
    env.client.headers.update(HERE | JSON | {"Sec-Fetch-Site": "same-origin"})
    case = new_case(env.client)
    old, new = awaiting(env.client, case, 0), awaiting(env.client, case, 5)
    error(decide(env.client, old), 409, "invalid_transition")
    stale = old["proposed_revision"]["configuration_sha256"]
    for decision in ("approve", "reject"):
        response = decide(env.client, new, decision, configuration_sha256=stale)
        error(response, 409, "configuration_hash_mismatch")
    assert ok(decide(env.client, new))["status"] == "APPROVED"

    execution, other = planned(env), planned(env, 0)
    for action in ("authorise", "reject"):
        response = act(env, execution, action, plan_sha256=other["plan_sha256"])
        error(response, 409, "plan_hash_mismatch")
    error(act(env, execution, "queue"), 409, "invalid_transition")
    assert get(env, execution)["status"] == "AWAITING_EXECUTION_APPROVAL"


def test_a_comparison_is_not_a_write(archive):
    """The proxies send it with `Host: localhost`, so its Origin cannot match here."""
    before = stored(archive)
    data = {"reference_run_id": RUNS["aoa0"], "other_run_id": RUNS["aoa5"]}
    for headers in ({}, {"Host": "localhost", "Origin": "http://localhost:8080"}):
        response = archive.client.post("/api/v1/comparisons", json=data, headers=headers)
        assert ok(response)["status"] == "compared"
        assert not [h for h in response.headers if h.startswith("access-control")]
    assert stored(archive) == before
