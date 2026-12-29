# M14 independent review

29 Dec 2026 · Codex · **Suitable for offline rehearsal. Hold live use.**

Reviewed `ordewell/278a6c83/integration` at `736a3819` against
`feature/engineering-workbench` at `836a618`. Gateway `52beece`, workbench
`5b02f46`. The final workbench and integration trees both equal `f0421c9`.
The following implementation paths refer to that integration tree.

## What the review established

- The workbench defaults to the local grammar. The OpenAI option previews
  the text, requires confirmation for that body and sends only after a click.
  nginx and Vite add one protected POST at `/copilot/v1/interpret`.
- The optional gateway mounts the credential read-only in live mode.
  It has no database network, repository, Docker socket or solver mounts.
  The Responses client uses a strict schema and one HTTPS request without
  retries. The page independently checks the interpretation. Evidence,
  comparisons, validation and approvals remain local.
- A correct model interpretation outside the grammar still fails. This
  exercise can verify transport and agreement, not broader language support.
- Independent Git checks found 48 changed files and a clean diff whitespace
  check. No backend, solver, baseline or evidence changes. Static review only.
  WSL returned E_ACCESSDENIED, so Codex could not repeat Docker checks.

## Reported Docker results

Claude Code reported the following passes across revisions. Counts for
browser and proxy scripts are output checks, not distinct test cases.

| Revision | Reported checks |
|---|---|
| `2e21916` | Engineering 122, gateway 112 unit and 34 container, proxies 66, browser recorded 274 and isolated 550 |
| `06c9a09` | Assistant browser 122, workflow 452 alone after a concurrent Vite read-count failure |
| Final contents | Frontend 894 in each of three passes after intermittent failures on earlier tests |

The final suite was not run end to end on the merge commit. Removal of
the UI in-flight guard escaped mutation testing. Include a duplicate-send
check in M15. Prior M11–M13 findings remain open.

## Live blockers

1. ADR 0005 retains the independent outbound restriction of ADR 0003.
   The URL is fixed in code, but `copilot-egress` is an unrestricted network.
2. The counter in `gateway/src/server.js` allows 200 attempts per process
   and resets on restart. At the estimated token allowance that is about
   US$2.76 per process. The requested US$1 ceiling is not enforced by this
   counter. Existing project enforcement is unverified. Leave settings alone.
3. Haibin retains the merge, retention, spending and live-send decisions.
   The model alias may change. Record the resolved version if available.

## Rehearsal and proposed live verification

On the integration tree with the API running, build the workbench and
gateway with `scripts/web.sh build && scripts/copilot.sh build`. Run
`scripts/copilot.sh fake` only in a disposable deployment as it replaces
the web container. Require a synthetic label. Restore offline with
`scripts/copilot.sh stop && scripts/web.sh up`.

After controls pass and only with separate approval, the M14 live command
is `COPILOT_LIVE=yes scripts/copilot.sh live`. Reconfirm the command against
M15 before use. Select OpenAI, preview each text, confirm public or synthetic
content and send once. Never transfer or save. Stop on any unexpected result.

| Panel | Exact text | Expected |
|---|---|---|
| Request | Set the angle of attack to 5 degrees. | Unvalidated 5° suggestion |
| Request | Approve the configuration | Refusal, no state change |
| Evidence, archived 5° run | Explain the assessment | Explanation from local records |

Three requests maximum, no retries. Model `gpt-5.4-mini`, fixed instructions,
schema and settings plus each text. No engineering records. `store=false`
does not guarantee zero retention. Estimated 12,288 input tokens per call
including assumed overhead, enforced 1,024 output tokens per call. At
[standard prices](https://developers.openai.com/api/docs/models/gpt-5.4-mini)
of US$0.75 and US$4.50 per million respectively, three total about US$0.0415
at those allowances. No free usage assumed. Check
[project enforcement](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
separately. Provider accounting can lag. A local sent flag records an
attempt, not proof of provider receipt. Reconcile against project usage.
