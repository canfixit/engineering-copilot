# M15 · Controlled OpenAI rehearsal

**Ready for offline implementation only.** Start from the reviewed M14
integration `736a3819` in an isolated worktree. Preserve the active checkout
and the existing engineering-copilot API project. No real credential access,
provider traffic, solver, pending plan changes, merge, push or release.

## 1. Restrict the three requests

Claude Code should add a rehearsal mode for the three exact texts in the
[M14 review](reviews/M14-review.md). Use the reviewed provider body hashes
in that tree's `docs/copilot-smoke-test.md` as independent fixtures. Require
the existing preview and separate consent each time. Reject changed text,
settings or order. Reserve each attempt atomically before dispatch. Keep
only the approval ID and attempt state in isolated durable storage.
Fail closed on missing or corrupt state, restart during dispatch, timeout
or ambiguous completion. No automatic retry or fresh allowance on restart.

## 2. Enforce the destination independently

Document the trust boundary before coding. Keep the gateway on internal
networks only. Use a separate constrained sender that constructs only
`POST https://api.openai.com/v1/responses`, verifies TLS, refuses redirects
and accepts no caller-supplied destination or headers. Restrict its inputs
to the three approved requests. Prove the gateway has no alternate route.
Use only fake credentials and an isolated local provider double. Keep any
change to real credential ownership or network exceptions pending Haibin's
decision. Preserve the default offline startup and manual workflow.

## 3. Demonstrate and stop

Run the repository Docker scripts in WSL on the same candidate revision.
Run frontend, workflow and browser suites sequentially. Include engineering,
gateway, both proxies and recorded, isolated and assistant browser checks.
Record exact revision, counts, exits and gaps. Require these observations.

| Scenario | Expected outbound attempts at the fake provider |
|---|---|
| Offline startup, preview, edit after confirmation or cancel before send | Zero |
| Double click or concurrent duplicate | At most one for that step |
| Three valid confirmed steps in order | Exactly three total, each body matches its fixture |
| Fourth send or replay after restart | Zero additional |
| Timeout after dispatch or uncertain state | No retry and no next step |
| Wrong method, destination, path or changed body | Zero to an unapproved target, no forwarding of the invalid request |

Verify synthetic labels, unchanged database and evidence, absence of
credential canaries and no external traffic. Codex reviews the candidate.
Report separately what remains unverified about provider limits, retention
and actual model behaviour. Stop before any live send for Haibin's decision.
