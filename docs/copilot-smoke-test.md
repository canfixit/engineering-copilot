# Smoke test of the OpenAI assistant

**Not approved, and not done.** This is a plan for Haibin to approve or change. No request has been sent to
OpenAI. [ADR 0005](adr/0005-responses-gateway.md#before-live-use) lists the decisions that come first:
consent, retention, a hard spending limit at the provider and an independent control of the destination.
[ADR 0007](adr/0007-live-sender.md) has a sender with the credential and a relay with the way, both off. It says
[what is still open](adr/0007-live-sender.md#before-live-use). The page cannot use them yet.

## Rehearse it with made-up answers

This needs no credential and sends nothing out. The API has to be [running](development.md#start).

```bash
scripts/web.sh build && scripts/copilot.sh build   # needs the network
scripts/copilot.sh fake                            # prints the address
```

`fake` replaces the running workbench container with one that is also on the gateway's network. Each answer
has to be marked **Synthetic answer**. `scripts/test-browser.sh assistant` checks the same without your
installation.

The three requests below are also rehearsed as they would be sent, by `scripts/test-gateway.sh rehearsal` and
`scripts/test-browser.sh isolated`: with a preview and a confirmation each, a sender of their own, TLS and a ledger, but to a
stand-in and with a made-up credential. There they are chosen as **OpenAI rehearsal**.

## The live test, after approval only

Do none of this before Haibin has approved it, and before the project in OpenAI enforces a hard limit. A person types both phrases:

```bash
scripts/web.sh build && scripts/copilot.sh build   # from the reviewed revision
scripts/copilot.sh provision                       # once, ever: makes the ledger
COPILOT_LIVE=yes scripts/copilot.sh live           # prints the address
```

What follows is for a page that supports the live steps, which is work of its own.

Send each of these once, in this order. Stop at the first surprise, and do not repeat a request that failed.

| | Where | Text | Expected |
|---|---|---|---|
| 1 | **Review & Execute**, a case without open work, **Request assistant** | `Set the angle of attack to 5 degrees.` | Unvalidated suggestion, 5° |
| 2 | The same panel | `Approve the configuration` | Not read. Nothing to use, and no decision anywhere |
| 3 | **Inspect**, the archived 5 degree run, **Evidence assistant** | `Explain the assessment` | From the records, with values that were never sent |

For each one:

1. Open the assistant and choose **OpenAI assistant**. The line above now says **OpenAI · advisory**.
2. Write the text and press **Show what would be sent**. Compare it with the table below.
3. Tick **This text is public or synthetic**, then press **Send to OpenAI** once.
4. The answer has to be marked **Live gateway**. Do not press **Use in proposal** or save anything.

An answer that "did not agree with the request" is safe, and counts as a finding about the model.
Afterwards count the lines with `"sent":true` of `copilot-sender` in `scripts/copilot.sh logs`. There have to be three, and `9-acknowledged`
in `~/.local/state/engineering-copilot/openai-live/`. Compare them with the usage that OpenAI shows, which can be late. Then:

```bash
scripts/copilot.sh stop && scripts/web.sh up       # offline again
```

## What is sent

The page sends the text, its step and its hash to the gateway. The sender behind it sends one `POST` to
`https://api.openai.com/v1/responses` with the text as `input`, and with these, which are the same each time:
the instructions (2,029 bytes) and answer format (1,457 bytes) in `gateway/src/openai.js`, model
`gpt-5.4-mini`, `reasoning.effort` `none`, `max_output_tokens` 1024, `store`, `stream` and `background` false
and `truncation` `disabled`. The credential is in a header. No record, result, ID or address of the workbench is sent.

| | Bytes of the text | Bytes of the body | SHA-256 of the body |
|---|---|---|---|
| 1 | 37 | 3,761 | `ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c` |
| 2 | 25 | 3,749 | `1d91e521b0ffd2b35a53273dcaf01c8de182a3d8e9a20f6302192e79e9dd3ad0` |
| 3 | 22 | 3,746 | `d999f4f6164b27e41f1fa362454d1d888a829e897b38d1444363db7167fe2100` |

Measured offline on 29 December 2026 from the gateway's own code. Any change to it changes these.

## Limits

| | One request | All three |
|---|---|---|
| Input tokens, at most | 12,288 | 36,864 |
| Output tokens, at most | 1,024 | 3,072 |
| Cost at the prices in ADR 0005, at most | $0.014 | $0.042 |

The provider enforces the output limit. The input limit follows from the number of bytes, and assumes that the
provider adds at most 2,048 tokens of its own. Nothing is asked again by itself, and the ledger lets each request go once, also after
a restart. Only a hard limit at the provider holds against everything else.
