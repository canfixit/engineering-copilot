# SPDX-License-Identifier: Apache-2.0
"""Projects, cases, proposals and decisions through the API."""

import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import func, select

from app.domain import configuration
from app.domain.states import ProposalStatus
from app.persistence.models import Approval, CaseRevision, Project, Proposal
from app.services import workflow
from tests.helpers import awaiting, decide, draft, error, new_case, ok, parameters


def count(environment, model):
    with environment.sessions() as session:
        return session.scalar(select(func.count()).select_from(model))


def status(client, proposal):
    return ok(client.get(f"/api/v1/proposals/{proposal['id']}"))["status"]


def test_full_lifecycle(client):
    case = new_case(client)
    proposal = draft(client, case, density={"value": 1.225, "unit": "kg/m^3"})
    assert proposal["status"] == "DRAFT"
    assert proposal["proposed_revision"] is None

    reviewed = ok(client.post(f"/api/v1/proposals/{proposal['id']}/validate"))
    assert reviewed["status"] == "AWAITING_APPROVAL"
    assert reviewed["validation"]["valid"]
    assert reviewed["validation"]["classification"] == "supported"
    assert reviewed["validation"]["warnings"]
    assert reviewed["base_revision_id"] is None
    assert reviewed["proposed_revision"]["revision_number"] == 1
    assert reviewed["proposed_revision"]["reynolds_number"] == pytest.approx(2e6)

    approved = ok(decide(client, reviewed, comment="Checked"))
    assert approved["status"] == "APPROVED"
    decision = approved["decision"]
    assert decision["decision"] == "approved"
    assert decision["scope"] == "configuration"
    assert decision["reviewer"] == "test-reviewer"
    assert decision["identity_kind"] == "local_development"
    assert decision["comment"] == "Checked"
    assert decision["revision_id"] == reviewed["proposed_revision_id"]
    assert decision["configuration_sha256"] == reviewed["proposed_revision"]["configuration_sha256"]


def test_changed_configuration_needs_a_new_revision_and_approval(client):
    case = new_case(client)
    first = awaiting(client, case, 0)
    ok(decide(client, first))
    second = awaiting(client, case, 5)
    assert second["base_revision_id"] == first["proposed_revision_id"]
    assert second["proposed_revision"]["revision_number"] == 2
    change = {d["field"]: (d["previous"], d["proposed"]) for d in second["differences"]}
    assert change["physical/angle_of_attack/value"] == (0, 5)
    assert status(client, first) == "APPROVED"  # Still in force until the next decision.
    ok(decide(client, second))
    assert status(client, first) == "SUPERSEDED"

    # Going back reuses the first snapshot, but still needs its own decision.
    third = awaiting(client, case, 0)
    assert third["proposed_revision_id"] == first["proposed_revision_id"]
    assert third["status"] == "AWAITING_APPROVAL"
    assert third["decision"] is None


def test_rejection(client):
    proposal = awaiting(client, new_case(client))
    rejected = ok(decide(client, proposal, "reject", comment="Not now"))
    assert rejected["status"] == "REJECTED"
    assert rejected["decision"]["decision"] == "rejected"
    error(decide(client, proposal), 409, "invalid_transition")


def test_newer_proposal_supersedes_an_undecided_one(client):
    case = new_case(client)
    first, second = awaiting(client, case, 0), awaiting(client, case, 5)
    assert status(client, first) == "SUPERSEDED"
    error(decide(client, first), 409, "invalid_transition")
    ok(decide(client, second))


def test_invalid_proposals_cannot_be_approved(client):
    case = new_case(client)
    for changes, category in (
        ({"angle": 7}, "unsupported_configuration"),
        ({"chord": {"value": -1, "unit": "m"}}, "physically_invalid"),
        ({"reynolds_number": {"value": 6e6}}, "inconsistent"),
    ):
        proposal = draft(client, case, **changes)
        checked = ok(client.post(f"/api/v1/proposals/{proposal['id']}/validate"))
        assert checked["status"] == "INVALID"
        assert checked["validation"]["classification"] == category
        assert checked["proposed_revision_id"] is None
        for decision in ("approve", "reject"):
            response = client.post(
                f"/api/v1/proposals/{proposal['id']}/{decision}",
                json={"configuration_sha256": "0" * 64},
            )
            error(response, 409, "invalid_transition")
        repeated = client.post(f"/api/v1/proposals/{proposal['id']}/validate")
        error(repeated, 409, "invalid_transition")


def test_draft_cannot_be_approved(client):
    proposal = draft(client, new_case(client))
    response = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve", json={"configuration_sha256": "0" * 64}
    )
    error(response, 409, "invalid_transition")


def test_approval_is_bound_to_the_reviewed_hash(env):
    proposal = awaiting(env.client, new_case(env.client))
    response = decide(env.client, proposal, configuration_sha256="0" * 64)
    error(response, 409, "configuration_hash_mismatch")
    assert status(env.client, proposal) == "AWAITING_APPROVAL"
    assert count(env, Approval) == 0


def test_approval_is_refused_when_the_template_changed(env, monkeypatch):
    proposal = awaiting(env.client, new_case(env.client))
    monkeypatch.setattr(configuration, "template_sha256", lambda: "f" * 64)
    error(decide(env.client, proposal), 409, "configuration_outdated")
    assert count(env, Approval) == 0
    ok(decide(env.client, proposal, "reject"))  # Rejecting is always possible.


def test_stored_configuration_still_matches_its_hash(env):
    awaiting(env.client, new_case(env.client), 0)
    with env.sessions() as session:
        revision = session.scalar(select(CaseRevision))
        assert configuration.sha256_json(revision.configuration) == revision.configuration_sha256


def test_revisions(client):
    case = new_case(client)
    url = f"/api/v1/cases/{case}/revisions"
    first = ok(client.post(url, json={"parameters": parameters(0)}), 201)
    second = ok(client.post(url, json={"parameters": parameters(5)}), 201)
    assert (first["revision_number"], second["revision_number"]) == (1, 2)
    found = error(
        client.post(url, json={"parameters": parameters(0)}), 409, "duplicate_configuration"
    )
    assert found["details"] == [{"revision_id": first["id"]}]
    found = error(
        client.post(url, json={"parameters": parameters(9)}), 422, "invalid_configuration"
    )
    assert found["details"][0]["category"] == "unsupported_configuration"
    assert [r["id"] for r in ok(client.get(url))["items"]] == [first["id"], second["id"]]
    for method in ("put", "patch", "delete"):
        error(getattr(client, method)(f"{url}/{first['id']}"), 404, "http_404")


@pytest.mark.parametrize("decisions", [("approve",) * 8, ("approve", "reject") * 4])
def test_concurrent_decisions(env, decisions):
    """Requests overlap on separate connections. Exactly one decision is recorded."""
    proposal = awaiting(env.client, new_case(env.client))
    barrier = threading.Barrier(len(decisions))

    def attempt(decision):
        barrier.wait(timeout=10)
        return decide(env.client, proposal, decision).status_code

    with ThreadPoolExecutor(len(decisions)) as pool:
        codes = sorted(pool.map(attempt, decisions))
    assert codes == [200] + [409] * (len(decisions) - 1)
    assert count(env, Approval) == 1


def test_concurrent_validation_leaves_one_proposal_awaiting(env):
    case = new_case(env.client)
    drafts = [draft(env.client, case, angle) for angle in (0, 5) * 3]
    barrier = threading.Barrier(len(drafts))

    def attempt(proposal):
        barrier.wait(timeout=10)
        return env.client.post(f"/api/v1/proposals/{proposal['id']}/validate").status_code

    with ThreadPoolExecutor(len(drafts)) as pool:
        assert set(pool.map(attempt, drafts)) == {200}
    states = [status(env.client, p) for p in drafts]
    assert sorted(states) == ["AWAITING_APPROVAL"] + ["SUPERSEDED"] * 5
    assert count(env, CaseRevision) == 2


def test_failure_rolls_everything_back(env, monkeypatch):
    """A crash after the approval is written must leave no trace of it."""
    case = new_case(env.client)
    first = awaiting(env.client, case, 0)
    ok(decide(env.client, first))
    second = awaiting(env.client, case, 5)

    real_flush, calls = workflow.Session.flush, []

    def flush(session, *args):
        writes_approval = any(isinstance(item, Approval) for item in session.new)
        real_flush(session, *args)
        if writes_approval:
            calls.append(1)
            raise RuntimeError("simulated crash")

    monkeypatch.setattr(workflow.Session, "flush", flush)
    response = decide(env.client, second)
    monkeypatch.undo()
    assert calls
    assert "simulated" not in error(response, 500, "internal_error")["message"]
    assert (status(env.client, first), status(env.client, second)) == (
        "APPROVED",
        "AWAITING_APPROVAL",
    )
    assert count(env, Approval) == 1
    ok(decide(env.client, second))


def test_repeated_request_with_the_same_key(env):
    headers = {"Idempotency-Key": "create-project-1"}
    first = env.client.post("/api/v1/projects", json={"name": "A"}, headers=headers)
    again = env.client.post("/api/v1/projects", json={"name": "A"}, headers=headers)
    assert (first.status_code, again.status_code) == (201, 201)
    assert first.json() == again.json()
    assert "Idempotency-Replayed" not in first.headers
    assert again.headers["Idempotency-Replayed"] == "true"
    assert count(env, Project) == 1
    different = env.client.post("/api/v1/projects", json={"name": "B"}, headers=headers)
    error(different, 409, "idempotency_key_reused")

    proposal = awaiting(env.client, new_case(env.client))
    data = {"configuration_sha256": proposal["proposed_revision"]["configuration_sha256"]}
    url = f"/api/v1/proposals/{proposal['id']}/approve"
    headers = {"Idempotency-Key": "approve-1"}
    results = [env.client.post(url, json=data, headers=headers) for _ in range(3)]
    assert [r.status_code for r in results] == [200] * 3
    assert results[0].json() == results[2].json()
    assert count(env, Approval) == 1
    reject = env.client.post(url.replace("approve", "reject"), json=data, headers=headers)
    error(reject, 409, "idempotency_key_reused")


def test_failed_request_does_not_use_up_its_key(client):
    headers = {"Idempotency-Key": "proposal-1"}
    data = {"case_id": "00000000-0000-0000-0000-000000000000", "parameters": parameters()}
    error(client.post("/api/v1/proposals", json=data, headers=headers), 404, "not_found")
    data["case_id"] = new_case(client)
    ok(client.post("/api/v1/proposals", json=data, headers=headers), 201)


def test_concurrent_duplicates_act_once(env):
    case = new_case(env.client)
    barrier = threading.Barrier(6)

    def attempt(_):
        barrier.wait(timeout=10)
        return env.client.post(
            "/api/v1/proposals",
            json={"case_id": case, "parameters": parameters()},
            headers={"Idempotency-Key": "same-request"},
        ).json()["id"]

    with ThreadPoolExecutor(6) as pool:
        assert len(set(pool.map(attempt, range(6)))) == 1
    assert count(env, Proposal) == 1


def test_lists_filters_and_pages(client):
    case = new_case(client)
    proposals = [draft(client, case) for _ in range(3)]
    awaiting(client, new_case(client))
    page = ok(client.get("/api/v1/proposals", params={"case_id": case, "limit": 2, "offset": 1}))
    assert (page["total"], page["limit"], page["offset"]) == (3, 2, 1)
    assert [p["id"] for p in page["items"]] == [p["id"] for p in proposals[1:]]
    page = ok(client.get("/api/v1/proposals", params={"status": ProposalStatus.DRAFT.value}))
    assert page["total"] == 3
    assert ok(client.get("/api/v1/projects"))["total"] == 2
    project = ok(client.get(f"/api/v1/cases/{case}"))["project_id"]
    assert ok(client.get("/api/v1/cases", params={"project_id": project}))["total"] == 1
