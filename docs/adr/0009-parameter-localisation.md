# ADR 0009 — Localise verbatim provider quotes in the sender

30 December 2026. M16.6 candidate for independent review. No live approval.

## Evidence and scope

A reported diagnostic on step 1 returned one message from
`gpt-5.4-mini-2026-03-17` with 848 input and 78 output tokens in 3166 ms.
The sender rejected it with 502, `envelope_mismatch`, only `slots` different
and `positionMismatch` true. That establishes disagreement about positions.
The response and actual offsets are unknown. The offset error in the tests
is synthetic. Keep the original stopped series and all later attempts intact.

This supersedes only the direct provider span requirement and fixed provider
body references in ADRs 0003 and 0005–0008. Study isolation, the internal
v1 envelope, browser protocol, authorisation, evidence and execution rules
remain in force. There is no fallback to the historical wire format.

## Decision

Use strict Structured Outputs named `copilot_quotes_v2`. The envelope version
field stays 1. Each required slot is null or a closed object with one string
`quote`. Copy the complete signed value and original unit or mesh name exactly.
All other fields, intent rules, model, endpoint, limits and transport settings
stay unchanged. No tools, storage or automatic retries.

After strict JSON and size checks the adapter searches the unmodified text
twice for each fragment (second search from the first index plus one).
Require a unique literal occurrence, well-formed UTF-16, at most 4096 UTF-8
bytes, intact token boundaries and disjoint spans. JavaScript string indices
give UTF-16 positions directly. The end is the start plus the quote length.
For step 1, `{"quote":"5 degrees"}` becomes `{"start":27,"end":36}`.

Compose supplies the existing pure workbench grammar as a named build context.
Only `grammar.ts` is copied from it. This lets the adapter check quantities and
units with the same parser, without a runtime mount or new dependency.
The original spelling supplies provenance. No parsed number becomes an input.
The adapter validates the reconstructed v1 envelope. The sender still requires
the reviewed answer, and the browser independently checks the whole request,
including negation and unsafe clauses, and the available API template choices.
Synthetic gateway tests deliberately exercise disagreement at the browser.

Conservative rejection includes a quote that also occurs inside another
quantity, such as `1 m` in `1 metre`. The offline grammar is unchanged.
A long quote may exhaust the unchanged output budget. Incomplete answers
fail closed. Only an approved live check can establish provider acceptance.

## Request identity

[Candidate fixtures](../../gateway/tests/requests-m166.json) bind the three
new bodies. The original [M14 fixture](../../gateway/tests/approved.json)
and [M16 appendix](../reviews/M16-review.md#wire-appendix) remain historical.
No hash translation, upgrade in place or ledger reset is permitted.

The old general approval stored just a UUID and state. New general approvals
also require `plan`, SHA-256 over the concatenated ASCII lowercase body hashes
in step order, without separators. Only the read-only prior-reservation check
accepts an old approval with exactly its first reservation. It grants no send.
ADR 0008 diagnostics still require a fresh UUID, prior ID, image ID and current
first hash, exclusive provisioning, both terminal confirmations and the page
confirmation. One reservation ends the allowance regardless of outcome.
