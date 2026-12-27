# API

Interactive documentation is at `http://127.0.0.1:8000/docs` once the
[services are running](development.md#start). It lists every field.

There is no authentication. The API listens on localhost only and is meant for one
person on one computer. The [workbench](workbench.md) shows the same records in a browser.

| Method and path | Purpose |
|---|---|
| `GET /health/live`, `/health/ready` | Process is up. Database, migrations and evidence are usable. |
| `POST`, `GET /api/v1/projects`, `GET …/{id}` | Projects |
| `GET /api/v1/templates`, `…/{id}` | Supported templates and parameters |
| `POST`, `GET /api/v1/cases`, `GET …/{id}` | Cases. Filter by `project_id`. |
| `POST`, `GET /api/v1/cases/{id}/revisions` | Configuration snapshots |
| `POST`, `GET /api/v1/proposals`, `GET …/{id}` | Proposals. Filter by `case_id`, `status`. |
| `POST /api/v1/proposals/{id}/validate` | Check a draft and submit it for review |
| `POST /api/v1/proposals/{id}/approve`, `…/reject` | Record a decision |
| `POST`, `GET /api/v1/executions`, `GET …/{id}` | Request one attempt. Filter by `case_id`, `proposal_id`, `status`. |
| `GET /api/v1/executions/{id}/plan` | What an authorisation would cover |
| `POST /api/v1/executions/{id}/authorise`, `…/reject` | Record a decision about the plan |
| `POST /api/v1/executions/{id}/queue`, `…/cancel` | Offer it to the worker, or withdraw it |
| `GET /api/v1/executions/{id}/events`, `/assessment`, `/artifacts` | Audit trail, assessment, evidence list |
| `GET /api/v1/runs`, `…/{id}` | Runs. Filter by `case_id`, `status`. |
| `GET /api/v1/runs/{id}/events`, `/assessment`, `/artifacts` | History, assessment, evidence list |
| `GET /api/v1/artifacts/{id}/content` | Download an evidence file after checking its hash |
| `POST /api/v1/comparisons` | Compare two runs, or explain why not |

No endpoint starts a solver, and none accepts commands, file paths or OpenFOAM text.
Queueing an execution offers it to `scripts/worker.sh`, which a person runs.

## Example

Create a project and a case. The template ID is the same in every installation.

```bash
api=http://127.0.0.1:8000/api/v1
post() { curl -sS -X POST "$api/$1" -H 'Content-Type: application/json' -d "$2"; }

post projects '{"name": "Wing section study"}'
post cases '{"project_id": "<project id>",
             "template_id": "80f75a09-61e8-5d98-a372-dd7cba6155a9",
             "name": "Section at 5 degrees"}'
```

Propose a configuration and validate it:

```bash
post proposals '{"case_id": "<case id>",
                 "original_request": "Section at five degrees, 30 metres per second",
                 "parameters": {"angle_of_attack": {"value": 5, "unit": "deg"},
                                "freestream_velocity": {"value": 30, "unit": "m/s"}}}'
post proposals/<proposal id>/validate '{}'
```

The response has the status `AWAITING_APPROVAL`, the `differences`, any warnings under
`validation`, and the complete `proposed_revision`. `original_request` is stored for the
record and is never interpreted.

After reviewing it, send back the `configuration_sha256` of the proposed revision. For
this configuration it is always the same:

```bash
post proposals/<proposal id>/approve '{
  "configuration_sha256": "113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d",
  "comment": "Matches the archived baseline"}'
```

Look at the archived 5° run, then compare it with 0°:

```bash
curl -sS $api/runs/a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5/assessment
post comparisons '{"reference_run_id": "35d712be-6eb8-5abb-ba9a-23f6bff55631",
                   "other_run_id": "a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5"}'
```

Shortened response:

```json
{
  "status": "compared",
  "reasons": [],
  "differences": {
    "cl": {
      "reference": 6.00465653565e-10,
      "other": 0.527213642142,
      "absolute_difference": 0.5272136415415343,
      "relative_difference": null,
      "relative_difference_note": "Not reported. The reference Cl is zero within 1e-05."
    }
  }
}
```

Using the failed run instead gives a withheld comparison:

```bash
post comparisons '{"reference_run_id": "bcb6cf97-0c6f-56b9-acaf-7103c28dfadd",
                   "other_run_id": "a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5"}'
```

Withheld is a normal answer with status 200, not an error. `reasons` says why.

## Executions

After approving a configuration, request an execution of it. The worker then prepares it:

```bash
post executions '{"proposal_id": "<proposal id>"}'
scripts/worker.sh prepare <execution id>
curl -sS $api/executions/<execution id>/plan
```

Read the plan. To authorise it, send back its hash. Then queue it and run the worker from a
terminal, where it asks for the typed approval:

```bash
post executions/<execution id>/authorise '{"plan_sha256": "<plan_sha256>"}'
post executions/<execution id>/queue '{}'
scripts/worker.sh run <execution id>
curl -sS $api/executions/<execution id>
```

`status` says how the attempt ended, `status_detail.code` why, and `run_id` links to the
recorded run. The run works like an archived one in every other endpoint. The
[demonstration](execution-demo.md) has the whole sequence with a stub solver, and
[Execution](execution.md) explains each state.

## Repeated requests

Any `POST` except comparisons accepts an `Idempotency-Key` header of 8 to 200 letters,
digits or `._:-`. Repeating the same request with the same key returns the first response
with `Idempotency-Replayed: true` and does nothing else. Using the key for a different
request gives a 409. A failed request does not use up its key.

## Who can write

Any website open in a browser can make it send a `POST` to localhost. The API therefore checks
every write before it reads the body. A write is any request other than `GET`, `HEAD`,
`OPTIONS` and the comparison, which stores nothing.

| The request has | It needs | Otherwise |
|---|---|---|
| Any headers | One `Host`, `localhost` or `127.0.0.1`, with a port from 1 to 65535 or none | 400 |
| An `Origin` | One value, `http://` with exactly the name and port in `Host`. `localhost` and `127.0.0.1` are different origins. | 403 |
| An `Origin` | `Sec-Fetch-Site`, if sent, is `same-origin` | 403 |
| An `Origin` | One `Content-Type`, `application/json`, with at most a UTF-8 charset, even without a body | 415 |
| `Sec-Fetch-…` headers but no `Origin` | Refused | 403 |

`X-Forwarded-…` and `Forwarded` are ignored. A refused request changes nothing, uses no
`Idempotency-Key` and gets no replay.

`curl`, scripts and other programs that send none of these browser headers work as before,
with or without an `Idempotency-Key`. A body has to be JSON. `validate` and `queue` take no
fields: send no body or `{}`. Anything else gets a 422 and is not ignored.

"Try it out" at `/docs` sends no `Content-Type` for `validate` and `queue`, so these two get a
415 there. Use the commands above.

This stops other websites. It is not authentication: any program on this computer can write.
[ADR 0002](adr/0002-workbench-workflow.md) has the reasons.

## Lists

Lists take `limit` (1 to 100, default 20) and `offset`, and return `items`, `total`,
`limit` and `offset`.

## Errors

Errors raised by the API have one format:

```json
{"error": {"code": "configuration_hash_mismatch", "message": "…", "details": []}}
```

| Status | Codes |
|---|---|
| 400 | `invalid_host`, for a write |
| 403 | `cross_origin_refused` |
| 404 | `not_found`, `not_assessed`, `plan_not_ready`, `evidence_unavailable`, `http_404` |
| 405 | `http_405` |
| 409 | `invalid_transition`, `configuration_hash_mismatch`, `configuration_outdated`, `configuration_damaged`, `duplicate_configuration`, `already_exists`, `idempotency_key_reused`, `configuration_not_approved`, `execution_exists`, `execution_in_progress`, `plan_hash_mismatch`, `plan_damaged`, `evidence_integrity`, `conflict` |
| 413 | `body_too_large`, above 64 KiB |
| 415 | `json_required` |
| 422 | `invalid_request`, `invalid_configuration`, `same_run` |
| 500, 503 | `internal_error`, `database_unavailable` |

A request with a host name other than `localhost` or `127.0.0.1` gets a plain-text 400.
