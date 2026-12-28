# v1 readiness · Phase 2 and independent follow-up

**Intermediate recommendation** — All six findings reproduced and passed after correction. Retain the combined fixes locally for offline evaluation and mesh design review. Haibin retains the integration decision.

**Programme completion · BLOCKED.** M11 safety and fidelity, M12 engineering decisions and M13 rehearsal and delivery remain open.

**Release readiness · BLOCKED.** No accepted assistant, frozen candidate, independent cold rehearsal or final media. Stay Unreleased. No publication or version change.

**Physical readiness · BLOCKED.** Numerical convergence on archived cases does not establish accuracy. All 18 study keys are pending, every series withheld, physical status `not_validated`. No solver approval.

## Evidence boundary

| Snapshot | Commit | Tree |
|---|---|---|
| Phase 2 input, #13–15 | `c64f395541a5d8f41a95c9ad2e016ed96909c62f` | `cb09565b44b8e5e620a7533b35bc7f3745961656` |
| Independent checks #19 and #23 | `772c2972b2dbcca3493691c5ae0e633b4d3b93f5` | `ae91df6a2f1b62df90773ff4c7e074534163748f` |
| Integration before #21 | `1fe37b37411e1de7f4297bbd0621a1c03eeeffe5` | `be6bdefb1013757c7c6a9ddfb243b87ce0dcf09c` |
| #26 original, includes #21 | `70667f51f3c75f7fd48db5b4a6c8e8352f23c4f0` | `322aab2a52da9dcee4ac17d58e1e0c1b48b06978` |
| #26 combined | `4bd36be67c59d1310b371583946a51cf160d51c7` | `7705588e22311ec512fccf447a3d8d3a92288d01` |

#21 confirmed the sole change after `772c297` was [the independent mesh audit note](M12-mesh-audit.md).
That review matched #22 frontend, #18 studies and scripts and #20 guide.
Its core run exited 1 at image lookup then 0 with Docker access (122 tests).

## Independent replay · #26

Clean start. `git merge-base --is-ancestor 70667f5 HEAD` exited 0.
`git diff --quiet fea107f HEAD -- frontend` and
`git diff --quiet 66b6cd7 HEAD -- studies` both exited 0. The 16 changed
paths since #21 are confined to those two areas. No BOUND, baseline,
tracked evidence, methodology or launch changes.

Each input came from `git archive REF` in a separate temporary folder.
Test-only overlays had matching SHA-256 digests across the two copies.
I ran `scripts/test-frontend.sh tests/review.test.ts`
and `scripts/study-analysis.sh test review` there. Each Docker command and
suite here used `flock /tmp/engineering-copilot-70667f5.lock` serially.
The [M11](M11-review.md) and [M12](M12-review.md) tables describe the
independent assertions. The temporary probes are outside the repository.
The committed regression equivalents are the #24 evidence labels and #25
stage and field tests. Neither a healthy API nor a solver produced the mutations.

On the combined source without overlays, `scripts/test-frontend.sh`
exited 1 on the sandbox's read-only Docker builder state, then 0 with
Docker access (882 tests plus types, typecheck, lint and build).
`scripts/study-analysis.sh test` and `scripts/study-mesh.sh test`
exited 0 (135 and 39 tests). `scripts/test-web.sh proxies` exited 0
with stand-ins on nginx and Vite. No live APIs allowed in #26, so the full
web, isolated browser and workflow results remain #24's only for this cycle.

With only these five reviews in progress, `scripts/test.sh` exited 0
(122 tests in 59.860 s) and `scripts/test-browser.sh` exited 0 in recorded
mode. The latter checked matching CSV hashes. Original execution files
were absent. The run used recorded responses, with no independent visual
audit or full traffic review. No persistent audit access. Final review
checks included `scripts/check_repository.py`, `git diff --check` and
comparison of the 21 IDs and requirement texts in order (all exit 0).

## Original coverage in brief order

Use the original deliverables below in place of provisional review numbering.
PARTIAL includes designs and diagnostics where delivery is unfinished.
BLOCKED identifies a decision or evidence gate that prevents the outcome.
The linked reviews give test provenance and detailed findings. M11.5
moves from BLOCKED to PARTIAL after the focused replay. That leaves
17 PARTIAL and 4 BLOCKED. No milestone has passed.

| ID | Requirement | State | Evidence | Remaining work and dependencies |
|---|---|---|---|---|
| M11.1 | Architecture and isolation (including OpenAI) | PARTIAL | [M11](M11-review.md), ADR 0003 offline boundary | Isolated server fake unbuilt. Haibin decides live consent, cost, retention and network separately. Integration needs an ADR. |
| M11.2 | Structured parameter extraction | PARTIAL | Grammar, integer spans, template allowlist, #16 bounds tests | Independently verify exact choices, refusals and freshness through template failure under ADR gates. |
| M11.3 | Constrained engineering tools | PARTIAL | Reviewed transfer, API comparisons, separate draft save | Audit all requests, refusal counts and unchanged fingerprints independently. Preserve API and human authority. |
| M11.4 | Copilot interface | PARTIAL | #22 keyboard, pointer, reset and fallback checks | Inspect narrow layouts, lost template state and both proxies with retained traces. |
| M11.5 | Evidence-grounded explanations | PARTIAL | #23 F1–3 reproduced and corrected, #26 direct assertions | Review single-file metadata and API authority for pressure inputs. Audit refusal language across views. |
| M11.6 | Evaluation and reliability | PARTIAL | 347 labels, frozen rows, #26 narrow reason checks | Independently score all unavailable text and verify canaries, assets, traffic and visual gates on agreed scope. |
| M11.7 | Acceptance | BLOCKED | Two original rounds and one focused cycle spent | Haibin decides next scope. Independent safety and fidelity verdict required. |
| M12.1 | Study methodology | PARTIAL | [M12](M12-review.md), protocol and proposed ADR 0004 | Haibin selects use, budgets and resources. Review design, trusted evidence and assembler before cases. |
| M12.2 | Parametric mesh generation | PARTIAL | #19 replacement audit, #26 face and stage replay | Review series completeness, face order, quality flags and R/D regeneration. Independently freeze grid hashes. |
| M12.3 | Mesh sensitivity | BLOCKED | C/M/F designs, one archived grid | Approved, trusted series and noise budgets needed. Fixed height precludes GCI. |
| M12.4 | Near-wall modelling | PARTIAL | H mesh, M peak bracket and #26 intermediate field replay | Review wall strategy, sampling, repeated entries and limits of aggregate y+ checks. Obtain eligible paired evidence. |
| M12.5 | Domain sensitivity | PARTIAL | R/D mesh audits, B proposal | Freeze extensions, review return flow, add station and flux checks before authorised series. |
| M12.6 | Experimental validation | BLOCKED | TM 4074 and Glasgow procedure only | Verify transcription, rights, applicability and uncertainty independently after numerical eligibility. |
| M12.7 | Engineering presentation | PARTIAL | Archive report, reasons and mesh table | Present eligible field, residual and force histories with sources, axes and limits after review. Retain failed example. |
| M13.1 | Integrated workflow | PARTIAL | [M13](M13-review.md), corrected serial list and separate suite passes | Independently run full chain on a frozen tree with disposable services and recorded exits. |
| M13.2 | Reliability and failure scenarios | PARTIAL | Guide §3, stubs and browser doubles | Exercise outage, integrity restoration and uncertain writes across reload, tabs and proxies. |
| M13.3 | Reproducibility | PARTIAL | Guide §§1–2, cached M10 precedent | Haibin selects hosts. Record cold builds, digests, resource use, skips and cleanup per host. |
| M13.4 | Documentation | PARTIAL | Rehearsal guide and older workbench guides | Reconcile ADR note, user guidance and screenshots once scope is settled. |
| M13.5 | Final demonstration recording | PARTIAL | Storyboard and legacy 174 s recorder | Adapt guard and transcript, capture accepted flow, verify external package under agreed custody. |
| M13.6 | Technical presentation including walkthrough | PARTIAL | Guide §5 outline only | Slides not started. Assign producer, export, rehearse timed fallback and obtain independent playback review. |
| M13.7 | Release candidate | BLOCKED | #15 hold, no independent verdict | Haibin decides integration, version, plans and custody. Freeze and verify one candidate after preceding gates. |

## Direct assignments and intervention record

No actual subplanners or child tasks. The parent assigned work directly.
Task completion records delivery of the assigned work only. #15 traced
the first eleven assignments. Later handoffs supersede earlier counts.

| Direct assignments | Outcome |
|---|---|
| Codex #1, #2, #3 | Read-only isolation, feasibility and rehearsal surveys at `6eb29c1`. |
| Codex #4, #8 | Offline ADR and status `916f135`, study ADR and protocol `157b7ef`. |
| Claude Code #5, #6, #7 | Guide `1366f4d`, proposals `1d45d16`, evidence `2db5556`. Labels grew from 101 to 144. #7 retained a Vite navigation failure before retry. |
| Claude Code #9, #10, #11 | Experiment procedure `eb42cfc`, mesh `8f00fa9`, analysis `e271e31`. #9 retried two timed-out source checks successfully. #10 reported 50 s and 120 MB for the missing audit. #11 reported 96 analysis tests. |
| #12 custody, #13–15 independent reviewers | Original search unsuccessful. Assistant and engineering holds. Rehearsal design only. |
| #16 implementer, #17 independent reviewer | First offline correction and recheck. Original examples addressed, fresh failures. |
| #18 study implementer, #19 independent reviewer | One correction, amendment and fresh persistent audit. Design and reader issues remain. |
| #20 rehearsal author | One guide correction. Command coverage improved, rehearsal outstanding. |
| #22 implementer, #23 independent reviewer | Second offline correction and recheck. Remaining findings escalated. |
| Codex #21 | Consolidated Phase 2 handoffs, verified source identity and recorded the original reviews (16 PARTIAL, 5 BLOCKED). |
| #24 and #25 implementers | One separately authorised cycle for #23 F1–3 and #19 F2–4. Failing labels and tests at `396ff03` and `97b8d20`, fixes at `fea107f` and `66b6cd7`. |
| Codex #26 | Independent original and combined probes, limited suite replay and review reconciliation. No further correction cycle. |

#4, #8, #18 and #22 report attempt 2 of 2. #18 resumed interrupted work
from `e4f243c`. No first-attempt handoff for #18 or #22. Attempts do
not add correction rounds. See each review for measured costs and failed
checks before retries. No aggregate spend or human intervention log was
supplied. No new human approval is inferred.

Haibin retains all scope and rollout decisions. Pending authorisations
are unknown. Stop before any binding impact, including API version edits.
Rebuild guarded API and web before writes. Superseded plans need fresh
attempts and approvals. Reconcile uncertain outcomes without relaunch.
