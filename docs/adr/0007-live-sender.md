# ADR 0007: The live sender and its only way out

Status: accepted for an **offline candidate** only, 29 December 2026. Off by default, and **not approved for live use**.
No request has been sent to OpenAI, and no real credential was opened. [Haibin decides first](#before-live-use).

## Context

[ADR 0006](0006-rehearsal-sender.md) rehearses three approved requests with a separate sender, and leaves four things
open: who has the credential, what lets the sender out, whom it trusts, and where the ledger is. This decides them, for the
existing OpenAI project and `gpt-5.4-mini` on the Responses API. It adds no other request and no ability of the assistant.

## Trust boundary

```text
page ──▶ nginx or Vite ──▶ gateway ──{step, sha256}──▶ sender ══TLS══▶ relay ══the same TLS══▶ api.openai.com:443
         "copilot"                  "sender"          credential,  "egress"           "outside"
                                                      ledger
```

`copilot`, `sender` and `egress` are internal networks, without an address of the host. Only the relay is on `outside`.

| Part | Is trusted to | Has no |
|---|---|---|
| Gateway | What it does in ADR 0006, for requests that say that they are live | Credential, ledger, way out, route to the relay |
| Sender | Keep the ledger, build the request, check the certificate of the provider | Way out but the relay, say in where that leads |
| Relay | Pass on encrypted bytes to one destination, and end everything else | Credential, ledger, mount, view of the request or the answer |

## Decision

1. **The sender alone has the credential.** It is `~/.config/engineering-copilot/openai_api_key`, mounted read-only while the
   sender runs. The sender runs as the user and group of the person who starts it, and refuses a file that others can read. It
   refuses root before it opens anything, and so do `provision` and `live`. The gateway of [ADR 0005](0005-responses-gateway.md) no longer has it, nor code to ask a provider itself.
2. **The destination is held outside the sender.** `gateway/egress/` connects to `api.openai.com:443`, a constant, and cannot be
   told another. It reads the first message of TLS, which is not encrypted, and passes on nothing unless that names exactly
   `api.openai.com`, once, without an encrypted name beside it. This matters because many sites can share an address. HTTP, `CONNECT` and
   any other name are ended before a connection is made. Until a restart it makes 3 connections, each with at most 16 KiB out,
   128 KiB back and 10 seconds.
3. **TLS is that of the provider, from end to end.** The sender checks the certificate for `api.openai.com` against the public authorities
   that come with Node. Only the address it connects to is that of the relay.
4. **Method, path, headers and body are the sender's.** They are the constants of ADR 0006 and the three hashes of `gateway/tests/approved.json`,
   which did not change. Nobody who asks can influence them. No redirect is followed and nothing is asked twice.
5. **The ledger is `~/.local/state/engineering-copilot/openai-live/`**, with the files and rules of ADR 0006. A person makes it once with
   `scripts/copilot.sh provision`. Starting never makes one, and no command empties, repairs or replaces it.
6. **Off by default.** All three parts have the profile `live`. The gateway answers `disabled`, and the other two end, unless
   `COPILOT_LIVE` is exactly `yes`. `scripts/copilot.sh live` also wants the approval, a terminal and a typed phrase. Before it asks for
   the phrase, a container without a network or the credential reads the ledger. An empty, damaged, stopped or used up one starts nothing. The phrases of
   `provision` and `live` differ, and both change with the requests in the image. Do not automate them.
7. **A live request says so.** The page has to send `"mode":"live"` next to the step. Without it the live gateway refuses, so a request that a
   person confirmed as a rehearsal is never sent to OpenAI. The answers have `X-Copilot-Mode: live`.

The three texts, the receipts, the acknowledgement and what `sent` means in the logs stay as in ADR 0006. A live gateway takes no other text.
All of it is in `compose.copilot.yaml` and `gateway/`. None of it is in `BOUND` in `src/simulation/launch.py`.

### The page

Added with M16.2 on the same day. The panel has four assistants, and starts with the first one each time it is opened:

| Choice | Before sending it says | Takes | Counts only an answer in the mode |
|---|---|---|---|
| Offline assistant | That nothing is sent | Any words | None is asked |
| Synthetic test | **Synthetic test** | Any words | `fake` |
| OpenAI rehearsal | **Synthetic rehearsal** | The three requests | `rehearsal` |
| OpenAI assistant | **Actual OpenAI** | The three requests, with `"mode":"live"` | `live` |

- What was called OpenAI assistant before sent any words. Only the gateway with made-up answers takes those, so it is now called what it is.
- For an approved request the page shows its own `POST` and the complete body for the provider, whose SHA-256 is the approved one. The
  confirmation is for one sending of that. For the live one it also names the credential, the network address, the cost and how long OpenAI can keep it.
- After a failure of a live request it says whether that may have reached OpenAI. It says so unless the answer proves the opposite.
  An error proves it only if its code, status and mode belong together as in the [table](../../gateway/README.md#interface),
  and if no key is in it twice.
- The answer to an approved request can be read and not put in the form. Nothing in the panel approves, saves, checks, queues or runs anything.

The proxies need no other rule. `mode` is a key in the same `POST`.

## What the relay cannot do

ADR 0003 asks for an independent control of destination, path **and method**. Only the destination is held outside the sender. The
sender is the control of path and method for the page, the proxies and the gateway, but nothing here checks the sender itself.

That is not an oversight. Path and method are inside TLS. A relay that checks them has to end TLS, and would then see the credential, which only
the sender may have. Both cannot be had at once. A sender that was taken over could use the credential for other requests to
`api.openai.com`, within the limits of the relay. What can limit that is at the provider: a key whose permissions allow only
the Responses API. Haibin has to accept this or choose otherwise.

## Before live use

Live use stays blocked until Haibin has decided each of these:

- **A separate approval** of this candidate, its review and the three requests.
- **A hard limit at the provider**, as ADR 0005 asks. A project budget is soft: it reports and does not stop. OpenAI's page on
  projects describes a setting of its own, **Enforce a hard limit**, and says that spending can still slightly exceed it. A prepaid balance is no
  limit either, by OpenAI's own words. Nobody has checked what is set in this project, and nothing here can.
- **The path and method** of a sender that was taken over, as above, and a restricted key.
- **Retention.** Logs for abuse monitoring are kept for up to 30 days by default. `store: false` is not said to change that.

## What is left

- **The relay itself can go anywhere.** Docker cannot limit a network by name. The relay has nothing worth taking, but it is a program with a way out.
- **The name is looked up by the DNS of the host.** A wrong answer leads to a server without the right certificate, and the sender ends it. That uses up the step.
- **The limits of the relay start again with it.** The ledger does not.
- **An approval does not name the requests.** `live` therefore shows them again, and its phrase depends on them.
- **The page cannot tell what is behind a live gateway.** It repeats the mode that the gateway says. In the tests that is a stand-in.
- **What is left of ADR 0006** still holds: whoever has the files can start again, and a stand-in proves nothing about OpenAI.

## Sources

OpenAI's documentation, read on 29 December 2026 without any request to the API:

- [Model](https://developers.openai.com/api/docs/models/gpt-5.4-mini): the ID, `v1/responses`, structured outputs, effort `none`, and $0.75 and $4.50 for a million tokens.
- [Authentication](https://developers.openai.com/api/reference/overview): `Authorization: Bearer`.
- [Create a response](https://developers.openai.com/api/reference/python/resources/responses/methods/create): the parameters exist at the top of the body. `truncation` seems to be
  marked as deprecated, with `disabled` still accepted as its default. It stays, because a change would need new hashes and a new review.
- [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs): `enum`, `anyOf`, `$defs`, and every key required.
- [Projects](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform), [prepaid billing](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing),
  [data](https://developers.openai.com/api/docs/guides/your-data) and [permissions](https://developers.openai.com/api/docs/guides/rbac.md), which has one entry for creating responses.

Those pages are long and were read in part. Not confirmed there: the exact form of `text.format` in the reference, the values of `phase`, and whether a
key can be limited to creating responses alone. Only a live request can show that the schema is accepted.

## Consequences

- `scripts/test-gateway.sh live` and `denied` run these very parts, with a made-up credential, a stand-in for OpenAI and no way out.
  `scripts/test-browser.sh isolated` does it from the page, through both proxies. Both start them with `scripts/stand-in.sh`.
- One more small program has to be kept right, in exchange for a destination that the sender cannot choose.
