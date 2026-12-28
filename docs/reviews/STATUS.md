# M10 · Local engineering workbench

Updated 28 December 2026 (Sydney) by Codex. **Complete · PASS.**
[Final review](M10-final-review.md) records #30's independent round-three
verdict at `6fa87b6` (tree `0340fca`, matching `c2faf7c`). M10.3 through
M10.6 passed. No required correction remains. Integration belongs to
Haibin. M11 is ready for planning and has not started.

## M10.6 · Evidence and demonstration

| Task | Owner | State |
|---|---|---|
| #25 Convergence and withholding | UI implementer | Complete `e5eca44` |
| #26 Chromium and Docker | Integration tester | Complete `12f2f3a`, isolated and stub suites passed |
| #27 Captioned demonstration | Demo producer | Complete `1ede250`, [external recording](M10.6-review.md#demonstration) inspected by #29 |
| #28 Fresh start and limits | Documentation author | Complete `4231aef`, cleanup superseded by #31 |
| #29 Independent assessment | Independent reviewer | Initial FAIL at `6d6d5d7`, three findings closed by #30 recheck |
| #30 Integrated verification | Independent reviewer | FAIL at `27953b9` and `05cc108`, PASS at `6fa87b6` |
| #31 Corrections | Correction implementer | Two cycles through `272b12b` and `c2faf7c`, all six distinct findings closed |
| #32 Reviews and status | Codex | Complete, local handoff to Haibin |

### Decisions and blockers

- The [M10.6 review](M10.6-review.md) supersedes the hold. Each demo
  owns its resources. Cleanup checks database membership and plan hashes.
  New disposable stacks pin the database name. Playback requires every
  frame and zero drops. The whitespace check passes.
- The API alone decides comparisons. Stub results remain ineligible.
  Browser approvals do not replace terminal approval. No new CFD or
  physical validation. The rollout conditions below still apply.
- Haibin decides integration, rollout and whether to demonstrate one
  continuous stub attempt through personal approval. Post-prompt outcomes
  have separate fixture coverage. No release or M11 work authorised here.

### Verification

- #26 and #27 reported isolated Chromium 0 (388), outcomes 0 (149) and
  stub worker 0. #27 also reported demo, core, frontend and web 0.
- #29 independently checked the four original CSV hashes, seven demo
  checksums and 21 caption intervals and texts. Recorded Chromium exited
  1 without Docker access then 0 (194). Isolated Chromium exited 143 then
  0 (388). Core exited 1 without image access then 0 (112). Repository
  check 1 before staging then 0. Staged diff check 0.
- #30 round three independently verified dry cleanup, syntax and diffs
  (each 0). Core subset, isolated, demo and workflow each exited 1 at
  image lookup. No independent playback.
- #31 via #30 at `c2faf7c` reported core 0 (122), isolated 0 (388),
  recorded 0 (194), outcomes 0 (149), nested worker 0, demo 0 (33,
  2610 frames, zero drops), repository 0 and workflow 1 then 0 (324)
  unchanged. The Vite navigation failure remains unexplained.
- #32 at `6fa87b6` plus review edits · `scripts/test.sh` 1 at image lookup
  then 0 in Docker (122). Repository check 1 before tracking the new
  report then 0. Accepted tree and protected-path comparisons 0.
  Only review text changed after the core run.

## Prior milestone · M10.5 local workbench workflow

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

### Decisions and blockers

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

### Test summary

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
