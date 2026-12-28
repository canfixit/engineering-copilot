# M13 review · BLOCKED

## Executive summary

The [rehearsal guide](../m13-rehearsal.md) now includes both study suites
and a way to record each command. There is no frozen candidate, observed
cold installation, complete independent run, final recording or presentation.
The previous demonstration covers an earlier workflow. Hold release and
media claims until Haibin chooses scope and independent reviewers can
reproduce the candidate on its target machines.

## Independent audit and one correction round

#15 read the scripts, guides and delivery history at `c64f395`. It found
a missing test pair, old guidance and a recorder incompatible with the
storyboard. No rehearsal ran. Earlier #10 reported core 122, frontend
656, web and mesh 30 passing on that tree. #11's analysis 96 and #7's
browser passes were on different trees.

#20 (`ab1c70e`) addressed #15 F2. Section 2 now uses a per-command shared
lock, private log, commit, tree, status, times and exit ledger. It chains
repository checks, build, core, both studies, mesh and plots, approval stub,
ParaView, API, workbench, worker, Chromium modes, workflow and cleanup.
#20 checked Bash syntax and true/false exits, then reported repository
and core exits 0 (122 tests, 48 s). ShellCheck was unavailable.
No end-to-end chain was attempted.

I compared the integrated guide to #20, both executable wrappers and
[ADR 0004](../adr/0004-study-isolation.md) Amendment 1. The guide is
unchanged since #20. `scripts/study-mesh.sh test` and
`scripts/study-analysis.sh test` match the amendment. The note at guide
line 157 reflects the older ADR. #18 reconciled that conflict after #20.
There is no `scripts/test-m12.sh`. CI still omits both studies, Chromium
and workflow. #19 and #22 reported complementary passes on `ae91df6`
([M12](M12-review.md), [M11](M11-review.md)). They do not establish a
candidate-wide pass. The [integration record](v1-release-readiness.md)
tracks the subsequent audit note, reviews and corrections.

## What the additional cycle establishes

#24 reports full web, isolated browser and workflow exits 0 at tree
`f0518a5`. #25 reports the detached reader accepted the persistent stage
with R/D still open and its 106 files unchanged. These are producer checks.
The independent #26 review at `4bd36be` covers six offline regressions
and selected suites. Its scope excluded live APIs, including disposable
instances, so it cannot establish recovery or write safety. No additional
M13 correction round, candidate freeze, rehearsal or media acceptance.

## Open decisions and proof required

* **Scope and installation (#15 F1, F3).** Haibin chooses accepted features,
  target Linux/WSL Engine hosts, candidate identity, plan disposition and
  custody. Rebuild guarded services before writes. Use dedicated clean
  hosts, pinned clone, disposable services, repeat imports, smoke checks
  and teardown. M10's cached WSL start cannot establish minimum resources.
  The guide suggests 4 CPUs, 8–12 GiB RAM, 20 GiB free and 90–120 minutes
  per machine for planning. Mesh tests fan out with 4 CPUs and 6 GiB
  limits per container. Measure actual usage. Keep failures, retries,
  skips, fingerprints and leftovers even on exit 0.
* **Recovery (F4).** Exercise delayed and unavailable doubles, manual fallback,
  ambiguous input, changed, missing and restored required evidence through
  both proxies, stale chart removal, committed lost replies across reload,
  competing tabs, interrupted polling and restart. Check zero unintended
  writes. #22's timeout double and one-draft replay cover only part.
  Isolated mode lacks the executed pair. Record skipped original-file
  hashing when originals are unavailable. Never relaunch uncertain work.
* **Guidance (F5, F9).** Align README, architecture, workbench, limitations,
  roadmap, screenshots and reproduction instructions with the chosen scope.
  Distinguish offline suggestions from the saved request, explain failure,
  human controls and withheld studies. Recheck older guide rows read at
  `6eb29c1`. Keep physical claims out.
* **Film (F6, F10).** The 21 scenes total 174 s. The guard in
  `frontend/tests/browser/demo.ts:347` rejects the proposed 240 s.
  Align scenes, guard, 180–300 s brief, captions and transcript together.
  Check complete order and multiplicity, since line membership misses
  repeats. Keep media external under the 10 MB repository cap. Verify
  candidate provenance, hashes, rights, privacy, all frames and playback.
* **Presentation (F7–8).** No deck, export or notes. Assign a producer,
  prepare offline fallback and rehearse a timed assisted walkthrough
  including refusal, both comparison outcomes, provenance and cleanup.
  The old film stops queued. Clearly announce any switch to independent
  synthetic outcomes. Never attribute them to that queue item or automate
  a terminal decision.
* **Verdict.** After M11 and M12 scope decisions, freeze one tree and have
  an independent reviewer record pass, fail or unverified for every host,
  scenario and media deliverable. Recheck changed material before sign-off.
