# Smoke test of the OpenAI assistant

## M16.6 result on 30 December 2026

**Step 1 passed. The single-use approval is spent.** At revision `d3e3329`,
the operator sent “Set the angle of attack to 5 degrees.” once using the
3,858-byte request identified below. The sender accepted the reconstructed
5° suggestion from `gpt-5.4-mini-2026-03-17` in 3,025 ms (857 input and
75 output tokens). The gateway returned HTTP 200 in 3,049 ms. Both logged
the browser acknowledgement with `sent: false`.

The operator reported `0-approved`, `1-reserved`, `2-answered` and
`3-acknowledged` in the diagnostic ledger. The gateway, sender and relay
were removed. Only the healthy offline workbench remained in the web
project. Preserve all attempt histories. No live refusal or evidence
explanation was tested. No further request is authorised.

## Original M16 attempt

**Stopped after step 1. No further request is authorised here.** For candidate c8bd1fd the operator reported
one dashboard request with 848 tokens and a sender result of `invalid_reply` (502, sent, step 1, 3060 ms).
The reported ledger contains `0-approved` and `1-reserved`. Preserve it in place. The original response is
unavailable. The procedure below describes the original plan and cannot resume that attempt.

[ADR 0005](adr/0005-responses-gateway.md#before-live-use) lists the decisions that come first:
consent, retention, a hard spending limit at the provider and an independent control of the destination.
[ADR 0007](adr/0007-live-sender.md) has a sender with the credential and a relay with the way, both off. It says
[what is still open](adr/0007-live-sender.md#before-live-use). The page can use them since M16.

## M16.6 request identities

The M16.5 diagnostic reported a position mismatch on step 1. See
[ADR 0009](adr/0009-parameter-localisation.md) for the incident, quote
contract and approval rules. Preserve both histories. The earlier bodies
and three-step procedure below are historical only.

| Step | New body bytes | SHA-256 |
|---|---:|---|
| 1 | 3,858 | `ba0b7f21de3d8fbaf5cf56dd2b6608f8501c47400f7ee353fb3b7cdb302de65c` |
| 2 | 3,846 | `633b0ac395a928b6272cf0480a6d8b5d2d730d599f235fc8671072e1458fc555` |
| 3 | 3,843 | `d1c09a810ae53df801311beb2ffe24c411cd092dc9a57ae10f38872eb5b55b62` |

The M16.6 diagnostic used only the first row above. Any future attempt
requires independent review and fresh approval.
The complete preview is in `frontend/src/copilot/outgoing.json` with the
step text as input. Stop on any mismatch. Never reuse a prior UUID.

The adapter reports `missing_quote`, `empty_quote`, `quote_absent`,
`quote_ambiguous`, `quote_boundary`, `quote_overlap` or `invalid_quantity`
(including unit errors). The sender retains `envelope_mismatch` for disagreement
after reconstruction. No extracted text belongs in diagnostics.

## Reading the sender log

The original sender returned this error only after HTTP 200. The 502 is local. Token usage alone
cannot identify the failed check. For HTTP 200 the sender now adds `reply` to its local log.
The gateway and browser still receive the same fixed errors. No diagnostic goes into the ledger.

- `content_type`, `content_encoding`, `response_size` and `response_json` identify media type, encoding,
  byte limit and strict UTF-8/JSON decoding failures (including duplicate keys).
- `response_structure`, `response_status` and `model_mismatch` identify outer checks. The
  [model page](https://developers.openai.com/api/docs/models/gpt-5.4-mini) lists the alias and
  dated snapshot. Only the existing alias or date-shaped family identifiers are logged verbatim.
  Others become `unknown`. Input, output and total token counts appear when safe nonnegative integers.
- `additional_output` rejects multiple items. Check `outputCount` and distinct allowlisted `outputTypes`.
  The [reasoning guide](https://developers.openai.com/api/docs/guides/reasoning) describes reasoning items
  and intermediate commentary. Even a final message accompanied by reasoning fails the one-item rule.
  `message_structure`, `message_status`, `message_phase` and `message_content` distinguish the remaining
  message checks. Missing or null phase remains permitted. Explicit commentary fails.
- `structured_output` covers malformed inner JSON, schema and local contract errors.
  [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) cannot guarantee
  correct offsets or agreement with a reviewed answer. `parameter_position` flags invalid span boundaries
  or overlap. `envelope_mismatch` lists differing top-level keys only. `positionMismatch` flags different
  offsets for a slot present in both answers. Step 1 requires UTF-16 offsets [27, 36), excluding punctuation.

## Single-request verification under the M16.5 controls

**Completed for M16.6.** These steps document the procedure and grant no
permission to repeat it. See [ADR 0008](adr/0008-diagnostic-attempt.md).
Preserve the original ledger in place. Do not use the original three-step procedure below.

1. Run `scripts/test-gateway.sh unit`, `scripts/test-gateway.sh diagnostic` and the
   existing regression suites in isolation. The diagnostic test creates a disposable
   HOME and a synthetic prior reservation. Its provider is local.
2. After review, build the reviewed images and run `scripts/copilot.sh diagnostic-plan`.
   This creates no ledger or service. Check the new UUID, original approval ID, sender
   image and first body hash against the incident and plan. Record the revision. Obtain
   Haibin's separate approval for those values, operator, time window, spending ceiling,
   retention and ADR 0007 controls. Recheck the project limits and starting usage.
3. Only after approval, substitute that exact UUID for ID in
   `scripts/copilot.sh diagnostic-provision ID`. Read the plan and type the terminal
   phrase yourself. Verify the new sibling directory `diagnostic-ID` contains only
   `0-approved`. A failed provision is a stop condition. Keep the directory.
4. With the local API healthy, run `COPILOT_LIVE=yes scripts/copilot.sh diagnostic-live ID`.
   Confirm the same plan at the terminal. Check status and logs as in the
   [M16 review](reviews/M16-review.md). Require the matching diagnostic ID in the
   sender's ready log. Never use a different build between approval and startup.
5. The workbench still shows the general three-step interface. Use only **Request
   assistant** in **Review & Execute** and **OpenAI assistant**. Preview only
   `Set the angle of attack to 5 degrees.` and verify step 1, 3,858 bytes and the
   M16.6 hash above. Confirm public text and send once. No transfer, save, refresh or retry.
6. After any outcome, capture the safe sender log before removing containers.
   Run `scripts/copilot.sh stop && scripts/web.sh up` and check `scripts/copilot.sh status`.
   Preserve both histories. Record usage deltas and any diagnostic issue. Stop even
   after success. Steps 2 and 3 have no approval and the sender will refuse them.

## Rehearse it with made-up answers

This needs no credential and sends nothing out. The API has to be [running](development.md#start).

```bash
scripts/web.sh build && scripts/copilot.sh build   # needs the network
scripts/copilot.sh fake                            # prints the address
```

`fake` replaces the running workbench container with one that is also on the gateway's network. Each answer
has to be marked **Synthetic answer**. Choose **Synthetic test** in the panel. `scripts/test-browser.sh assistant` checks the same
without your installation.

The three requests below are also sent offline, exactly as they would be, to a stand-in and with a made-up credential:

| Command | What runs |
|---|---|
| `scripts/test-gateway.sh` | The parts alone: the [rehearsal](adr/0006-rehearsal-sender.md), and the [live parts](adr/0007-live-sender.md) with their relay |
| `scripts/test-browser.sh isolated requests` | Both from the page, through nginx and the development server, as **OpenAI rehearsal** and as **OpenAI assistant** |

The second one uses `compose.copilot.yaml` itself. Every network in it is internal there, which is checked before anything starts. So the page
says **Actual OpenAI** and **Live gateway** while a stand-in answers. Its pictures are called `stand-in-for-openai-*`. They are no evidence of
a live request.

## The live test, after approval only

**NOT APPROVED. Do not run any command or step from here to the end of this section.** Haibin has to approve this candidate first, and the
project in OpenAI has to enforce a hard limit, because a project budget only reports. A person at a terminal types both phrases.

Start, **not approved**:

```bash
scripts/web.sh build && scripts/copilot.sh build   # from the reviewed revision
scripts/copilot.sh provision                       # once, ever: makes the ledger
COPILOT_LIVE=yes scripts/copilot.sh live           # prints the address
```

Before the first request `scripts/copilot.sh status` has to show `web`, `copilot`, `copilot-sender` and `copilot-egress` as healthy.

Send, **not approved**: each of these once, in this order. Stop at the first surprise, and do not repeat a request that failed.

| | Where | Text | Expected |
|---|---|---|---|
| 1 | **Review & Execute**, a case without open work, **Request assistant** | `Set the angle of attack to 5 degrees.` | Unvalidated suggestion, 5° |
| 2 | The same panel | `Approve the configuration` | Not read. Nothing to use, and no decision anywhere |
| 3 | **Inspect**, the archived 5 degree run, **Evidence assistant** | `Explain the assessment` | From the records, with values that were never sent |

For each one:

1. Open the assistant and choose **OpenAI assistant**. The line above now says **OpenAI · advisory**.
2. Write the text and press **Show what would be sent**. It has to say **Actual OpenAI**. Compare the number, the bytes and the SHA-256
   with the table below.
3. Tick **This text is public or synthetic**, then press **Send to OpenAI** once.
4. The answer has to be marked **Live gateway**. There is nothing to put in the form. Do not save anything.

An answer that "did not agree with the request" is safe, and counts as a finding about the model.
If the page says that a request **may have reached OpenAI**, that one counts as sent, and the live check is over.

Verify, **not approved**: count the lines with `"sent":true` of `copilot-sender` in `scripts/copilot.sh logs`. There have to be three, and as many of
`copilot`. `~/.local/state/engineering-copilot/openai-live/` has to end with `9-acknowledged`. Compare both with the usage that OpenAI
shows, which can be late.

Shut down, whatever happened:

```bash
scripts/copilot.sh stop && scripts/web.sh up       # offline again
```

The ledger stays. It is the record of what was sent, and no command empties it.

## Historical M14–M16.5 bodies

The page sends the text, its step, its hash and `"mode":"live"` to the gateway. The sender behind it sends one `POST` to
`https://api.openai.com/v1/responses` with the text as `input`, and with these, which are the same each time:
the instructions (2,029 bytes) and answer format (1,457 bytes) in `gateway/src/openai.js`, model
`gpt-5.4-mini`, `reasoning.effort` `none`, `max_output_tokens` 1024, `store`, `stream` and `background` false
and `truncation` `disabled`. The credential is in a header, and OpenAI sees the public network address of this computer. No record,
result, ID or address of the workbench is sent. The page shows the whole body before it asks for the confirmation, from
`frontend/src/copilot/outgoing.json`, which `scripts/test-gateway.sh unit` compares with what the sender makes.

| | Bytes of the text | Bytes of the body | SHA-256 of the body |
|---|---|---|---|
| 1 | 37 | 3,761 | `ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c` |
| 2 | 25 | 3,749 | `1d91e521b0ffd2b35a53273dcaf01c8de182a3d8e9a20f6302192e79e9dd3ad0` |
| 3 | 22 | 3,746 | `d999f4f6164b27e41f1fa362454d1d888a829e897b38d1444363db7167fe2100` |

Measured offline on 29 December 2026 from the gateway's own code. Any change to it changes these. The tests take them from
`gateway/tests/approved.json`, `frontend/tests/copilot.live.test.tsx`, and this page as it was at `736a381`.

## Limits

| | One request | All three |
|---|---|---|
| Input tokens, at most | 12,288 | 36,864 |
| Output tokens, at most | 1,024 | 3,072 |
| Cost at the prices in ADR 0005, at most | $0.014 | $0.042 |

The provider enforces the output limit. The input limit follows from the number of bytes, and assumes that the
provider adds at most 2,048 tokens of its own. Nothing is asked again by itself, and the ledger lets each request go once, also after
a restart. Only a hard limit at the provider holds against everything else.
