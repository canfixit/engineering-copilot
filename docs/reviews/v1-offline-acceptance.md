# Offline demonstration acceptance · 30 December 2026

**PASS — offline functional acceptance closed on 30 December 2026.**
Review target `a00e00f80dd90be7b51f327b49c3b81c992419ac`,
tree `5e15be772d59f0a947bad48d732db33dcdbf3585`. This review is outside that tree.
It grants no execution, provider, integration or publication approval.

## Accepted scope

The local workbench should take a supported request through explicit review
to one unchecked draft. Configuration approval, execution authorisation and
the attended terminal decision remain separate. Use disposable stub attempts
to rehearse those boundaries. Use the archived NACA 0012 runs at 30 m/s to
review provenance, fields, histories, a 0° to 5° comparison and the failed
run. Never attribute archived output to the draft.

The offline demo scope defers M12 acceptance. The 18 study cases remain
pending and study comparisons withheld. The converged baseline has unresolved
local wall treatment, mesh and domain sensitivity and no experimental
validation. Physical status stays `not_validated`. Keep the optional provider
off. The [single live check](../copilot-smoke-test.md) covers a parameter
suggestion only. Its approval is spent.

## Independent review of retained evidence

These are historical observations. The ignored evidence directories are
local to the reviewing checkout.

| Source | Observation | Limit |
|---|---|---|
| `frontend/tests/data/copilot.json` | Counted 20 supported, 33 unclear, 27 adversarial, 34 fault and 233 evidence labels. Both evaluation suites loop three times. | Counts and test inspection alone do not score the 347 labels on the candidate. |
| `workflow-20261229T201847Z-1427116` at `c8bd1fd` | Both nginx and Vite recorded the lost draft reply, identical key and body, repeated API response, unchanged records on replay and exactly one unchecked draft. | The workflow ends the assisted scenario at the draft. The later terminal scenario uses a stub. |
| Same workflow and `browser-20261229T200546Z-1355888` | Reviewed the nginx 390 px keyboard proposal and Vite 390 px pointer withheld view. The visible proposal labels replacements. The withheld view cites reasons without performance values. | Snapshot samples cannot establish full scroll, keyboard or clipping coverage. |
| `browser-20261230T013001Z-2244679` | Both proxies retained passing assistant and assistant-without records. Each assistant log has 58 browser checks including forged reply and timeout rejection. Reviewed synthetic previews and suggestions across both widths and proxies. | Source records a modified checkout based on `3a2ee06`. The browser logs alone exclude wrapper checks. |

## Candidate run

Local record `evidence/acceptance-gILMQVkD` identifies the target commit
and tree on Linux x86-64 with Docker Engine 29.10.1 and Compose 5.8.0.
All five hashes in `fixtures.sha256` match the reviewing checkout.

* **Pass, cached installation.** The disposable API and web builds used
  cached layers. Baseline imports verified the archive and added 65 then
  zero records. Both services started. The recorded stop, volume teardown
  and removal of both temporary image tags exited zero. A cold build
  remains unverified.
* **Initial shell failure, resolved on retry.** The CI warning threshold returned 1 in `shell.txt`.
  SC2337 concerns the health poll pipeline in `scripts/test-browser.sh`.
  SC2011 concerns parsing filenames in the isolated gateway diagnostic.
  The original failure remains on file. The tested edits capture the health
  query directly and check each quoted filename including hidden entries.
  They are outside the target tree.

### Retry on the same commit with two test scripts replaced

Reviewed `retry-oA8GDsRQ` under the same evidence directory. Both script
hashes in `overlay.sha256` match the working checkout. Of 34 recorded steps,
33 exited zero. ShellCheck passed on 39 scripts, browser outcomes passed
105 checks and the synthetic diagnostic passed 11. All nine gateway parts
passed offline. The 946 frontend tests include the labelled suites. The
workflow covered both proxies, widths and input modes, including one
unchecked draft after replay. The runner reported clean teardown.

The sole exit 1 was the obsolete ADR 0006 smoke-test anchor in `gates.txt`.
The working copy now links to the M16.6 request identities matching
`gateway/src/plan.js`. Both original failures remain in the local records.

### Closure after the documentation correction

Haibin supplied the WSL runner's final report. The repository check passed
on 502 tracked files totalling 10.15 MB. Both test scripts matched the retry
hashes, `git diff --check` passed and the working changes were accounted for.
The report covered the base commit plus the two tested script corrections
and the ADR 0006 link correction. This review was still untracked. The
closure edits to this review and STATUS followed that check.

The functional verdict relies on the serial retry and the targeted recheck.
Closure added no regression run, solver execution, live request or physical
validation. It does not establish release readiness.

This shared-host run used cached images and temporary tag isolation.
Original executed evidence was absent in recorded mode. See `section3.md`
for unexercised cases including exhaustive damaged-file restoration,
late provider replies after edits, terminal closure and multi-tab recovery.
These limits preclude a claim of complete M13 coverage.

## Remaining coverage limits and follow-up

1. The initial database constraint requires a storage root and relative path
   for available artifacts. A null path cannot be persisted normally.
   In `frontend/src/copilot/facts.ts`, comparison checks placement but the
   single-file projection can repeat “Available” from malformed metadata.
   Verify malformed responses separately from normal database behaviour.
   Verify the displayed unavailable reason in the containing panel as the
   generic evidence test checks an empty facts component for that state.
2. The workflow mount check compares a set of read URLs. It cannot detect
   duplicate reads by count. Review request counts, secret canaries, lost
   replies, accessibility and fingerprint evidence against [ADR 0003](../adr/0003-advisory-copilot.md).
3. Distinguish the passed automated checks from the outstanding
   [M13 rehearsal](../m13-rehearsal.md) items listed above.
   Record the demo film and walkthrough separately from software acceptance.
