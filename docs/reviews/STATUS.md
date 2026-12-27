# M10.5 · Local workbench workflow

Updated 2026-12-27 11:20 UTC. Codex maintains this page from task handoffs in
the milestone worktree.

**Overall progress** · In progress. [M10.4 passed](M10.4-review.md) at
`2a68981`. Its review is included in the verified starting HEAD
`47c006d5c6a250d7f06e60ba050996ed7aad0674`. The write boundary is defined.
Implementation and independent acceptance remain open.

| Task or work remaining | Owner | State |
|---|---|---|
| #15 · Boundary, architecture and status | Codex | Complete, self-reviewed |
| Mirror proxy rules and protect direct API | Assignment pending handoff | Open |
| Shared client, proposals and execution review | Assignment pending handoff | Open |
| Isolated integration, browser regression and independent review | Assignment pending handoff | Open |

## Decisions and blockers

[ADR 0002](../adr/0002-workbench-workflow.md) limits workflow POSTs to the
listed operations. Comparison remains separate. Local labels are unauthenticated.
[ADR 0001](../adr/0001-controlled-solver-execution.md) retains the terminal
worker, exact plan and mandatory typed approval.

No blocker for documentation. Write rollout needs direct API protection for
bodyless validate and queue as well as proxy enforcement. Backend application
code is bound. Stop for Haibin before any edit affecting pending authorisations.
No personal database was consulted. Pending execution state is unknown.

## Test summary

#15 · Both ancestry checks exited 0. On `47c006d` plus the documentation edits,
`scripts/test.sh` exited 1 without Docker image access, then 0 with Docker
access (110 tests in 38.740 s). The staged diff passed `git diff --cached
--check`. Only documentation changed. No runtime suite for the proposed
controls has run. No solver run or new engineering evidence.
