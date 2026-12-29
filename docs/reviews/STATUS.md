# Local programme · M14 and M15

29 Dec 2026 · [M15 independent review](M15-review.md) **Offline rehearsal accepted**
on Ordewell integration `5cb92f1`, identical to tested tree `2114da1`.
Both findings resolved in the single correction round. Live use, merge
and release remain on hold.

[M14 independent review](M14-review.md) covers the separate
Ordewell integration at `736a3819`. Offline rehearsal only. Live verification
and release remain blocked. [M15 handoff](../m15-rehearsal.md) addressed
outbound controls and the three-request limit using synthetic data.
No integration merge, spend or execution approved here.

## Previous review · M11–M13

Codex · 28 Dec 2026 UTC · Reviewed `4bd36be` (tree `7705588`) against
`70667f5`. [Evidence and all 21 requirements](v1-release-readiness.md).

**Offline integration** — All six findings reproduced on the original
and passed on the combined tree. Retain locally for evaluation and design review.
One authorised follow-up cycle spent. No further fixes in this review.

**Programme and v1 release both BLOCKED.** No freeze or solver approval.

| Owner | Independent evidence | Next gate |
|---|---|---|
| [M11](M11-review.md) | #23 F1–3 replay, 882 frontend tests | Resolve evidence limits and audit safety, traffic, fidelity and visuals. Live provider deferred |
| [M12](M12-review.md) | #19 F2–4 replay, 135 analysis and 39 mesh tests. [Replacement audit](M12-mesh-audit.md) for discussion only | Review series and field limits, design, budgets and trust. All 18 pending, comparisons withheld, `not_validated` |
| [M13](M13-review.md) | Guide corrected. No complete rehearsal | Agree scope, hosts and custody. Verify cold start, recovery, guidance and media |
| Haibin | Pending authorisations unknown | Decide integration and version before any BOUND impact. Rebuild guarded API and web before writes |

Previous status at `70667f5`. [M10 verdict](M10-final-review.md) and
[rollout](M10.5-review.md) remain historical.
