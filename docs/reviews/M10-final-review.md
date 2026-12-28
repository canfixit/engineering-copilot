# M10 final review · Local engineering workbench

28 December 2026 (Sydney) · Codex #32 · [Status](STATUS.md)

## Executive summary

**PASS.** Independent review #30 accepted the integrated workbench in round
three. An engineer can inspect recorded evidence, compare eligible runs,
review an exact configuration and offer a separately authorised attempt
to a terminal worker. The browser stops at that boundary. The demonstration
shows archived OpenFOAM results and a clearly labelled stub.

No required correction remains. Final Docker passes are delivery-team
evidence. Independent reviewers checked the source and earlier browser
behaviour, with limited Docker access at final verification. No one
demonstrated one browser-created attempt continuously through a person's
typed approval to completion. Numerical convergence and agreement with
the archive leave physical accuracy unresolved.

**Recommend M11 planning after Haibin reviews the local integration.**
Haibin decides whether to integrate, roll out guarded writes or request
a continuous stub demonstration. M11 has not started.

## Accepted source

| Boundary | Commit | Git tree |
|---|---|---|
| M10.5 acceptance by #22 | `25ad72d48e1096df9590fb4b860217e9d882dc30` | `5ea9c1f8507a6ab9eea4caa26e48fbdf34aa873c` |
| Final correction by #31 | `c2faf7c8ebe7f42945486adaa5da317e8ee2a161` | `0340fcaafdcdbb49c39f9966926e42474397fa67` |
| Integrated PASS by #30 | `6fa87b691a127e3968c5c5515a32172835e6a19b` | `0340fcaafdcdbb49c39f9966926e42474397fa67` |

#32 started at the clean integrated commit. The review records follow it.
Only `backend/app` changed within [BOUND](../../src/simulation/launch.py)
since the M10.4 record `47c006d`. That content matches `9f2bd9c`.
All bound files, backend and proxy rules match M10.5 acceptance.
The UI source matches the filmed revision `1ede250`. Engineering criteria,
baseline, tracked evidence and applied migrations remain unchanged.

## Architecture and authority

1. The local workbench displays API data, evidence files and returned
   provenance. It keeps origin, execution, numerical convergence and
   physical validation separate. PostgreSQL holds the workflow history.
   The API alone checks comparison eligibility and calculates differences.
2. [ADR 0002](../adr/0002-workbench-workflow.md) limits nginx and Vite to
   reads, literal non-storing `POST /api/v1/comparisons` and 11 listed
   workflow POSTs. Both check raw targets, canonical IDs, original Host,
   same origin and JSON. The API guards direct writes independently.
   Local nonbrowser clients remain supported. **Local development ·
   unauthenticated** means a local program can act as the configured reviewer.
3. The browser uses the known template, reviewed hashes and one idempotency
   key per intent. Uncertain replies require reconciliation. Configuration
   approval, terminal preparation, authorisation of one plan and queueing
   are separate. [ADR 0001](../adr/0001-controlled-solver-execution.md)
   reserves launch for the host worker through the existing launcher.
   Each run requires human approval at the terminal for those exact inputs.
   Neither API nor browser gains Docker or solver access.

## Milestones and handoffs

The starting read-only proxy, run views and tests through `cae44c3` are
inherited. Counts below are correction cycles between independent verdicts.
The detailed records identify individual assignments, source commits,
negative cases and earlier failed test attempts.

| Milestone | Delivery and independent decision | Corrections |
|---|---|---|
| M10.3 charts and figures | #1–4 reviewed science, interaction, safeguards and tests at `339fe1e`. #6 corrected gaps, controls and evidence display. #5 passed `de1bf52` in round two. | 1 cycle, 8 findings closed |
| [M10.4 comparison](M10.4-review.md) | #7–11 connected ordered selection, paired charts and fields to the API. #13 corrected isolation, audit, layout and documentation. #12 passed `2a68981` in round two. #14 recorded the gate at `47c006d`. | 1 cycle, 5 findings closed |
| [M10.5 decisions](M10.5-review.md) | #15 defined the boundary. #16–21 implemented and exercised guarded writes, review and handoff. #23 corrected both failed rounds. #22 passed round three. #24 recorded acceptance at `c174a6c`. | 2 cycles, 10 original and 4 second-round findings closed, including follow-up on incomplete validation |
| [M10.6 evidence and demo](M10.6-review.md) | #25–28 delivered chart improvements, browser coverage, film and guides. #29 held sign-off. #30 reproduced those three findings among five, then found one further issue. #31 fixed both rounds. #30 passed round three. #32 closes the local record. | 2 cycles, 3 major and 3 minor findings closed |

## What the evidence supports

The archive and recorded M9 pair agree for 5° minus 0°. The API returns
ΔCl +0.5272136415 and ΔCd +0.0028300913 (+32.14%). Near-zero reference
lift makes relative lift unavailable. Histories show residuals and forces
with the assessed final window. The archive has pressure, speed and vector
images. M9 lacks fields and receives no substitutes. The failed archive
pair displays all 11 reasons in both orders and withholds the comparison.
Synthetic results remain ineligible even if completed and converged.

At the 5° suction peak, y+ about 3.36 is below the wall-function warning
threshold of 30. The effect on forces is unknown. Mesh and domain
independence and comparison to matched experimental data remain open.
No new CFD or physical validation was performed.

**Local film.** In the sibling directory `engineering-copilot-demo/`, open
`workbench-demo-20261227T224151Z-3212161/workbench-demo.webm`.
The [inspection and checksum](M10.6-review.md#demonstration) identify
#27's original, external to Git. The [21-scene transcript](../workbench-demo.md#storyboard-and-transcript)
covers 174 silent seconds. The archive gives way to a yellow stub at 1:29.
At 2:30 the worker refuses without a terminal. Waiting time is edited out.
The film ends with archived provenance. It provides no solver timing or
proof of a newly completed run.

## Verification by source

**Independent observations.** #5 and #12 inspected evidence and corrections.
#22 checked the workflow and screenshots. Its web and frontend scripts
each exited 1 before tests without Docker. At `6d6d5d7`, #29 verified
four original M9 CSV hashes, seven film manifest entries and all captions.
Recorded browser exited 1 then 0 (194), isolated 143 then 0 (388), core
1 then 0 (112). The isolated interruption remains unexplained.
#30's [round-by-round checks](M10.6-review.md#independent-integrated-checks-by-30)
include six successful dry cleanup queries. At `6fa87b6` syntax, diff and
dry capture exited 0. Core subset, isolated, demo and workflow each
exited 1 at image lookup. #30 did not replay the film.

**Reviewed delivery results.** Each exit belongs to the named build.
Commands are under `scripts/`. The [M10.5 test record](M10.5-review.md#verification-and-limits)
and [M10.6 results](M10.6-review.md#docker-results-reported-by-31-through-30)
give the scope and retry history.

| Source | Individual exits |
|---|---|
| #6 via #5, `1b51897` matching `de1bf52` | `test.sh` 0 (109), `test-frontend.sh` 0 (109), `test-web.sh` 0 (16) |
| #13 via #12, M10.4 corrected build `c648526` | `test-browser.sh` 0 (75), `test-browser.sh live` 0 (172, historical), `test.sh` 0 (110), `test-frontend.sh` 0 (192), `test-web.sh` 0 (33) |
| #16 `9f2bd9c`, #21 `7946041`, #23 `d5ecabe` and `11c9cf2` | `test-worker.sh` 0 (stub), `test-backend.sh` 0 (271), `frontend-types.sh --check` 0, `test-app.sh` 0, final `test-workflow.sh` 0 (153 per proxy plus 17 host checks) |
| #26 `301a524` → `12f2f3a` | `test-backend.sh` 0, `test-app.sh` 0, `test-web.sh` 0. `test-browser.sh outcomes` 1 then 0 after correcting a drawing-order expectation. Recorded browser 0 (196 including original file checks). |
| #31 via #30, `f8405cb` | `test-frontend.sh` 0 (380), `test-web.sh` 0 (60), `test-worker.sh` 0 (44) |
| #31 via #30, `c2faf7c` | `test.sh` 0 (122), `test-browser.sh` 0 (194), isolated 0 (388), outcomes 0 (149), nested worker 0, demo 0 (33, 2610/2610 frames and zero drops), `check_repository.py` 0. `test-workflow.sh` 1 during Vite navigation then 0 (324) unchanged. Cause unknown. |

**Documentation checks by #32.** At `6fa87b6` with the three review edits,
`scripts/test.sh` exited 1 at image lookup, then 0 with Docker access
(122 tests in 42.804 s). `scripts/check_repository.py` exited 1 while the
new review was untracked, then 0 once staged (353 files, 9.67 MB).
Tree and protected-path comparisons exited 0. Only review text changed
after testing. No browser, workflow, worker, backend or app suite was
rerun for documentation. No personal database, solver or typed prompt
was used. The film location comes from #27's handoff.

## Decisions for Haibin

- **Integration remains local.** Haibin decides whether to integrate this
  reviewed tree. No release, publication or deployment is implied.
- **Before enabling writes**, rebuild and restart guarded API and web.
  Haibin accepted #16's bound impact only. Pending state is unknown.
  Replace outdated unlaunched plans with new attempts, plans, authorisations,
  queue decisions and typed approvals. Recover uncertain attempts at the
  terminal and never relaunch them. Stop for Haibin before further bound
  edits affecting pending authorisations.
- **If continuous proof is needed**, Haibin can follow the
  [disposable stub walkthrough](../execution-demo.md). Browser checks
  stop at refusal or unanswered approval. Separate synthetic fixtures
  cover completion, nonconvergence, interruption, failure and recovery.
  The earlier installed-container comparison was inconclusive. Repeat on
  a quiet host if required. Browser coverage is Chromium only. Fresh-start
  evidence used a local WSL clone and cached images.
- **M11 readiness** covers planning a constrained proposal interface per
  the [roadmap](../roadmap.md). Limit any future language input to validated
  parameters of known templates. Keep decisions and terminal authority
  intact. Any wider workbench write access needs a new ADR. AI, authentication,
  unattended execution and broader engineering validation remain outside
  this acceptance.
