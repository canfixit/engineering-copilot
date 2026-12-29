# M15 independent review

29 Dec 2026 · Codex · **Accept the corrected offline rehearsal.**

## Final review after the single correction round

Ordewell integration `5cb92f1` and tested commit `3c6d242` have the same
tree `2114da170849211fd97e951537d420be951bad7d`. ADR update `cf8c3a9`
preceded the code. The correction diff passed the whitespace check.
The active workbench remains at `836a618`.

- **Lost answer resolved.** The sender records an answer separately from
  acknowledgement. The page checks the answer before returning a single-use
  receipt. Without acknowledgement the ledger blocks replay and progression
  across restart. Receipt handling makes no provider request.
- **Dispatch accounting resolved.** The gateway uses explicit sender status
  to distinguish a refusal from a failed write after dispatch. Partial
  reservation writes prevent dispatch. The regression logs show both
  components count the attempt when a later ledger write fails.

I inspected the previous failure logs, corrected source, regression tests,
final run sequence and outputs. WSL denied command execution, so I did
not independently rerun Docker. All eight recorded suites exited zero on
clean `3c6d242`. Only two isolated development image tags differed between
the recorded environment snapshots.

| Suite | Final recorded result |
|---|---|
| Engineering | 122 tests |
| Gateway | 146 unit tests and 99 container checks |
| Frontend | 912 tests |
| Web and workflow | 66 and 452 checks |
| Browser recorded, isolated, assistant | 274, 690 and 122 checks |

Both proxy paths exercised lost browser replies. The normal sequence used
three synthetic requests. Loss before acknowledgement stopped the sequence
after one request. If the sender records acknowledgement but its reply is
lost, the page tells the operator to stop. The ledger can permit the next
confirmed step because the page already validated the provider answer.
This does not prove a person saw it.

No further offline correction requested. The live launcher remains disabled.
Provider behaviour, egress controls for live use, credential custody,
retention and spending enforcement remain separate decisions. No merge,
live request, solver run or release is authorised by this review.

## Original review of the superseded candidate

Reviewed `ordewell/d9c167d2/integration` at `78cef47` against M14
`736a3819`. ADR `e3facfe` precedes implementation `ed7f94f`. The candidate
and integration trees both equal `816a1fda2ec950eeefa2522868b57bb113923642`.
The active branch remains at `836a618`. References below use the candidate.

### Findings for the correction round

1. **Blocking — an uncertain outcome can advance after restart.**
   `gateway/sender/server.js:53` calls `finish` before the response reaches
   the gateway or page. The next reservation is now eligible. A disconnect
   detected by `gateway/src/server.js:53,84` sets only an in-memory flag.
   A restart clears it. A downstream loss after the proxy accepted the
   response may never set it. ADR 0006 acknowledges this limitation. It
   conflicts with the M15 requirement to stop after ambiguous completion.
   The current lost-answer test at `gateway/tests/rehearsal.test.js:94`
   checks the running gateway. The restart tests cover other failure points.

   Keep the sender durably blocked after a verified provider answer until
   receipt is acknowledged for that approval and step. Preserve the exact
   three provider bodies and separate user confirmations. Document any
   protocol change and keep the existing proxy boundary. Test loss after
   provider success at both the sender and browser boundaries, then recreate
   gateway and sender with the same ledger. Require no replay, no next step
   and exactly one provider request. Check normal completion as well.

2. **Dispatch accounting can contradict the sender.**
   `gateway/sender/ledger.js:67–72` can return `stopped` on failure to
   record completion after dispatch. `gateway/src/sender.js:10,24` treats
   every such error as unsent and `gateway/src/server.js:94` logs
   `sent: false`. Distinguish pre-dispatch rejection from an attempted
   or uncertain send. Inject a completion write failure after the stand-in
   receives the request. Verify both logs, blocked progression and no retry.
   Check the byte count from `writeSync` at ledger line 27 before treating
   a reservation as durable.

### Evidence and limits

Independent static checks found 47 changed files and a clean Git diff
whitespace check. The three plan hashes match the reviewed M14 fixtures.
The rehearsal uses internal networks, a separate sender, a local TLS
stand-in and a synthetic credential. The live launcher is disabled.
No backend, solver, baseline or evidence files appear in the diff.
WSL returned E_ACCESSDENIED here, so no independent Docker rerun was possible.

Claude Code reported sequential exit 0 results on `ed7f94f`.

| Suite | Reported result |
|---|---|
| Engineering | 122 tests |
| Gateway | 133 unit tests and 84 container checks |
| Frontend | 904 tests |
| Web and workflow | 66 and 452 output checks |
| Browser recorded, isolated, assistant | 274, 646 including 82 rehearsal, and 122 output checks |

The runner separately reported a pre-existing ShellCheck SC2337 warning
and exit 1. It reported unchanged running containers, 15 table fingerprints
and 956 evidence and result files. Two unused development image tags were
replaced. Three preliminary Compose commands loaded the installation's
database settings. No secret output or real OpenAI credential access was
reported. Use isolated image tags and an empty Compose environment file
throughout the correction run.

Defer portability work on `scripts/rehearsal.sh`, which requires the M14
Git object even when the reviewed fixture exists locally. A shallow clone
without that object cannot run the hash check.

Recheck on one corrected revision using the [M15 handoff](../m15-rehearsal.md).
No live traffic, credential change, solver, integration into the active
branch, push or release. Actual model behaviour, pricing, retention and
project enforcement remain unverified by this rehearsal.
