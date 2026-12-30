# ADR 0008 — One separately approved diagnostic request

30 December 2026. Offline implementation only. No live approval.

The first M16 series stopped with a reserved first step. Never change or
continue it. A new diagnostic attempt is an independent decision after the
operator reconciles that failure. Its only permitted input is step 1 of the
[reviewed plan](../copilot-smoke-test.md). Preserve the M16.4 diagnostics,
the request body, the validation rules and every ADR 0007 trust boundary.

Use a new UUID for each proposed attempt. Before provisioning or starting,
check the original ledger read-only in an offline container. Require exactly
the approval and the first reservation. The operator verifies that ID against
the incident record. A reservation alone cannot prove a provider response.
Bind the new approval to the prior ID, new UUID, sender image ID and step 1
body hash. Require separate terminal confirmations for provisioning and
startup, then the existing browser confirmation. The prior ledger is never
mounted in the running services.

Keep the new directory outside the repository. Create it exclusively, never
reuse it for provisioning, and reject an inconsistent or missing approval.
The sender accepts one reservation only. Success, failure, ambiguity or
restart after reservation cannot give another allowance. The relay allows
one connection per start. No automatic retry. Keep every attempt directory.
The trusted local owner controls the files and Docker as in ADR 0007.
This design cannot enforce a spending limit or prove external approval.

Use only synthetic data in testing. A live attempt still requires Haibin's
separate decision on the specific revision, attempt, image, request, time
window, retention and spending controls. Stop after one outcome.
