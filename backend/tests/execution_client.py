# SPDX-License-Identifier: Apache-2.0
"""One API action on an execution. scripts/test-worker.sh pipes this into the API
container, so it uses the standard library only. Not collected by pytest."""

import json
import sys
import urllib.error
import urllib.request


def api(method, path, body=None):
    request = urllib.request.Request(
        "http://127.0.0.1:8000/api/v1" + path,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310
            return json.load(response)
    except urllib.error.HTTPError as error:
        sys.exit(f"{method} {path}: {error.code} {error.read().decode()}")


def new(name, angle):
    """An approved configuration of its own, and one requested execution of it."""
    project = api("POST", "/projects", {"name": name})
    template = api("GET", "/templates")["items"][0]
    case = {"project_id": project["id"], "template_id": template["id"], "name": name}
    case_id = api("POST", "/cases", case)["id"]
    parameters = {"angle_of_attack": {"value": int(angle), "unit": "deg"}}
    proposal = api("POST", "/proposals", {"case_id": case_id, "parameters": parameters})
    proposal = api("POST", f"/proposals/{proposal['id']}/validate")
    digest = proposal["proposed_revision"]["configuration_sha256"]
    api("POST", f"/proposals/{proposal['id']}/approve", {"configuration_sha256": digest})
    return api("POST", "/executions", {"proposal_id": proposal["id"]})["id"]


def again(execution):
    proposal = api("GET", f"/executions/{execution}")["proposal_id"]
    return api("POST", "/executions", {"proposal_id": proposal})["id"]


def authorise(execution):
    plan = api("GET", f"/executions/{execution}/plan")["plan_sha256"]
    api("POST", f"/executions/{execution}/authorise", {"plan_sha256": plan})
    return api("POST", f"/executions/{execution}/queue")["status"]


def cancel(execution):
    return api("POST", f"/executions/{execution}/cancel", {})["status"]


def state(execution):
    """One line: status, reason, origin, whether a run is recorded, convergence."""
    found = api("GET", f"/executions/{execution}")
    result = [found["status"], (found["status_detail"] or {}).get("code") or "-"]
    result.append(found["result_origin"] or "-")
    if found["run_id"] is None:
        return " ".join([*result, "no-run"])
    assessment = api("GET", f"/executions/{execution}/assessment")
    assert assessment["physical_validation_status"] == "not_validated"
    return " ".join([*result, "run", assessment["numerical_convergence"]])


def artifacts(execution):
    """In the format of sha256sum --check, relative to the execution's directory."""
    page = api("GET", f"/executions/{execution}/artifacts?limit=100")
    items = page["items"]
    assert len(items) == page["total"]
    return "\n".join(f"{a['sha256']}  {a['name']}" for a in items)


def events(execution):
    items = api("GET", f"/executions/{execution}/events")["items"]
    return " ".join(e["to_status"] for e in items)


def compare(reference, other):
    ids = [api("GET", f"/executions/{e}")["run_id"] for e in (reference, other)]
    pair = {"reference_run_id": ids[0], "other_run_id": ids[1]}
    result = api("POST", "/comparisons", pair)
    assert result["differences"] is None
    return result["status"] + " " + " ".join(map(str, result["reasons"]))


if __name__ == "__main__":
    ACTIONS = (new, again, authorise, cancel, state, artifacts, events, compare)
    print({a.__name__: a for a in ACTIONS}[sys.argv[1]](*sys.argv[2:]))
