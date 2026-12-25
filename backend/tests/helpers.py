# SPDX-License-Identifier: Apache-2.0
"""Short ways to reach a given workflow state through the public API."""

import itertools

names = itertools.count(1)


def parameters(angle=5, **changes):
    return {"angle_of_attack": {"value": angle, "unit": "deg"}, **changes}


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def error(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code
    return response.json()["error"]


def new_case(client):
    n = next(names)
    project = ok(client.post("/api/v1/projects", json={"name": f"Project {n}"}), 201)
    template = ok(client.get("/api/v1/templates"))["items"][0]
    data = {"project_id": project["id"], "template_id": template["id"], "name": f"Case {n}"}
    return ok(client.post("/api/v1/cases", json=data), 201)["id"]


def draft(client, case_id, angle=5, **changes):
    data = {"case_id": case_id, "parameters": parameters(angle, **changes)}
    return ok(client.post("/api/v1/proposals", json=data), 201)


def awaiting(client, case_id, angle=5):
    proposal = draft(client, case_id, angle)
    return ok(client.post(f"/api/v1/proposals/{proposal['id']}/validate"))


def decide(client, proposal, decision="approve", **changes):
    data = {"configuration_sha256": proposal["proposed_revision"]["configuration_sha256"]}
    return client.post(f"/api/v1/proposals/{proposal['id']}/{decision}", json=data | changes)
