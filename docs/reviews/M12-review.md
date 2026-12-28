# M12 review · BLOCKED

## Executive summary

The independent replay reproduced #19 F2–4 and verified their corrections
on synthetic inputs. The replacement six-grid audit supports design review.
The original chain is still missing. All 18 case keys remain pending,
every series is withheld and
physical status is `not_validated`. Mesh quality and archived numerical
convergence cannot establish accuracy. Keep the [protocol](../m12-protocol.md)
and [ADR 0004 with Amendment 1](../adr/0004-study-isolation.md) proposed.
No design freeze, study launch or engineering acceptance.

## Delivered scope and custody

The protocol defines a two-angle review queue with common references.
`studies/mesh/` generates and checks meshes separately from the offline
reader in `studies/analysis/`. The [archive report](../../studies/analysis/archive-report.md)
covers one solved grid without the raw fields needed for this study.
#14 checked 20 listed baseline hashes and both M input manifest subsets
at `c64f395`. The application retains its identical-mesh comparison rule.

* #12 found 0/6 original payloads or quality records for
  `6f0c1c52-6a0e-4c39-8f55-0d1f4d1e2b10`. Neither revision 3 nor a later
  completion or parent chain can be verified from regression pins.
* #18's development audit `bfe2e395…/1` was worktree-local. Six passes
  and a detached read there supplied development evidence only.
* #19 independently started a new chain on `772c297` (tree `ae91df6`).
  The [persistent audit record](M12-mesh-audit.md) at `7bf1f1d` gives the
  ignored revision directory, external SHA-256 pin and replay command.
  Keep the persistent copy and pin together in the custody inventory.
  #19 verified 106 files, 119,849,524 bytes, 42 successful commands and
  repeat mesh identity. Four workers took 79.236 s, peak tool RSS
  431,768 KiB. Initial sandbox image lookup exited 1. With Docker access,
  audit, analysis (123), mesh (39), detached reader and core (122) exited 0
  under the shared lock. C/M/F/H consistent, R/D open. This review checked
  the Git record and source identity, without rehashing ignored storage.

## Correction round and independent limits

#14 F3–7, F12–13 drove one round (#18, `84cb243`). The reader now binds
grid to folder and logs, regenerates dictionaries and changed inputs,
checks geometry, fields, axes, histories and M regression, reports malformed
records and separates stage and final provenance. Interrupted stages can
close incomplete. Distances use cell centroids. Some chain and generator
tests were written with the fixes. Producer exits 0 for analysis, mesh
and core (123/39/122 in 73/84/66 s). #19 independently repeated these
counts and reviewed the changes. Both study suites still lack CI.

In one additional authorised cycle #25 reported 24 failures at `97b8d20`.
At `66b6cd7` (tree `1acabd8`) analysis, mesh and core exited 0 (135/39/122).
The producer also reported a read-only pass on the persistent stage with
its digest unchanged. #26 did not access or regenerate that archive.
The analysis code identity changed. Mesh production and BOUND did not.

## Independent replay of #19 F2–4

The [#26 replay](v1-release-readiness.md) used #25's synthetic mesh
builder (`test_meshes.py`, `whole.py`) on both inputs. Independent hooks
changed one item before the fixture computed inventories and pins.
Both unchanged target grids C and H were consistent on both trees.
The original run exited 1 with six failing subtests. The combined run
exited 0 on the same two tests with all six mutations detected.
Grid verdicts below refer only to the named grid. The field test compared full reasons against an
unchanged synthetic intensity series at 5°. Every field case had empty
quantities, `not_validated` and the standing execution trust refusal.

| #19 | Red on `70667f5` | Green on `4bd36be` |
|---|---|---|
| F2 | Replace the penultimate C cell's front face with its back, keeping counts, points and logs. Still consistent. | Grid rejected for missing front/back pairing by `meshes.check_extrusion`. |
| F3 | At 1500, separately set 320 airfoil y+ values to 17.25, rename the history patch to outlet or append `junk` before the U semicolon. No extra reason. | I5 reports differing wall statistics, a patch other than airfoil or failure to supply one vector per cell respectively. |
| F4 | Flip only H summary passed to false or give H quality a different valid image ID. Stage silent, H consistent. | Both stage and grid report different verdicts or another image respectively. H rejected. |

## Reader limits for Haibin

* #25 F4–5. By inspection, a second `internalField` or repeated airfoil
  entry can escape checks. Equal min/max/mean can conceal redistributed
  wall values. Corner order and orientation still depend on checkMesh.
* Additional static limitation in `stage.py:65–70`. The producer writes
  four series in `studies/mesh/audit.py:224–234`. The reader checks only
  listed roles and pass status. An omitted series or `mesh_passed` with
  reasons saying H was rejected can survive refreshed hashes. Require
  independent review before relying on series summaries. No eligibility change.
* #25 F6. Proposed Amendment 1's join omits the per-grid verdict and image
  checks. Guidance still names the older lock. Reconcile before rehearsal
  without silently changing the pinned protocol.

## Engineering decisions still required

* Review C's 0.0010764 minimum determinant, F/R short edges (30/14),
  H overlap, R growth to 1.1255 and D join turn to 0.1771°. Freeze counts,
  tolerances and hashes independently. Geometry checks do not regenerate
  changed polyMesh bytes. R/D regeneration and B return flow remain open.
* Fixed first height and uneven wake changes permit sensitivity only.
  No order, GCI or independence. The disconnected synthetic uncertainty
  prototype accepts even `False` as justification. Require cited reviews,
  noise and absolute budgets, a flat-change rule and a 1500–2000 field limit.
* At 5° the M suction bracket spans 0.00364 chord against proposed 0.002.
  Local y+ about 3.36 versus mean 49.3 leaves wall treatment unresolved.
  Review sampling before results. H alone cannot establish wall adequacy.
  Add station, boundary flux, reverse flow and turbulence diagnostics.
* [Experimental sources](../m12-experiments.md) remain candidates. #14
  checked reuse notices but could not independently repeat the TM 4074
  table transcription. Check Glasgow attribution and licence, Mach, trip,
  transition, turbulence, geometry, angle, corrections and uncertainty.
  Comparison is withheld now. Applicability would still be inconclusive.
* Haibin sets intended use, budgets, resources and attendance. Resolve
  pending plans, independent design review, assembler, launch architecture
  and trusted execution records first. `verify.py` unconditionally adds
  `NO_TRUST`. Preserve empty quantities. Each future case requires separate
  configuration approval, exact single-attempt authorisation and attended
  hash-bound decision. Reconcile uncertainty before any new attempt.
