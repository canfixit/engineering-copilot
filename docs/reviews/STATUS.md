# Local programme · v1.0 offline functional acceptance

30 Dec 2026 · **PASS — offline functional review closed.** The
acceptance record in `v1-offline-acceptance.md` covers `a00e00f` plus the two
hash-verified test script fixes and the ADR 0006 link correction. The
operator reported a passing repository recheck after the offline retry.

Installation used cached images. Original executed evidence, some manual
recovery scenarios and per-case fingerprint coverage remain unverified.
M12 engineering acceptance is deferred. The M13 recording and walkthrough
remain open. No solver, provider, merge or release approval follows.

## M16.6 live verification

30 Dec 2026 · **M16.6 passed for one live parameter suggestion** at
`d3e3329`. The operator supplied the sender and gateway logs, final ledger
listing and shutdown output. The [step 1 record](../copilot-smoke-test.md)
confirms browser acknowledgement and restoration of the offline workbench.
The single-use approval is spent. No further send is authorised.

The live refusal and evidence explanation remain unverified. This check
did not authorise a solver run or establish numerical convergence, physical
validation or release readiness. See the [offline checks](../m16.6-verification.md).

## Historical M16 preflight

30 Dec 2026 · Codex · [M16 review and approval brief](M16-review.md)
**Offline review passed. Live use blocked.** Candidate `9070a33` against
`71a6ee9` matches tested `f776f83` (tree `2f2905a`). All five implementation
findings resolved, including the duplicate error code recheck. The final
tree lacks a complete sequential run. See [results and gaps](M16-review.md#offline-review-record).

No spend or send authorised. Require evidence of a hard provider cap
within US$1 including overage. Alerts alone cannot qualify. Haibin must
decide restricted key scope, sender-only method and path controls, consent
and retention, then approve the candidate and [three bodies](M16-review.md#wire-appendix)
separately. Merge, solver and release decisions remain on hold.

## Previous reviews · M14 and M15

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
