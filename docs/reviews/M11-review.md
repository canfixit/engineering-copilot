# M11 review · BLOCKED

## Executive summary

The offline assistant can transfer reviewed choices into a manual form and
explain recorded evidence. Two original rounds ended with three escalations.
One focused follow-up addressed the reported examples. Keep acceptance and dependent
release claims on hold. Passing the labelled set does not establish the complete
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
  runtime replay or retained browser inspection in #23. That frontend
  matches `772c297` and `70667f5` byte for byte.
* In the additional cycle #24 reported 39 failures among 54 new labels at
  `396ff03`. At `fea107f` (tree `f0518a5`) the 347 labels scored clean
  (20/33/27/34/233). Producer exits 0 for frontend (882), web, core,
  recorded and isolated browser, workflow and repository checks.

## Independent replay of #23 F1–3

The [#26 replay](v1-release-readiness.md) called `pairViews` and `runViews`
directly with fresh clones of recorded fixtures from `frontend/tests/api.ts`.
It checked exact unavailable text and absence of facts independently of the
label scorer. The archived pair was archived0/archived5. The withheld pair
was archived0/synthetic with the original reference prefix retained.
On both trees the unchanged pair quoted the recorded Cl and Cd, the
single assessment said Yes and both known “location” messages retained
`evidence_not_readable`. The original run exited 1 with six failures and
three passing controls. The filter also selected 35 passing tests in
`review.test.tsx`. The combined run exited 0 with all 44 passing.
The exact response for both F1 and both F2 cases was `unavailable` with
“The records are incomplete or contradict each other, so nothing is said
about them.” No facts accompanied it.

| #23 | Red on `70667f5` | Green on `4bd36be` |
|---|---|---|
| F1 blocker | Set only `reference.artifacts.2.relative_path` or `storage_root` to null. Available wall data still let both coefficients through. | Both unavailable. `facts.ts:438` checks every available required file as in `results.py:58–76`. |
| F2 major | Set only other pressure `absolute_difference.Cl` to 1 with tolerance 0.00001 and agreement true. Pair exposed Cl and Cd, single assessment said Yes. | Both unavailable. `facts.ts:189` checks both reported errors against the stated strict tolerance without recalculating. |
| F3 major | Replace first reason with “Evidence export is not allowed: baseline” or use `baseline/data/wall-0.csv`. Both yielded `evidence_not_readable`. | Both withheld as `other_reason`. `facts.ts:348–351` recognises storage adapter wording. |

## Remaining decisions for Haibin

#24 F4–6 remain separate. By inspection a single evidence view can still
quote Available for the pathless file. It makes no performance claim.
Actual difference and tolerance provenance belong in the API. For example,
error 1 and stated tolerance 10 can agree internally. Keep engineering
limits out of the browser. The isolation test now strips “location is not”
before scanning. Both production occurrences are literal reason patterns.
This is a lexical check only. The new contradictions have no browser replay.

#23 F4–5 leave the visible unavailable reason unscored by the general suite, duplicate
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
