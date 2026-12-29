# ADR 0005: Opt-in gateway to the Responses API

Status: accepted for implementation, 29 December 2026. **Off by default, and not approved for live
use.** No live request has been made. The page and its proxies can use it since the same day.
[ADR 0006](0006-rehearsal-sender.md) takes away the gateway's way out, and rehearses with a separate sender.
[ADR 0007](0007-live-sender.md) gives the credential to that sender, and replaces what is said here about the live gateway.

## Context

[ADR 0003](0003-advisory-copilot.md) accepts an offline assistant, and of a provider only an adapter
without a listener or network. A page cannot hold a credential, so a model can only be asked by a
server of our own. That needs a listener, a way out and one more POST, which ADR 0003 leaves to this
decision.

## Decision

1. **One gateway, in `gateway/`, with one route.** It takes the version 1 input of
   `frontend/src/copilot/contract.ts`, asks once, and answers with a version 1 `Envelope` or a fixed
   error. [Its README](../../gateway/README.md) has the exact interface.
2. **Opt-in at each step.** Only `compose.copilot.yaml` knows it, on top of `compose.web.yaml`. Both of
   its services have a profile. The live one stays disabled, and does not open the credential, unless
   `COPILOT_LIVE` is exactly `yes`.
3. **The answer is not trusted.** The gateway checks it and builds it again from known names and
   checked positions. The page still reads the whole request itself and refuses any other result, as
   ADR 0003 says. An envelope approves, saves and starts nothing.
4. **The credential is a file of the operator**, `~/.config/engineering-copilot/openai_api_key` with mode
   0600. Only the live gateway mounts it, read-only, and it runs as that operator to read it. Any
   permission for others makes it unusable.

### What this replaces in ADR 0003

Only this, and only for this gateway: "no new endpoint, proxy exception", the one-shot container
without a listener or network, and the ban on a credential and a way out. Everything else stays,
including the offline provider as the default, plain text, no storage, no silent change of provider
and every human step. [ADR 0001](0001-controlled-solver-execution.md) and the API are not affected.

### The protected POST

The proxies may pass on one more request, `POST /copilot/v1/interpret`, compared as it was sent. It
stores nothing, but it can cost money and send text away. So it has every rule of a **write** in
[ADR 0002](0002-workbench-workflow.md), and not the looser ones of a comparison:

- The original `Host`, which is `localhost` or `127.0.0.1` with a valid port, sent once.
- One `Origin` equal to it. A missing one is refused too.
- `Sec-Fetch-Site`, if sent, once and `same-origin`. One `Content-Type`, `application/json`.
- No method override, other method, query or other spelling of the path.

nginx and Vite need identical rules, and the gateway checks them again. The proxies must not retry,
store or log a body, and need `copilot:8090` only when a request comes, so that the workbench works
without it. There is no GET.

### The page

- The offline provider is chosen whenever the assistant is opened. A person chooses the other one there.
- For each request the page shows the exact body, what the gateway adds, the model and the token limits. It is sent
  only after a confirmation that the text is public or synthetic, and a separate click. Both count once.
- The page adds `disabled`, `busy`, `spent` and `refused` to the causes of `unavailable` in ADR 0003, each with
  fixed words. It does not show a word of the gateway or the model.
- `X-Copilot-Mode` decides whether an answer is marked synthetic. A `200` without `live` or `fake` is refused.
- Both proxies also refuse a body without a `Content-Length` (411) or with more than 25,000 bytes (413).

## The request

`https://api.openai.com/v1/responses`, a constant. Model `gpt-5.4-mini`, `text.format` with a strict
JSON Schema of the envelope, `reasoning.effort` `none`, `store`, `stream` and `background` false,
`truncation` `disabled`. No tools, conversation, metadata or identifier. TLS is always verified. No
redirect is followed and nothing is asked again.

| Limit | Value |
|---|---|
| Text | 4096 bytes of UTF-8, as in the page |
| Body from the page | 25,000 bytes, because JSON can write a byte as six |
| Input tokens | At most 12,288. Instructions, schema and text count one token per byte, plus 2048 for what the provider adds |
| Output tokens | `max_output_tokens` 1024 |
| Response, envelope | 64 KiB, 8 KiB |
| Time | 9 seconds for all of it. The page gives up after 10 |
| Attempts | One at a time, and 200 until a restart, counted before sending. No automatic restart |

At the listed prices of $0.75 and $4.50 for a million tokens, one attempt costs at most about $0.014
and 200 cost $2.77. That is an estimate and no spending limit, which has to be set at the provider.

Only one completed message with one text counts. A refusal, an incomplete answer, another item, a
wrong type and every status but 200 have a fixed error each. A log line has an outcome, a status and a
duration, never a text, a header or a word of the provider.

## Isolation

- One network of its own, `copilot`, where the proxies reach it. It has no way out, and since ADR 0006 there is no other.
  The gateway is not on the network of the API or PostgreSQL, and publishes no port.
- Not root, read-only, no capabilities, limited memory, CPU and processes. No Docker socket,
  repository, evidence or database. The image is built from `gateway/` alone and has no packages.
- `scripts/copilot.sh fake` serves made-up answers through the same code, without a credential or a way
  out. Its replies have `X-Copilot-Mode: fake`, and the page must label them synthetic.
- Nothing here is in `BOUND`, so plans and pending authorisations stay valid.

## Before live use

Haibin decides each of these. None is decided by this ADR:

- **Consent.** The page must say, before sending, that the text goes to OpenAI. Public or synthetic text only.
- **Retention.** `store: false` does not mean that nothing is kept. OpenAI's page says that logs for abuse
  monitoring are kept for up to 30 days by default.
- **Budget.** A project of its own with a hard spending limit at the provider.
- **Destination.** The code fixes it, but Docker does not. ADR 0003 asks for an independent control of
  destination, path and method, and **there is none yet**.
- **Quality.** Whether the model counts positions well enough is not measured. A wrong one is refused.

## Sources

Read on 29 December 2026: [model](https://developers.openai.com/api/docs/models/gpt-5.4-mini),
[create a response](https://developers.openai.com/api/reference/resources/responses/methods/create),
[structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs),
[errors](https://developers.openai.com/api/docs/guides/error-codes) and
[data](https://developers.openai.com/api/docs/guides/your-data). They do not say how many tokens are added
around a request, or show a whole number with a single allowed value. Only a live request can confirm
that the schema is accepted.

## Consequences

- There is one more container and one more POST to protect, both only for those who opt in.
- The page can fail to get an answer for more reasons. The offline provider and the form need none of it.
- `scripts/test-gateway.sh` checks all of this offline, with a made-up credential and a stand-in for the
  provider.
