# Local programme · M11–M13

Codex · 2026-12-28 05:36 UTC · Verified integration HEAD `912c83a` (tree
`b633840`). Offline contract recorded. No release or solver approval.

| Owner | Current evidence | Next gate |
|---|---|---|
| Codex · M11 | [Offline decision](../adr/0003-advisory-copilot.md) recorded here | Implementer and independent evaluator to freeze vectors, verify transfer and withholding, then test both proxies |
| M12 engineering author | [Experiment procedure](../m12-experiments.md) `eb42cfc` | Resolve applicability and uncertainty. No physical validation |
| M13 rehearsal author | [Clean installation guide](../m13-rehearsal.md) `1366f4d` | Accepted M11/M12 scope and frozen tree before independent rehearsal and recording |
| Haibin | Integration and rollout pending | Decide any live provider, retention, spend and network exception separately |

**Blockers.** Pending authorisations unknown. Stop for Haibin before any
bound impact, including API version edits. Rebuild guarded API and web
before enabling writes. Older plans predating the bound API change need
fresh attempts and approvals. No live provider or credentials enabled here.

**Checks for this edit.** `scripts/test.sh` exited 1 at image lookup, then 0
with Docker access (122 tests). Only the two documents changed during and
after the run. No M11 evaluation, new CFD
or M13 rehearsal claimed.

[M10 passed](M10-final-review.md) at `6fa87b6`. See [M10.6 evidence](M10.6-review.md)
and [M10.5 rollout](M10.5-review.md). Full prior status retained in Git at `66134f5`.
