# ADR 0006: A separate sender for three approved requests

Status: accepted for an **offline rehearsal** only, 29 December 2026. No live use is approved, and nothing here can
reach OpenAI. Corrected on the same day after the review of M15: [receipts](#receipts) and what `sent` means.
[ADR 0007](0007-live-sender.md) decides what is open [below](#before-live-use), for a live sender that is off and not approved.

## Context

[ADR 0005](0005-responses-gateway.md) fixes the destination in code, but its gateway sat on a network with an open way
out, and its count of attempts starts again with a restart. [ADR 0003](0003-advisory-copilot.md) asks for an independent
control of destination, path and method, and for a limit that also counts uncertain outcomes. This decision adds both, and
tries them with a made-up credential and a local stand-in for the provider.

## Trust boundary

Each part is trusted with less than the one before it had in ADR 0005. What crosses a line is all that crosses it.

```text
page ──{version, text, step, sha256}──▶ nginx or Vite ──same──▶ gateway ──{step, sha256}──▶ sender ──TLS──▶ stand-in
page ◀──envelope, receipt── nginx or Vite ◀──same── gateway ◀──envelope, receipt── sender ◀──TLS── stand-in
page ──{version, step, sha256, receipt}──▶ nginx or Vite ──same──▶ gateway ──{step, sha256, receipt}──▶ sender
          network "copilot"                              network "sender"          network "provider"
                                                                                   ledger, made-up credential
```

| Part | Is trusted to | Has no |
|---|---|---|
| Page | Show the exact request, send it only after a person confirmed that one, and acknowledge an answer that it has checked | Credential, ledger, say in what the provider gets |
| Proxies | Pass on one exact `POST` from this page, once. An acknowledgement is the same `POST` with another body | Knowledge of steps or receipts |
| Gateway | Refuse all but the three texts with their step and hash, check the answer, and pass on its receipt and the acknowledgement | Credential in a rehearsal, ledger, way out, route to the provider |
| Sender | Keep the ledger, build the request itself, send it to one place, and make and check receipts | Text, header, address or method from anybody else |
| Stand-in | Nothing. Its answers are checked like those of a provider | Access to the sender's own port |

The gateway is treated as if it could be taken over. The worst that it can then do is to use up the three approved
requests, in their order, once each. It sees the receipts, so it could acknowledge an answer that no page has.

## Decision

1. **Three requests.** `gateway/src/plan.js` has the texts in order, the SHA-256 of each complete body and the only answer
   that lets the next one go. The hashes are those that were reviewed in
   [the M16.6 request identities](../copilot-smoke-test.md#m166-request-identities). A change to a text, the instructions, the format, the model or a
   setting changes a hash, and then nothing is sent.
2. **The sender builds the request.** It takes a step and a hash and no words. Method, address and headers are constants. TLS
   is always verified, no redirect is followed and nothing is asked twice. In a rehearsal it trusts only the certificate of the
   stand-in and accepts only a credential that begins with `canary-credential-`, so it could not talk to OpenAI even with a
   way out.
3. **The ledger is written before the request is.** One file for each event, made with `O_EXCL` and synced: the approval,
   then `reserved`, `answered` and `acknowledged` for each step. They hold the approval ID and the state, and nothing else. The
   files that exist have to be the exact beginning of that sequence. A step that is not `acknowledged` lets no other one go.
   An event counts only if every byte of it was written and synced. If not, its file is emptied, which damages the ledger.
   Whoever adds one first makes the file `changing` with `O_EXCL`, before reading the ledger, and removes it after the last sync.
   While it is there, every other sender refuses, because what it can read may not be on the disk yet. After a failure or a
   lost process it stays, and the ledger has stopped. (Added after the review of M16.)
4. **Everything unclear stops it.** A missing, damaged or unknown file, a second sender, a restart before the acknowledgement, a
   timeout, a cancelled request, an error, an unexpected answer and a lost one all leave the ledger without the next event, and
   it then refuses every step. There is no command to try again, reset or continue.
5. **Provisioning is a step of its own.** `sender/provision.js` makes the approval in an empty directory and refuses any other.
   Starting the sender never makes one.
6. **The page has a third assistant, OpenAI rehearsal.** It takes only the text of the panel that is open, which for the third one is
   that of the archived 5 degree run. Preview, confirmation and sending are separate for each step. What comes back cannot be put in the
   form. The gateway refuses a request of the usual OpenAI assistant, and the usual gateway one of the rehearsal.
7. **Networks.** `copilot`, `sender` and `provider` are internal, without an address of the host on them, and names from
   outside are not looked up. The gateway is on the first two, the sender on the last two. `compose.copilot.yaml` no longer
   has `copilot-egress`, so the gateway of ADR 0005 has no way out either, and `scripts/copilot.sh live` refuses.

### Receipts

A verified answer is not the end of a step, because it can still be lost on its way to the person. So the sender waits for the page:

1. After the one expected answer the sender writes `answered`. Then it makes a receipt, 32 random bytes as hexadecimal
   digits, and keeps it in memory with the approval and the step that it is for. It is never stored or logged.
2. The receipt goes to the page next to the envelope, as the header `X-Copilot-Receipt`.
3. The page checks the envelope as ever: it has to be exactly what the page reads in the same words itself. Only then, and only if
   nobody cancelled, left or waited too long, it sends the acknowledgement. This is `POST /copilot/v1/interpret` again, with exactly
   `{"version":1,"step":…,"sha256":"…","receipt":"…"}`. It has no words, and the proxies need no other rule for it.
4. The gateway checks its form and passes step, hash and receipt to `POST /received` of the sender, which has no code that
   leads to the provider.
5. The sender compares them with what it has in memory, forgets the receipt, compares the approval with the one in the ledger, and
   writes `acknowledged`. Only now can the next step be reserved, after a preview and a confirmation of its own.
6. The page shows the answer after it heard that. Otherwise it says that the rehearsal cannot go on, and sends nothing more.

A receipt that was made up, belongs to another step or approval, was used before, or is from before a restart of the sender is refused
with `stale_receipt` and changes nothing. A restart between answer and acknowledgement therefore ends the rehearsal, even if the page has the
answer. That is on purpose: nothing is asked again, and there is no other way to go on.

### What the logs say

Gateway and sender write a line for each request, with `sent`. It is `false` only if the provider was certainly not asked because of
that request. The sender knows: it is `true` from the moment at which the step is reserved. It says so in each error,
whatever the code is, because `stopped` can mean a refusal before the request or a disk that failed after it. The gateway takes
`false` only from such an answer. If it is missing or not understood, `sent` stays `true`. An
acknowledgement has `acknowledges` with its step, and is never sent to the provider.

### Where it runs

`compose.rehearsal.yaml` is used only by `scripts/test-gateway.sh` and `scripts/test-browser.sh isolated`, in
deployments that they make and remove. No command starts it in an installation. The offline assistant stays the default, and the form
needs none of this.

Nothing here is in `BOUND` in `src/simulation/launch.py`, so plans and pending authorisations stay valid. The API, the
database, the worker and the evidence have no part in it.

## What is left

- **A person with access to Docker or the files can start again** with an empty directory. The ledger stops programs and
  mistakes, not its owner.
- **A confirmation cannot be proved to the gateway.** The page asks for it. Another program on this computer can send an approved request
  without one, but not another request and not twice.
- **The last message.** The page can miss that its acknowledgement was recorded. It then says that the rehearsal cannot go on, but
  the ledger allows the next step. No answer is in doubt then: the page had checked it. Stop at the first surprise in any case.
- **An acknowledgement is from the page, not from a person.** It says that the answer arrived and was right, not that somebody read it.
- **A stand-in proves nothing about OpenAI**: not that it accepts the schema, how the model answers, what it costs, which
  limits hold, or what is kept.

## Before live use

Haibin decides each of these, besides those in [ADR 0005](0005-responses-gateway.md#before-live-use). None is prepared here:

- **Credential.** Whether the sender owns it instead of the gateway, and as which user. Until then the setting of ADR 0005 stays
  as it was, unused.
- **Way out.** What lets the sender, and only it, reach `api.openai.com:443`. Docker cannot limit that by name, so it needs a
  control outside the container.
- **Trust.** The public certificate authorities instead of the stand-in's certificate.
- **Ledger.** Where it is kept, and who provisions it.
