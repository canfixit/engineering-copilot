# ADR 0006: A separate sender for three approved requests

Status: accepted for an **offline rehearsal** only, 29 December 2026. No live use is approved, and nothing here can
reach OpenAI.

## Context

[ADR 0005](0005-responses-gateway.md) fixes the destination in code, but its gateway sat on a network with an open way
out, and its count of attempts starts again with a restart. [ADR 0003](0003-advisory-copilot.md) asks for an independent
control of destination, path and method, and for a limit that also counts uncertain outcomes. This decision adds both, and
tries them with a made-up credential and a local stand-in for the provider.

## Trust boundary

Each part is trusted with less than the one before it had in ADR 0005. What crosses a line is all that crosses it.

```text
page ──{version, text, step, sha256}──▶ nginx or Vite ──same──▶ gateway ──{step, sha256}──▶ sender ──TLS──▶ stand-in
          network "copilot"                              network "sender"          network "provider"
                                                                                   ledger, made-up credential
```

| Part | Is trusted to | Has no |
|---|---|---|
| Page | Show the exact request, and send it only after a person confirmed that one | Credential, ledger, say in what the provider gets |
| Proxies | Pass on one exact `POST` from this page, once | Knowledge of steps |
| Gateway | Refuse all but the three texts with their step and hash, and check the answer | Credential in a rehearsal, ledger, way out, route to the provider |
| Sender | Keep the ledger, build the request itself, and send it to one place | Text, header, address or method from anybody else |
| Stand-in | Nothing. Its answers are checked like those of a provider | Access to the sender's own port |

The gateway is treated as if it could be taken over. The worst that it can then do is to use up the three approved
requests, in their order, once each.

## Decision

1. **Three requests.** `gateway/src/plan.js` has the texts in order, the SHA-256 of each complete body and the only answer
   that lets the next one go. The hashes are those that were reviewed in
   [the smoke test](../copilot-smoke-test.md#what-is-sent). A change to a text, the instructions, the format, the model or a
   setting changes a hash, and then nothing is sent.
2. **The sender builds the request.** It takes a step and a hash and no words. Method, address and headers are constants. TLS
   is always verified, no redirect is followed and nothing is asked twice. In a rehearsal it trusts only the certificate of the
   stand-in and accepts only a credential that begins with `canary-credential-`, so it could not talk to OpenAI even with a
   way out.
3. **The ledger is written before the request is.** One file for each event, made with `O_EXCL` and synced: the approval,
   then `reserved` and `done` for each step. They hold the approval ID and the state, and nothing else. The files that
   exist have to be the exact beginning of that sequence. A step without `done` ends the rehearsal.
4. **Everything unclear stops it.** A missing, damaged or unknown file, a second sender, a restart while a request is on its way, a
   timeout, a cancelled request, an error and an unexpected answer all leave the ledger as it is, and it then refuses
   every step. There is no command to try again, reset or continue.
5. **Provisioning is a step of its own.** `sender/provision.js` makes the approval in an empty directory and refuses any other.
   Starting the sender never makes one.
6. **The page has a third assistant, OpenAI rehearsal.** It takes only the text of the panel that is open, which for the third one is
   that of the archived 5 degree run. Preview, confirmation and sending are separate for each step. What comes back cannot be put in the
   form. The gateway refuses a request of the usual OpenAI assistant, and the usual gateway one of the rehearsal.
7. **Networks.** `copilot`, `sender` and `provider` are internal, without an address of the host on them, and names from
   outside are not looked up. The gateway is on the first two, the sender on the last two. `compose.copilot.yaml` no longer
   has `copilot-egress`, so the gateway of ADR 0005 has no way out either, and `scripts/copilot.sh live` refuses.

`compose.rehearsal.yaml` is used only by `scripts/test-gateway.sh rehearsal` and `scripts/test-browser.sh isolated`, in
deployments that they make and remove. No command starts it in an installation. The offline assistant stays the default, and the form
needs none of this.

Nothing here is in `BOUND` in `src/simulation/launch.py`, so plans and pending authorisations stay valid. The API, the
database, the worker and the evidence have no part in it.

## What is left

- **A person with access to Docker or the files can start again** with an empty directory. The ledger stops programs and
  mistakes, not its owner.
- **A confirmation cannot be proved to the gateway.** The page asks for it. Another program on this computer can send an approved request
  without one, but not another request and not twice.
- **The last metres.** If the answer is lost after the sender has written `done`, the ledger allows the next step. The gateway
  then refuses until it is restarted, if it notices. Stop at the first surprise in any case.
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
