# M10.5 · Local workbench workflow

Updated 28 December 2026 (Sydney). Codex maintains this record from task handoffs.

**Complete · PASS.** [Independent review and acceptance](M10.5-review.md)
closed round three at `25ad72d` (tree `5ea9c1f`). No outstanding correction
blocks M10.6. The milestone started at `47c006d` after
[M10.4 passed](M10.4-review.md) at `2a68981`.

| Task | Owner | State |
|---|---|---|
| #15 Boundary and initial status | Codex | Complete |
| #16 Direct API protection | Claude | Complete, bound impact accepted by Haibin |
| #17 nginx and Vite | Claude | Complete, parity corrections verified |
| #18 Client, projects, cases and drafts | Claude | Complete |
| #19 Configuration review | Claude | Complete, incomplete results refused |
| #20 Execution review and handoff | Claude | Complete through terminal gate |
| #21 Disposable Chromium integration | Claude | Complete |
| #22 Independent review | Independent reviewer | Failed at `447c81b` and `45ed88a`, passed at `25ad72d` |
| #23 Corrections and repeated acceptance | Claude | Both rounds verified |
| #24 Acceptance record and status | Codex | Complete |

## Decisions and blockers

[ADR 0002](../adr/0002-workbench-workflow.md) permits 11 same-origin JSON
mutations through both proxies. Direct writes have their own guard.
Comparison remains separate and non-storing. Local labels are unauthenticated.
[ADR 0001](../adr/0001-controlled-solver-execution.md) keeps configuration
approval, exact-plan authorisation, queueing and typed terminal approval
separate. Only the worker can launch. Never relaunch an uncertain attempt.

**Rollout remains conditional.** Rebuild and restart the guarded API and web
before enabling writes. Pending state is unknown. Plans prepared before
the bound API change require fresh attempts and approvals. Stop for Haibin
before further bound changes affecting pending authorisations.

## Test summary

- #15 at `47c006d` plus docs · ancestry checks 0, `scripts/test.sh` 1 without
  image access then 0 (110), staged diff check 0.
- #22 independently checked source, screenshots, protected paths, syntax
  and size. Web and frontend each exited 1 before tests without a Docker socket.
- [Reviewed Docker results](M10.5-review.md#verification-and-limits) ·
  #16 stub worker 0, #21 backend and generated types 0, #23 app 0.
  Final workflow at `11c9cf2` exited 0 with 153 checks per proxy and 17 host
  passes. Core, frontend, web and comparison browser suites each reported 0.
  Only the guide and four screenshots changed before independent review.
- The additional container comparison was inconclusive. Use a quiet host
  for a fresh comparison. Chromium stopped at the unanswered prompt.
  Later states have synthetic coverage only in the UI. Live proof would
  require Haibin. No real solver or new engineering evidence.
- #24 at `25ad72d` plus review edits · `scripts/test.sh` exited 1 without
  image access then 0 in Docker (112 tests in 91.954 s). Staged diff check
  passed. Only review documentation changed.
