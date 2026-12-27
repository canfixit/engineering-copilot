# ADR 0002 — Local workbench workflow

Accepted for M10.5, 27 December 2026. This decision defines the implementation
contract. At [the M10.4 baseline](../reviews/M10.4-review.md) the proxies still
refuse every mutation. Keep that default until the controls below pass.

## Why allow writes?

One engineer should be able to propose a supported case, inspect exactly what
would change and record separate decisions about the configuration and one
attempt. M8 and M9 already implement those transactions. A general write proxy
would expose future operations by accident. A second workflow in the browser
would let validation, decisions and audit history diverge from PostgreSQL.

Use the existing API and its role checks. Keep [ADR 0001](0001-controlled-solver-execution.md)
in force. The workbench can offer an attempt to the worker. Neither the browser
nor API can prepare, claim, launch, interrupt, recover or record a solver result.
No Docker access, shell, arbitrary files, free-form input to the solver or AI.

Display **Local development · unauthenticated** next to decisions and in history.
`get_reviewer` supplies a configured label. Show the returned reviewer and
`identity_kind: local_development`, never ask for a reviewer or imply identity
verification. Any local program can act as this user. Bind published ports to
127.0.0.1 only. No remote or multi-user use.

## Proxy allowlist

Apply the same rules in `frontend/nginx.conf` and `frontend/vite.config.ts`.
Keep GET and HEAD under `/api/v1/` and at `/health/ready` for reads. Keep the
separate, non-storing **POST /api/v1/comparisons** with JSON
`{reference_run_id, other_run_id}` in that order of roles. Preserve originless
comparison clients. Only the API determines eligibility and differences.

The table is exhaustive for **mutations**. Prefix each target with literal
`/api/v1`. Use uppercase POST only. Replace `P` with a proposal ID and `E` with
an execution ID. Each is one whole segment matching
`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}` exactly, as in
`scripts/common.sh`. Use canonical returned UUIDs in JSON too. Fields followed
by ? may be omitted or null. Each body is one JSON object.

| Raw target suffix | Body fields | Success |
|---|---|---|
| `/projects` | name, description? | 201 ProjectOut |
| `/cases` | project_id, template_id, name, description? | 201 CaseOut |
| `/proposals` | case_id, parameters, original_request? | 201 ProposalOut |
| `/proposals/P/validate` | `{}` | 200 ProposalOut |
| `/proposals/P/approve` | configuration_sha256, comment? | 200 ProposalOut |
| `/proposals/P/reject` | configuration_sha256, comment? | 200 ProposalOut |
| `/executions` | proposal_id | 201 ExecutionOut |
| `/executions/E/authorise` | plan_sha256, comment? | 200 ExecutionOut |
| `/executions/E/reject` | plan_sha256, comment? | 200 ExecutionOut |
| `/executions/E/queue` | `{}` | 200 ExecutionOut |
| `/executions/E/cancel` | comment? (empty object allowed) | 200 ExecutionOut |

For **every** POST including comparison, match the entire original origin-form
target before decoding, normalising, rewriting or redirecting. Check nginx
`$request` and Node's original method and URL, never just a resolved pathname.
Refuse queries (even bare `?`), fragments, suffixes, percent escapes, dot
segments, alternate case, backslashes, doubled or trailing slashes, absolute
URLs and noncanonical IDs. Default deny all other methods and targets at the
proxy, including OPTIONS, method overrides, standalone revision creation,
import, worker and launch routes. No upstream request on boundary refusal.

## Browser and direct API controls

1. Check one original Host before any replacement. Allow only localhost or
   127.0.0.1 (ASCII case-insensitive hostname) with optional valid decimal port
   1–65535. Refuse missing, duplicate, malformed or foreign authorities.
2. For mutations through either proxy require one Origin matching the actual
   HTTP scheme, original hostname and effective port (default 80). The two
   hostnames are distinct. Reject absent, null, multiple, malformed or
   mismatched origins, including another local port. If Sec-Fetch-Site appears,
   require a single `same-origin`. Ignore forwarded headers for trust decisions.
   Keep CORS disabled. Use same-origin relative fetch, no credentials,
   redirects or automatic retries.
3. Require one Content-Type of `application/json` (case-insensitive, optional
   UTF-8 charset only) on proxied mutations, **including validate and queue**.
   Refuse missing, duplicated, combined or simple form/text types before
   forwarding. The API enforces the 64 KiB limit and validates JSON and
   fields. A media type check cannot validate the payload.
4. Keep the validated original Host and Origin together upstream for mutations
   so the API can repeat the check. Keep the existing localhost Host rewrite
   for reads and comparison. Do not trust client-supplied proxy markers.
5. Independently guard the published API before any mutation, including
   `POST /api/v1/cases/{case_id}/revisions` and every spelling the framework
   routes. Apply the same Host check. With Origin present require the same
   match against the incoming Host, Fetch Metadata check and JSON policy.
   Refuse browser fetch metadata without Origin on writes. Without Origin
   or browser metadata preserve local nonbrowser calls, including curl,
   walkthrough and worker clients without idempotency headers. Require JSON
   for bodies. Validate and queue declare **no body** in FastAPI. Preserve
   direct zero-byte calls with absent or JSON Content-Type and documented
   JSON `{}` calls. Reject nonempty objects on these two actions. Cancel
   takes a required JSON body. Keep comparison outside mutation handling.

Host checks stop foreign DNS names. CORS alone cannot stop a simple POST from
changing state. At `47c006d` the API has TrustedHost and BodyLimit but no
general Origin guard, and bodyless routes ignore bodies. Proxy changes cannot
close that direct path. **Gate rollout on direct protection and tests.** Before
editing bound code, check [plan impact](../execution.md#what-ends-an-authorisation).
`backend/app` and `compose.yaml` are bound, as are `src`, `cases` and the four
scripts in `src/simulation/launch.py::BOUND`. Stop for Haibin before a change
affecting pending authorisations. Never weaken the binding or inspect a
personal database to clear this gate.

## Forms, review and handoff

- Load all pages of `GET /api/v1/templates` and match the case's template_id.
  Use TemplateOut key, version, definition_sha256, capabilities and parameters
  (required, supported, default, unit). Refuse missing or ambiguous definitions.
  Migration publishes `domain/configuration.py::template_definition` from
  `src/`. There is no active-version flag or generic schema for arbitrary
  templates. Limit forms to the understood NACA 0012 template. Never assume
  the first row, a fixed UUID, units, options or engineering defaults.
- Follow `backend/app/schemas/requests.py`. Names are nonblank up to 200
  characters, free text up to 5000, no NUL or unknown fields. Store
  original_request only as text. Parameters require angle_of_attack as
  `{value, unit}` with a finite JSON number. Optional freestream_velocity,
  density, kinematic_viscosity, chord and span use the same shape. Mesh is a
  supported string. Omit unset options. Leave reference_area and
  reynolds_number to the API (optional consistency checks only).
- A draft is unvalidated. Explain before validation that success may supersede
  another waiting proposal. Show INVALID issues even on HTTP 200. For
  AWAITING_APPROVAL show base and proposed revisions, parameters, defaults,
  derived values, differences, warnings, classification and rendered input
  hashes. Approval supersedes the previous approval and cancels cancellable
  attempts for that case. Warn before confirming. Approve or reject using
  exactly `proposed_revision.configuration_sha256`. Approval covers only
  that configuration. Correct invalid or obsolete proposals with a new draft.
- Request one attempt for the current APPROVED proposal. Follow PREPARING
  via GET execution and ordered events. A person runs
  `scripts/worker.sh prepare <execution-id>` at the terminal. It makes the
  mesh and plan. Treat `plan_not_ready` as missing, never infer a plan.
  In AWAITING_EXECUTION_APPROVAL fetch `/executions/E/plan` under the API
  prefix. Show the full plan including configuration, files, manifest, mesh,
  quality, solver, image, command, limits, code, origin and still_required.
  Match execution ID, configuration and PlanOut.plan_sha256 to the selected
  execution. Authorise or reject with that exact plan_sha256.
- Display all 64 lowercase hex digits of the reviewed digest. Require a
  deliberate confirmation per decision bound to the displayed ID, action
  and digest. Never compute, edit, silently substitute or carry forward a
  hash. On change or conflict discard confirmation and require fresh review.
  Queue separately from AUTHORISED only. Cancel only from PREPARING,
  AWAITING_EXECUTION_APPROVAL, AUTHORISED or QUEUED. The API arbitrates races.
- QUEUED waits for a person to invoke `scripts/worker.sh run <execution-id>`
  and review and type the exact case phrase at the terminal. Never provide
  an automated answer. Worker-held attempts require terminal intervention.
  Follow status_detail, events and linked run_id. Keep origin, outcome,
  numerical convergence and physical validation separate. Synthetic results
  remain ineligible. For uncertain launch follow [recovery](../execution.md#failure-and-recovery)
  via terminal `scripts/worker.sh recover`. Never relaunch. A later attempt
  needs a new execution, plan, authorisation, queue and typed approval.

## Shared frontend contracts and lost responses

Extend `frontend/src/api/client.ts` using generated `schema.d.ts` request and
response aliases. Export named operations per table row, no public arbitrary
URL writer. Use `(id, AbortSignal) => Promise<T>` loaders with `useResource`,
including paginated proposals by case, executions by proposal and events by
execution. Validate nested dictionary shapes and returned IDs at runtime.
Keep `selection.ts` Inspect and Compare bookmarks intact. Share case, proposal
and execution IDs in the workflow view, clear descendants on parent change
and route recorded runs to `select(caseId, runId)`. No writes from links,
mount, refresh, back navigation or polling.

Pass `{key: string, signal: AbortSignal}` alongside each typed mutation's
target and body. Generate one random UUID as Idempotency-Key per user intent
(API allows 8–200 characters from `[A-Za-z0-9._:-]`). Freeze request and key
together. Disable duplicate and conflicting actions while pending. Aborting
does not undo a commit. On timeout, disconnect, gateway error or unusable
success response show outcome unknown. Reconcile via GET lists, detail and
events. Only explicitly retry the identical HTTP request with its original
key. If lost after reload, inspect records first, never resubmit blindly.

`services/transactions.py::mutate` reserves keys globally in the transaction.
Same operation, target and parsed payload replay the first response
(`Idempotency-Replayed: true`), potentially stale. Rollback releases the key.
Changed reuse gives 409 `idempotency_key_reused`. Surface ApiError code,
message and details. Refresh affected records via RefreshContext after success,
replay or conflict. Gate actions until fresh reads settle, even for the same ID
where useResource can retain old data. Ignore late results after navigation.

## Acceptance evidence

Use repository Docker scripts only, unique Compose projects, temporary env
files, loopback ephemeral ports, isolated volumes and fresh evidence. Clean
up only those resources. No personal database, real solver or automated
human prompt. Use labelled synthetic fixtures for prepared plans and outcomes.

- Extend `scripts/test-web.sh` with both recording upstreams and disposable
  live API checks. Exercise every row, ID/path variants, Host, Origin,
  Fetch Metadata, media types and duplicate headers. Verify exact forwarding,
  zero upstream traffic for proxy refusals and unchanged database contents
  for denials and comparisons. Test direct requests separately, including
  bodyless cross-origin attacks and legitimate originless calls.
- Cover invalid, superseded, wrong-hash, duplicate, uncertain, stale and
  worker-held cases. Audit the full browser request history across navigation
  in both modes. Retain M10.4 comparison and evidence regressions. Run
  applicable AGENTS.md suites and generated type checks. Record revisions,
  exits and fixture limits separately from engineering evidence.
