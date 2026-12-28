# v1 readiness · Phase 2

**Intermediate recommendation** — Keep this integration for local offline review and mesh design discussion. Escalate residual findings to Haibin before expanding scope.

**Release readiness · BLOCKED.** No accepted assistant, frozen candidate, independent cold rehearsal or final media. Stay Unreleased. No publication or version change.

**Physical readiness · BLOCKED.** Numerical convergence on archived cases does not establish accuracy. All 18 study keys are pending, every series withheld, physical status `not_validated`. No solver approval.

## Evidence boundary

| Snapshot | Commit | Tree |
|---|---|---|
| Phase 2 input, #13–15 | `c64f395541a5d8f41a95c9ad2e016ed96909c62f` | `cb09565b44b8e5e620a7533b35bc7f3745961656` |
| Independent checks #19 and #23 | `772c2972b2dbcca3493691c5ae0e633b4d3b93f5` | `ae91df6a2f1b62df90773ff4c7e074534163748f` |
| Latest integrated checkout before this review | `1fe37b37411e1de7f4297bbd0621a1c03eeeffe5` | `be6bdefb1013757c7c6a9ddfb243b87ce0dcf09c` |

Clean checkout confirmed. The last delta is only [the independent mesh audit note](M12-mesh-audit.md).
Git comparisons match #22 frontend, #18 studies and scripts and #20 guide.
No Phase 2 change to BOUND inputs, baseline or tracked evidence. No freeze.
See [status](STATUS.md) for the core check on this documentation update.

## Original coverage in brief order

Use the original deliverables below in place of provisional review numbering.
PARTIAL includes designs and diagnostics where delivery is unfinished.
BLOCKED identifies a decision or evidence gate that prevents the outcome.
The linked reviews give test provenance and detailed findings.

| ID | Requirement | State | Evidence | Remaining work and dependencies |
|---|---|---|---|---|
| M11.1 | Architecture and isolation (including OpenAI) | PARTIAL | [M11](M11-review.md), ADR 0003 offline boundary | Isolated server fake unbuilt. Haibin decides live consent, cost, retention and network separately. Integration needs an ADR. |
| M11.2 | Structured parameter extraction | PARTIAL | Grammar, integer spans, template allowlist, #16 bounds tests | Independently verify exact choices, refusals and freshness through template failure under ADR gates. |
| M11.3 | Constrained engineering tools | PARTIAL | Reviewed transfer, API comparisons, separate draft save | Audit all requests, refusal counts and unchanged fingerprints independently. Preserve API and human authority. |
| M11.4 | Copilot interface | PARTIAL | #22 keyboard, pointer, reset and fallback checks | Inspect narrow layouts, lost template state and both proxies with retained traces. |
| M11.5 | Evidence-grounded explanations | BLOCKED | #23 F1–3 in facts.ts | Haibin disposition of missing paths, pressure contradictions and false reasons before reliance. |
| M11.6 | Evaluation and reliability | PARTIAL | 293 labels × 3, frozen rows, #23 inspection | Independently score unavailable text and verify canaries, assets, traffic and visual gates on agreed scope. |
| M11.7 | Acceptance | BLOCKED | #23 hold after two rounds | Haibin decides next scope. Independent safety and fidelity verdict required. |
| M12.1 | Study methodology | PARTIAL | [M12](M12-review.md), protocol and proposed ADR 0004 | Haibin selects use, budgets and resources. Review design, trusted evidence and assembler before cases. |
| M12.2 | Parametric mesh generation | PARTIAL | #19 new six-grid audit, original lost | Resolve face and stage checks, quality flags and R/D regeneration. Independently freeze grid hashes. |
| M12.3 | Mesh sensitivity | BLOCKED | C/M/F designs, one archived grid | Approved, trusted series and noise budgets needed. Fixed height precludes GCI. |
| M12.4 | Near-wall modelling | PARTIAL | H mesh, M peak bracket and y+ diagnostics | Review wall strategy and sampling, reconcile intermediate fields, obtain eligible paired evidence. |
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
| Codex #21 | Consolidated latest handoffs, verified source identity and recorded these reviews. |

#4, #8, #18 and #22 report attempt 2 of 2. #18 resumed interrupted work
from `e4f243c`. No first-attempt handoff for #18 or #22. Attempts do
not add correction rounds. See each review for measured costs and failed
checks before retries. No aggregate spend or human intervention log was
supplied. No new human approval is inferred.

Haibin retains all scope and rollout decisions. Pending authorisations
are unknown. Stop before any binding impact, including API version edits.
Rebuild guarded API and web before writes. Superseded plans need fresh
attempts and approvals. Reconcile uncertain outcomes without relaunch.
