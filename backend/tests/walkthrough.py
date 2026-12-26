# SPDX-License-Identifier: Apache-2.0
"""The documented workflow over real HTTP. scripts/test-app.sh pipes this into the API
container, so it uses the standard library only. Not collected by pytest."""

import json
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"


def call(method, path, body=None, expect=200):
    request = urllib.request.Request(  # noqa: S310
        BASE + path,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310
            status, data = response.status, json.load(response)
    except urllib.error.HTTPError as error:
        status, data = error.code, json.load(error)
    assert status == expect, (method, path, status, data)
    return data


def v1(method, path, body=None, expect=200):
    return call(method, "/api/v1" + path, body, expect)


def step(text):
    print("ok     " + text)


def propose(case, angle):
    data = {"case_id": case, "parameters": {"angle_of_attack": {"value": angle, "unit": "deg"}}}
    proposal = v1("POST", "/proposals", data, 201)
    return v1("POST", f"/proposals/{proposal['id']}/validate")


def decide(proposal, decision):
    data = {"configuration_sha256": proposal["proposed_revision"]["configuration_sha256"]}
    return v1("POST", f"/proposals/{proposal['id']}/{decision}", data)


def main():
    assert call("GET", "/health/ready")["status"] == "ready"
    step("ready: database, migrations and evidence")
    template = v1("GET", "/templates")["items"][0]
    project = v1("POST", "/projects", {"name": "Walkthrough"}, 201)
    data = {"project_id": project["id"], "template_id": template["id"], "name": "Section"}
    case = v1("POST", "/cases", data, 201)["id"]
    step("project and case created")

    first = propose(case, 0)
    assert decide(first, "approve")["status"] == "APPROVED"
    second = propose(case, 5)
    changed = {d["field"] for d in second["differences"]}
    assert "physical/angle_of_attack/value" in changed
    step(f"proposal validated, {len(changed)} differences listed for review")
    assert decide(second, "reject")["status"] == "REJECTED"
    step("one proposal approved, one rejected")
    assert propose(case, 7)["status"] == "INVALID"
    step("unsupported angle refused with reasons")

    asked = v1("POST", "/executions", {"proposal_id": first["id"]}, 201)
    assert (asked["status"], asked["authorisation"]) == ("PREPARING", None)
    path = f"/executions/{asked['id']}"
    early = v1("POST", path + "/authorise", {"plan_sha256": "0" * 64}, 409)
    step("execution requested, cannot be authorised without a plan: " + early["error"]["code"])
    assert v1("POST", path + "/cancel", {})["status"] == "CANCELLED"
    assert v1("GET", path + "/artifacts")["total"] == 0
    step("execution cancelled, nothing was run")

    runs = {r["archive_reference"]: r for r in v1("GET", "/runs")["items"]}
    assert {r["origin"] for r in runs.values()} == {"archived"}
    zero, five, failed = (runs[f"v0.1.0/{n}"]["id"] for n in ("aoa0", "aoa5", "aoa0-failed"))
    result = v1("GET", f"/runs/{five}/assessment")
    assert (result["cl"], result["cd"]) == (0.527213642142, 0.0116358902154)
    step("historical results retrieved")
    pair = {"reference_run_id": zero, "other_run_id": five}
    compared = v1("POST", "/comparisons", pair)
    assert compared["status"] == "compared"
    step(f"baseline compared, delta Cl {compared['differences']['cl']['absolute_difference']:.6f}")
    withheld = v1("POST", "/comparisons", pair | {"reference_run_id": failed})
    assert withheld["status"] == "withheld"
    assert withheld["differences"] is None
    step("comparison withheld: " + withheld["reasons"][0])


if __name__ == "__main__":
    try:
        main()
    except AssertionError as error:
        sys.exit(f"FAILED {error!r}")
