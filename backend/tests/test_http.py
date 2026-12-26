# SPDX-License-Identifier: Apache-2.0
"""Error format, input limits, health and the shape of the public API."""

import pytest
from fastapi.testclient import TestClient

from app.core.config import VERSION
from app.main import create_app
from tests.conftest import settings_for
from tests.helpers import error, new_case, ok, parameters

MISSING = "00000000-0000-0000-0000-000000000000"


def test_health(archive):
    assert ok(archive.client.get("/health/live")) == {"status": "ok"}
    ready = ok(archive.client.get("/health/ready"))
    assert ready == {
        "status": "ready",
        "checks": {"database": True, "migrations": True, "evidence": True},
    }


def test_not_ready_without_migrations(empty_database):
    with TestClient(create_app(settings_for(empty_database)), base_url="http://localhost") as c:
        ready = ok(c.get("/health/ready"), 503)
    assert ready["checks"] == {"database": True, "migrations": False, "evidence": True}


def test_not_ready_without_a_database_or_evidence(tmp_path):
    settings = settings_for("no_such_database", evidence={"baseline": tmp_path / "missing"})
    app = create_app(settings)
    with TestClient(app, base_url="http://localhost", raise_server_exceptions=False) as client:
        assert ok(client.get("/health/live")) == {"status": "ok"}
        ready = ok(client.get("/health/ready"), 503)
        assert not any(ready["checks"].values())
        found = error(client.get("/api/v1/projects"), 503, "database_unavailable")
    assert "no_such_database" not in str(found)
    assert settings.db_password not in str(found) + repr(settings)


@pytest.mark.parametrize(
    "kind", ["projects", "templates", "cases", "proposals", "executions", "runs"]
)
def test_unknown_records(client, kind):
    error(client.get(f"/api/v1/{kind}/{MISSING}"), 404, "not_found")
    error(client.get(f"/api/v1/{kind}/not-a-uuid"), 422, "invalid_request")


def test_unknown_nested_records(client):
    for path in ("events", "assessment", "artifacts"):
        error(client.get(f"/api/v1/runs/{MISSING}/{path}"), 404, "not_found")
    error(client.get(f"/api/v1/cases/{MISSING}/revisions"), 404, "not_found")
    error(client.get(f"/api/v1/artifacts/{MISSING}/content"), 404, "not_found")
    error(client.get("/api/v1/nothing"), 404, "http_404")
    error(client.delete("/api/v1/projects"), 405, "http_405")


def test_duplicate_names(client):
    ok(client.post("/api/v1/projects", json={"name": "Same"}), 201)
    error(client.post("/api/v1/projects", json={"name": " Same "}), 409, "already_exists")


@pytest.mark.parametrize(
    "data",
    [
        {},
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 201},
        {"name": "a\u0000b"},
        {"name": "x", "description": "a\u0000b"},
        {"name": "x", "extra": 1},
        {"name": 5},
        [],
    ],
)
def test_invalid_project(client, data):
    error(client.post("/api/v1/projects", json=data), 422, "invalid_request")


@pytest.mark.parametrize(
    "angle",
    [
        5,
        {"value": 5},
        {"value": 5, "unit": "rad"},
        {"value": "5", "unit": "deg"},
        {"value": True, "unit": "deg"},
        {"value": None, "unit": "deg"},
        {"value": 10**400, "unit": "deg"},
    ],
)
def test_quantities_need_a_number_and_the_right_unit(client, angle):
    data = {"case_id": MISSING, "parameters": {"angle_of_attack": angle}}
    error(client.post("/api/v1/proposals", json=data), 422, "invalid_request")


@pytest.mark.parametrize("number", ["NaN", "Infinity", "-Infinity", "1e999"])
def test_non_finite_json_numbers(client, number):
    content = (
        f'{{"case_id": "{MISSING}", "parameters": '
        f'{{"angle_of_attack": {{"value": {number}, "unit": "deg"}}}}}}'
    )
    response = client.post(
        "/api/v1/proposals", content=content, headers={"Content-Type": "application/json"}
    )
    error(response, 422, "invalid_request")


def test_solver_input_and_commands_are_not_accepted(client):
    case = new_case(client)
    for extra in ({"command": "simpleFoam"}, {"controlDict": "x"}, {"mesh": "../../etc"}):
        data = {"case_id": case, "parameters": parameters(**extra)}
        error(client.post("/api/v1/proposals", json=data), 422, "invalid_request")
    paths = client.get("/openapi.json").json()["paths"]
    posts = {path for path, item in paths.items() if "post" in item}
    # Executions are requested and decided here. Nothing here can prepare or launch one.
    assert {p.removeprefix("/api/v1/") for p in posts if "run" in p or "exec" in p} == {
        "executions",
        *(f"executions/{{execution_id}}/{a}" for a in ("authorise", "reject", "queue", "cancel")),
    }
    assert not [p for p in posts if "launch" in p or "claim" in p or "prepare" in p]
    schemas = client.get("/openapi.json").json()["components"]["schemas"]
    bodies = ("ExecutionCreate", "ExecutionDecisionCreate", "ExecutionCancel")
    accepted = {field for name in bodies for field in schemas[name]["properties"]}
    assert accepted == {"proposal_id", "plan_sha256", "comment"}


def test_body_limit_and_malformed_json(client):
    response = client.post("/api/v1/projects", json={"name": "x", "description": "y" * 70_000})
    error(response, 413, "body_too_large")
    parts = (b"x" * 10_000 for _ in range(10))  # Sent without a Content-Length.
    error(client.post("/api/v1/projects", content=parts), 413, "body_too_large")
    headers = {"Content-Type": "application/json"}
    response = client.post("/api/v1/projects", content=b"{", headers=headers)
    error(response, 422, "invalid_request")


@pytest.mark.parametrize("query", ["limit=0", "limit=101", "offset=-1", "limit=x"])
def test_paging_limits(client, query):
    error(client.get(f"/api/v1/projects?{query}"), 422, "invalid_request")


def test_foreign_host_names_are_refused(client):
    assert client.get("/health/live", headers={"Host": "attacker.example"}).status_code == 400


def test_errors_do_not_reveal_internals(env, monkeypatch):
    def fail(*_):
        raise RuntimeError("secret detail")

    monkeypatch.setattr("app.services.workflow.create_project", fail)
    response = env.client.post("/api/v1/projects", json={"name": "x"})
    error(response, 500, "internal_error")
    assert "secret" not in response.text


def test_openapi_describes_errors(client):
    schema = client.get("/openapi.json").json()
    assert schema["info"]["version"] == VERSION
    operation = schema["paths"]["/api/v1/proposals/{proposal_id}/approve"]["post"]
    assert {"200", "404", "409", "422"} <= set(operation["responses"])
    names = {p["name"] for p in operation["parameters"]}
    assert "Idempotency-Key" in names
