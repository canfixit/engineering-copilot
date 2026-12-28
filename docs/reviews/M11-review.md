# M11 review · BLOCKED

## Executive summary

The offline assistant can transfer reviewed choices into a manual form and
explain recorded evidence. Independent review still found ways to quote a
contradictory comparison and misstate a withheld reason. Both correction
rounds are spent. Escalate to Haibin and hold acceptance and dependent
release claims. Passing the labelled set does not establish the complete
[ADR 0003](../adr/0003-advisory-copilot.md) safety and fidelity gates.

## Delivered boundary

At the [reviewed integration](v1-release-readiness.md), the deterministic
interpreter, template checks and projections live in
`frontend/src/copilot/` and `frontend/src/template.ts`. The optional panel
and `Proposals.tsx` keep transfer separate from saving a draft. The API
owns eligibility and differences. Configuration review, attempt, plan
authorisation, queue and terminal decision remain separate human steps.
No new route, launch authority or live provider. ADR 0003 accepts the
offline design only. Its implementation-pending introduction predates the code.

## Corrections and evidence

* At `c64f395`, #13 independently counted 144 labels including eight withheld
  and two compared pair responses. #7 had reported zero wrong in three passes.
  #13 F1–8 found contradictions, ownership and reason gaps, refresh drift,
  ambiguous bounds, incomplete moments, rounded spans and inherited fields.
* Round 1 (#16) froze failures at `834ff83`, tightened records, integer spans,
  grammar and template identity and rematched by value and unit. Reported
  230 labels × 3 clean, 28/28 guard removals detected. Core, web and both
  browser modes passed at `a04406e`. Workflow exited 1 on a density-default
  expectation. After the test used velocity, workflow and 750 frontend
  tests passed at `d284f8d`. #17 inspected the fixes and merge `3d73ecd`,
  then found fresh contradictions, ID replacement, reusable confirmation,
  incomplete moments, misleading reasons and weaknesses in scoring and traffic checks.
* Round 2 (#22) recorded 51 failing new evidence cases and one panel failure
  at `3988e87`. Explicit artifact fields, seven compatibility cross-checks,
  pressure and moment checks, reason matching, confirmation reset and
  `frontend/tests/data/copilot.rows.json` followed. At tree `7202027`
  frontend and workflow each exited 1 (forbidden word in a pattern and
  premature panel assertion). Broader patterns and a close wait landed in
  `80442fa`, tree `ae91df6`. #22 reports exits 0 for repository check,
  frontend (828 tests), workflow (nginx and Vite), recorded and isolated
  browser, web and core (122). Workflow took 496 s and isolated 316 s.
  All 293 v1 labels scored clean three times (20 supported, 33 unclear,
  27 adversarial, 34 faults, 179 evidence). 22/22 guard removals detected,
  mostly before final edits.
* #23 independently checked the original #17 F1–6 examples by inspection,
  counted labels and checked 282 frozen rows plus three explanations against
  fixtures. Same-author expectations remain a limitation. No independent
  runtime replay or retained browser inspection. The final code matches
  `772c297` and the integrated frontend byte for byte.

## Residual findings and decisions

These are static mutations of `frontend/tests/data/copilot.json` inputs,
not observed API output. A contradiction in loaded records must stop a
claim even if a healthy API would never supply it.

| #23 | Input and consequence in `frontend/src/copilot/facts.ts` | Required disposition |
|---|---|---|
| F1 blocker | archived0/archived5, clear `reference.artifacts.2.relative_path` or storage root. Lines 323 and 427 still count an available file. The API reader requires both fields. | Withhold performance on incomplete required metadata. |
| F2 major | Same pair, set other pressure integration absolute Cl difference to 1 with tolerance 0.00001 and agreement true. Lines 196 and 426 still allow agreement and coefficients. | Reject direct conflicts for single and paired records without recomputing results. |
| F3 major | archived0/synthetic, substitute “Evidence export is not allowed: baseline” after the reference prefix. Lines 339–342 infer a read failure. | Unknown wording must remain `other_reason`. |

Haibin must decide disposition of F1–3 before further work. No third
round here. F4–5 leave the visible unavailable reason unscored, duplicate
or unexpected mount requests insufficiently checked and asset, canary,
proxy refusal and visual coverage incomplete. #22 viewed 6 of 102 captures.
Retain independent traces for both widths, input modes and proxies, verify
fingerprints and one explicit draft through lost replies, and review narrow
overflow and template-read loss of form data. Check conservative refusals
and drift from API wording. A page double exercises timeout only.

Update user guidance before relying on this flow. The isolated server
OpenAI adapter with recording fake remains unbuilt. Any live use separately
needs Haibin's consent, retention, spend and network decisions, secret
isolation and a new ADR for integration. No such work or permission here.
