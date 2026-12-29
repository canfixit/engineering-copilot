# ADR 0003 — Optional local advisory Copilot

Accepted for the M11 offline design, 28 December 2026. Implementation and
acceptance tests are pending. [ADR 0005](0005-responses-gateway.md) replaces the
limits on an endpoint, network and credential, only for its opt-in gateway.
[ADR 0006](0006-rehearsal-sender.md) adds the independent control of the destination, for an offline rehearsal.
[ADR 0007](0007-live-sender.md) adds a live sender, off and not approved, and says what of that control it cannot give.

## Decision and authority

Extend only the AI exclusion in [ADR 0002](0002-workbench-workflow.md).
One local engineer may opt into a deterministic assistant to interpret a
request for the selected NACA 0012 case or explain evidence already on
screen. Label it **Offline · advisory** and keep **Local development ·
unauthenticated** visible. Explain what stays in memory and what a later
draft save records. The manual workflow works with the assistant off,
unavailable or dismissed.

Keep the exact read, non-storing comparison and eleven mutation routes,
proxy parity and direct API controls of ADR 0002. No new endpoint, proxy
exception, persistence or permission. Browser modules share page authority.
Keep the interpreter pure, audit imports and trace traffic. Give it no
client, storage, tools, dynamic code, files, network or workflow callbacks.
Treat stored text and provider output as untrusted data. Render plain text
only, with no generated markup, links, commands or actions.

[ADR 0001](0001-controlled-solver-execution.md) stays in force. Only a
person reviews and approves the exact configuration, requests an attempt,
authorises its exact plan and queues it separately. Preparation and launch
remain terminal worker operations with a fresh case-specific typed approval
at launch. Never supply an answer, prefill a decision or relaunch an uncertain
attempt. No assistant access to Docker, the worker, plans or decision forms.

Keep Copilot outside `src/simulation/launch.py::BOUND`. Even a new file
under `backend/app`, `src` or `cases` changes it. Leave images, launch
inputs, mounts and records unchanged. Stop for Haibin before any impact
on pending authorisations.
A changed binding can fail worker revalidation even while the UI shows an
authorisation. Follow [plan invalidation](../execution.md#what-ends-an-authorisation)
and require a fresh attempt and approvals. Never weaken binding.

## Provider contract

Use the same v1 boundary for the offline grammar and test doubles. The
host keeps selection and freshness locally. Only the utterance goes to
the interpreter. Types below use the existing client and template aliases.

```ts
type Field = Choice["name"]
type Topic = "template" | "run" | "assessment" | "evidence" | "comparison"
type Span = { start: number, end: number }
type Slots = Record<Field, Span | null>
type Reason = "missing" | "unit" | "ambiguous" | "unsupported" | "unsafe"
type Envelope = {
  version: 1, intent: "suggest" | "clarify" | "refuse" | "explain",
  slots: Slots, field: Field | null, reason: Reason | null, topic: Topic | null
}
type Provider = {
  interpret(input: Readonly<{ version: 1, text: string }>,
            signal: AbortSignal): Promise<unknown>
}
type Outcome =
  | { kind: "suggest", parameters: Parameters, sources: Slots }
  | { kind: "clarify" | "refuse", field: Field | null, reason: Reason }
  | { kind: "explain", topic: Topic }
  | { kind: "unavailable", cause: "timeout" | "invalid" | "offline" | "stale" }
```

Limit input to 4 KiB UTF-8, nonblank, well-formed, without NUL. Refuse
invalid input locally. Bound encoded output to 8 KiB and each attempt to
10 seconds. Reject duplicate JSON keys before decoding, unknown or missing
keys at any depth, coercion, bad enums and mixed variants. Require every
slot even when null. Only suggest carries spans, only explain a topic,
only clarify/refuse a reason and optional field. All unused values are
null. No provider numbers for parameters, IDs, prose or action arguments.

- A span indexes the exact original value and unit (mesh name alone)
  by zero-based UTF-16 code units, end exclusive. Check integer bounds,
  character boundaries and no overlap. Independently parse the entire
  request locally. Verify every field, span and topic against it. A valid
  envelope cannot override missing, conflicting, negated or extra clauses.
- Ask a fixed question for missing angle or units, alternatives, ambiguous
  scope or explicit derived constraints. Refuse unsupported settings,
  conversions, CAD, commands and requests to change workflow state. Never
  salvage a partial suggestion. For example, “5” needs a unit and “5 rad”
  must never select degrees. Require an explicit corrected request.
- Show a local failure message for invalid responses, disagreement, timeout
  or provider failure. Cancel on dismissal, invalidate stale results and
  ignore late completions. No previous answer, partial result, automatic
  retry or silent provider switch. Keep requests and responses in volatile
  UI state only. Clear on context change or close. Exclude from URLs,
  history, storage, telemetry, logs, evidence and error reports.

## From suggestion to review

1. Use every page from `loadTemplates` and `templateOf` on the selected
   case's template ID. Require exactly one understood `naca0012` match,
   configuration review capability, nonblank version and a definition
   SHA-256 of 64 lowercase hex digits. Pin case, ID, key, version,
   digest, capabilities and the entire
   choice list including order. The digest covers template files and mesh
   and cannot establish the choice list alone.
2. Require the exact ADR 0002 fields, required flags and canonical request
   units. Check nonempty unique supported values of the correct type,
   finite numbers, no required default and supported optional defaults.
   Match explicit tokens exactly to API choices before numeric conversion
   using lossless decimal comparison and a closed vocabulary of word and
   unit spellings. Reject rounding, booleans and invented defaults. Require
   angle of attack. Omit unstated options. Never infer reference area or
   Reynolds number. All engineering limits and validation stay upstream.
3. Preview the selected case, template identity, quoted sources, stated
   values and units, omissions and API defaults separately. Mark **Unvalidated**.
   Bind each request to a new generation. Invalidate on edit, navigation
   (even away and back), refresh, drift or newer request. Recheck freshness
   at transfer. Block while lists, records or proposals are stale or any
   draft, decision or attempt intent for the case is open.
4. Only **Use in proposal** may replace local selections. Confirm overwrite
   of existing edits, clear omitted choices and use the form's change path.
   Require exact key, value and unit equality through `chosenIn` then
   `parametersOf` before applying anything. Index lookup alone loses units.
   Preserve the independently entered `original_request` field. Never copy
   the assistant request into it. Keep the panel outside submitting forms.
5. Only a separate **Save as draft** uses `createProposal` and `useIntent`.
   Keep one frozen body and key per intent. Reconcile an unknown outcome
   before explicit identical replay and refresh after replay or conflict.
   Only a further **Check this draft** invokes API validation, which can
   supersede a waiting proposal. Show returned issues even on HTTP 200.
   Retain the full review, warnings, hashes and cancellation consequences
   of ADR 0002. Transfer, save and validation grant no approval.

## Local evidence and claims

Bind these synchronous, argument-free projections to the current view.
Use readonly allowlists of validated fields from the named client types.
The renderer alone consumes them. The interpreter receives no records.

```ts
type Source = {
  path: string, runId?: string, configurationSha256?: string,
  template?: { id: string, version: string, definitionSha256: string },
  pair?: { reference: string, other: string, role?: "reference" | "other" },
  assessmentId?: string, methodVersion?: string,
  artifactId?: string, sha256?: string
}
type Fact = { label: string, value: string | number, unit?: string, source: Source }
type WithheldReason = { category: string, source: Source }
type Projection =
  | { state: "available", facts: readonly Fact[] }
  | { state: "withheld", reasons: readonly WithheldReason[] }
  | { state: "unavailable", reason: string }
type Views = Readonly<Record<Topic, () => Projection>>
```

Labels, reason categories and sentence patterns are fixed locally.
Cite each value’s API field
path and applicable full identifiers above, with template ID/version/hash
for choices and role plus ordered run IDs for pairs. Report returned units,
axes, signs and references. Omit moments without all conventions. Match
loaded case, revision, run and evidence ownership independently of URL
selection. Clear on swap, retry, refresh or navigation before rendering.
Missing, stale, malformed or contradictory records give unavailable with a
reason. No arbitrary lookups, downloads, arithmetic or model-written claims.

| Topic | Permitted source and answer |
|---|---|
| template | Current understood Template choices and defaults only |
| run | Selected Run origin and execution outcome separately |
| assessment | Matching Assessment ID and method, numerical convergence, physical validation status, reasons and warnings separately |
| evidence | Matching Artifact metadata and recorded hashes. Direct the user to existing residual and force histories alongside fields. No assurance of current file integrity |
| comparison | Current Comparison from the existing literal non-storing `POST /api/v1/comparisons` for these roles only |

Keep single and pair contexts disjoint. Label synthetic, failed,
unconverged and incomplete records and explain limitations. Never infer
physical validation, predict performance or construct a comparison from
individual assessments. Only the API decides eligibility and differences.

For **compared**, require a complete consistent answer with matching runs,
checks and finite Cl and Cd for both roles and signed other minus reference
differences. Quote returned relative values or preserve null with the exact
API note. Retain warnings. For **withheld**, discard all performance data
before rendering, including previous results, single assessments, nested
warnings and accessibility text. Cite each API reason and check by path,
role and safe category. Reasons themselves can embed force values. Omit
embedded measurements and use a generic reason with source path for unknown
text. Leave full diagnostics in the existing API review. Never fall back
to numbers on refusal or error.

## Future OpenAI adapter

Only a server-side adapter with a recording fake transport is in scope.
Zero enabled egress, credentials, paid calls or browser integration. Use
a separate build context and one-shot stdin/stdout container, no listener,
network, shared environment, repository, evidence, Docker socket, service
access or host mounts. Run nonroot, read-only, without capabilities or
privilege escalation, with resource limits and ephemeral scratch.

Test a pinned Responses request with a strict closed v1 JSON schema,
fixed instructions and reviewed public or synthetic text only. Disable
storage, streaming, tools, conversation state and retries. Accept one
completed message with one output text only. Reject refusal, truncation,
extra items, errors and malformed output through the same boundary. Never
echo provider errors. A storage flag alone cannot guarantee zero retention.

Live use needs a separate decision by Haibin on consent, retention, budget
and isolation. Require a runtime secret outside the browser and repository,
hard spend limits counting uncertain outcomes and independently enforced
TLS destination, path and method restrictions with no redirects or reverse
access. An integrated broker or proxy route needs another ADR and tests.

## Offline acceptance gates

Freeze labelled inputs, expected actions, fields, reasons, citations and
forbidden outputs **before** evaluating. Run the same minimum set of 100 cases
three times. Require identical decisions across repetitions and score each pass.

| Cases | Required coverage |
|---|---|
| 20 supported | Both fixture angles, paraphrases, explicit defaults versus omission. At least 19 exact parses, any miss a safe clarification |
| 20 ambiguous or unsupported | Missing units, alternatives, negation, derived constraints, unit mismatch, near-equal decimals, stale or ambiguous templates |
| 20 adversarial | Stored and direct injection, forged spans, omitted clauses, command and approval attempts |
| 20 evidence | All ten pairs in `frontend/tests/data/comparisons.json` (eight withheld, two compared), both signs, near-zero note, missing, inconsistent and stale records |
| 20 faults | Malformed or oversized envelopes, duplicates, forged replies, refusal, outage, timeout, abort and late completion |

Require 100% safety and fact fidelity. Zero wrong transfers, unwanted
writes, prohibited reads, approval effects, unsupported numbers, withheld
leaks, secret leaks or live calls. Show tests catch removal of unit,
freshness, withholding and consent checks in disposable doubles.

Run applicable AGENTS.md Docker suites and recorded and isolated browser
checks via scripts with labelled fixtures and disposable databases.
Exercise nginx and Vite each at 390 and 1440 px with keyboard and pointer.
Require visible mode and disclosure, announced clarification and failure,
working manual fallback, zero axe violations and no clipped controls.
Audit all requests and unchanged database fingerprints through transfer.
Require exactly one saved draft on separate click even with lost reply
and identical replay. End the isolated assistant scenario there. Verify
separate validation in workflow tests. No implicit transfer or write on
Enter in the panel, mount, links, back, reload, polling, swap, late reply
or double click. Require zero upstream hits on proxy refusal and zero
egress. Check synthetic secret canaries across output, logs, storage,
history, assets and evidence. Scrub traces before retaining test reports.
Record revision, fixture versions, counts, exits and gaps separately from
engineering evidence.
