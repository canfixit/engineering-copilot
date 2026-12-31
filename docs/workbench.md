# Workbench

A web interface to the [API](api.md), for one person on one computer. **Inspect** and
[**Compare**](#comparison) only read. [**Review & Execute**](#review--execute) records projects,
cases, proposals, attempts and the decisions about them. Nothing in it can start a solver. A person
does that at a terminal, with an approval typed there.

![The archived 5 degree run](images/workbench/archived-pressure.webp)

A [captioned demonstration](workbench-demo.md) shows it: the computed answer, a request in words, an attempt that waits at
the terminal, and then the archived results. The page has the transcript. The video is not in the repository.

## Start

The API has to be [running](development.md#start), with the archived results imported. The
[quick start](../README.md#see-the-results-in-the-workbench) has every step from a fresh clone. There is no
authentication: read the [limits](known-limitations.md#application) first.

```bash
scripts/web.sh build     # needs the network
scripts/web.sh up        # http://127.0.0.1:8080
scripts/web.sh stop      # the API and the database are not touched
```

Set `WEB_PORT` in `.env` if 8080 is in use. After changing the source, run `build` and `up`
again.

## What it shows

| Area | Contents |
|---|---|
| Left | Projects, cases and recorded runs, with origin and execution status |
| Centre | The run's states, recorded values and figures |
| Right | Configuration with units, assessment, engineering warnings |
| Bottom | Convergence criteria and independent checks, evidence files, events, provenance, revisions |

The address contains the selected case and run, so a view can be bookmarked. **Refresh** reads
everything again.

### States

These are separate facts, and none is derived from another:

| | Meaning |
|---|---|
| Origin | `Archived`, `Executed` or `Synthetic`. [What they mean](execution.md#evidence-and-provenance) |
| Execution | Whether the solver ended without an error. `Completed` is deliberately not green. |
| Numerical convergence | Whether the [acceptance criteria](../README.md#acceptance-criteria) were met |
| Physical validation | `Not validated` for every run so far |

A synthetic run has a banner, a dashed frame around its figures and a label in the explorer.

### Figures

**Charts** are drawn in the browser from the CSV evidence of the selected run, and of no other:

| Chart | Source |
|---|---|
| Initial residuals, logarithmic scale | `history-<angle>.csv` |
| Cl and Cd, one chart each | `history-<angle>.csv` |
| Surface Cp against x/c, suction upwards | `wall-<angle>.csv` |
| Wall y+ against x/c | `wall-<angle>.csv` |

Point at a chart to read the recorded values in view. Click, or focus the chart and use the arrow
keys, to keep a reading and write its exact values. A second click or **Clear reading** removes it.

Drag to zoom into a box, or choose **Pan** to move the chart by dragging or with the arrow keys.
Click a name in the legend to hide its curve. The expanded chart shows the same range and curves.
**Reset**, `0` or a double-click shows everything again.

**Final window** shows the iterations the convergence criteria were applied to. It is offered only
if the assessment recorded values for that window and the history has every assessed iteration.
Otherwise the chart says why not, and still shows the history there is.

The surface charts mark the suction peak if the assessment recorded a warning about it, at the
recorded position. The dashed line at y+ 30 is the limit the assessment counts faces against.

**Recorded figures** are the images stored with the run. The baseline's convergence and surface
figures draw both 0° and 5°. Their names and a note say so, whichever run is selected.

**Expand** opens a chart or an image in a large view, which can fill the screen. Images zoom and
pan there without changing their proportions or leaving the frame. A field image shows a copy of its own colour scale
while zoomed in. The file, its origin and its hash stay visible.

A CSV is drawn whole or not at all. If a line is malformed, or an iteration is missing, the
workbench names the line and draws nothing. A zero cannot appear on a logarithmic scale, so the
chart says how many there are. A value with no drawable neighbour is a dot.

### Comparison

**Compare** in the header shows two runs side by side. Choose the case and run of each. They can
belong to different cases, and every recorded run is offered. The address contains both, in order.
**Inspect** returns to the individual view.

The [API](api.md) alone decides whether two runs can be compared, and calculates the differences.
They are the other run minus the reference run. **Swap** exchanges the two and asks the API again.

| Answer | What is shown |
|---|---|
| Compared | Cl and Cd of both runs, the signed differences, and the relative ones as percentages, with exact values. Where the API gives no relative difference, its reason. |
| Withheld | Every reason and failed check, and no coefficient, difference, chart or field. This is a normal answer. |
| Error | The API's message and code. Choosing the same run twice is one. |

Below that are both runs with their separate states, every check, the warnings with the runs
they apply to, the configuration values that are not the same, and the evidence. For a withheld
comparison this shows whether a run failed, did not converge or lacks evidence.

Another selection, a swap, a refresh or a retry clears everything about the previous pair at once.

![The two runs that the application executed, compared](images/workbench/comparison.webp)

#### Charts of both runs

Cl, Cd, surface Cp and wall y+ each have one chart with both runs on the same axes. They are drawn
from the CSV files of the two runs, which are named under each chart with the run IDs and hashes.
They work like the [charts of one run](#figures), with these differences:

- Blue is the reference run and orange the other. Every curve also has its own dash, and its name
  has the role, the angle and the surface.
- Warnings and marks name the run they apply to.
- **Final window** is offered only if both runs were assessed over the same iterations.
- A reading gives `Not recorded` for a run without a value at that iteration.

Both runs are drawn or neither. If a file of one is missing, unreadable or malformed, the workbench
names the run and the reason. Its own charts are still in the individual view.

#### Fields of both runs

The recorded pressure and velocity images are side by side, the same quantity of both runs. Each has
its own colour scale, so the same colour can stand for different values.

### Review & Execute

Choose or create a project and a case in it, write a proposal, have it checked, and approve or reject
the configuration that came of it. Then request an [attempt](#attempts) to run it, and authorise or reject
its plan. The header says **Local
development · unauthenticated**, because nobody signs in. The rules are in
[ADR 0002](adr/0002-workbench-workflow.md).

| Part | What it does |
|---|---|
| Project, Case | Choose one, or create one. A new case uses the NACA 0012 template that the API lists. With none, or several versions, no case can be created. |
| New proposal | Offers only the values, units and defaults of the case's template. An option that is not stated is not sent. The original request is kept word for word, and nothing interprets it. |
| Proposals | Every proposal of the case with its status and decision, and the chosen one in full |
| Check this draft | Asks the API to check it. A valid one gets a fixed configuration and waits for a decision, and replaces another one that waits. An invalid one is closed, with every reason. |
| Configuration review | The revisions and their hashes, the values that change and those that stay the same with units, template defaults, reference values and axes, assumptions, warnings, and the hashes of the input files |
| Decision | Approve or reject, with an optional comment |
| Stored configurations | The revisions, which never change |
| Attempts | Every attempt with the approved configuration, and the request for another one |
| Selected attempt | What it waits for, with the command for the terminal, the recorded reason, the worker, and cancelling |
| Recorded run | Origin, outcome, numerical convergence and physical validation, each on its own, and the way to **Inspect** |
| Plan | Everything an authorisation covers, with complete hashes, and the decision about it or the queue |
| Attempt events | Every recorded change of state |

A draft is not checked, approved or run.

**Decisions.** The current values are those the API compared with when it checked the proposal: the
approved configuration, or the latest one if none was approved. The workbench shows the API's differences only if
they are exactly those between the two stored configurations. Otherwise it says so, and nothing can be
decided there.

A decision needs a confirmation that names the decision, the proposal and all 64 digits of the
configuration's hash. It is discarded if one of these changes, even if it changes back, and after a refusal. The request has that
hash, and the API refuses any other. The API records the decision under its own local label, so it does
not show who decided.

An approval covers one configuration. It ends the previous approval of the case and cancels attempts that no
worker holds yet. It never permits a solver run. [That](execution.md) needs a plan, an authorisation and the
approval typed at the terminal.

The address contains the chosen project, case, proposal and attempt. Choosing another project or case clears
what was chosen below it. Nothing is sent by opening a link, going back or refreshing.

**Lost answers.** Each time a form is sent it gets a key of its own, and until the API answers nothing
else can be sent from it. If the answer is lost, the workbench says that the outcome is unknown, reads the
records again and shows what they have now: a new record with what was sent, or the state of the proposal.
Until that is settled, nothing else in the same case can be checked, decided, requested, queued or cancelled.
Once the records have been read again, **Send the same request again** repeats the identical request with its key,
so the API records it at most once. An open outcome is kept while you
look at something else in the workbench, but not after the page is reloaded. Look at the lists first then.

The proxies pass these requests on only from the workbench's own page. If one refuses, with status 403,
405, 415 or 421, nothing is recorded.

#### Attempts

An attempt is what the API calls an execution. One goes through these steps, and the
[three decisions](execution.md#approvals) among them are separate:

| Step | Who | Where |
|---|---|---|
| Request an attempt for the approved configuration | You | Workbench |
| `scripts/worker.sh prepare <id>`: mesh and plan, no flow solver | You | Terminal |
| Review the plan, then **authorise** or **reject** it | You | Workbench |
| Queue the authorised attempt | You | Workbench |
| `scripts/worker.sh run <id>`, and the **approval typed** there | You | Terminal |
| Checks, solver, assessment and records | Worker | Terminal |
| Inspect the recorded run | You | Workbench |

The workbench shows these commands as text, with the ID of the attempt. It cannot run them, and it knows
nothing about the typed approval but what the worker records afterwards.

**Plan.** It is shown only if it belongs to this attempt: the execution, case, proposal, configuration, approval,
image, mesh, manifest, solver and origin have to be the recorded ones, the input files those of the approved
configuration, and the commands the known ones. Otherwise the workbench names the first difference, and
the plan cannot be authorised, rejected or queued there. The confirmation names the decision, the execution and all 64
digits of the plan's hash. It works like the one for a configuration.

**Following it.** While an attempt is unfinished, the workbench looks at it every 10 seconds, and reads everything
again only if it changed. It shows the recorded state and the last sign of the worker. It has no progress bar
and no estimate, because nothing records that. How far a solver is can be seen only at its terminal.

**Cancelling** is possible until a worker claims the attempt for launch. After that, press Ctrl-C at the worker's
terminal. If the worker is faster, the API refuses the cancellation.

**Retrying.** A failed, rejected or cancelled attempt is never launched again. A retry is a new attempt with a new plan,
authorisation and typed approval. Only one can be unfinished for a configuration.

A completed attempt means that the solver ended and its evidence matches the plan. Convergence is stated
separately, and nothing here is physical validation.

### Assistant

An optional panel, closed until you open it. **Request assistant** is above the form for a new proposal. It reads
what you write and can put values that you state exactly into the form. **Evidence assistant** is next to a run and to a
pair. It answers a question such as "Explain the assessment" with values that the page has already read, each
with its place, or says why there are none. Neither can save, check, approve, queue or run anything, or change
what the API withholds. The rules are in [ADR 0003](adr/0003-advisory-copilot.md) and
[ADR 0005](adr/0005-responses-gateway.md).

| Choice | Who answers | Takes | Leaves this computer |
|---|---|---|---|
| **Offline assistant**, always at first and again after closing | A fixed grammar in the page | Any words | Nothing |
| **Synthetic test** | A [gateway](../gateway/README.md) that makes answers up, `scripts/copilot.sh fake` | Any words | Nothing |
| **OpenAI rehearsal** | A stand-in for OpenAI, which only the tests start | Three approved requests | Nothing |
| **OpenAI assistant** | `gpt-5.4-mini` at OpenAI, a paid service. **Not approved for use** | The same three requests | The request that you have seen in full |

With all but the first you see exactly what would be sent, confirm that, and press the button that names where it goes. Records,
results, IDs and the form stay in the page. **Synthetic answer** and **Live gateway** mark what came back.

An answer counts only if it is exactly what the page's own grammar reads in the same words. So it can
be refused, but it cannot add a value, a permission or a result. If it fails, the page says why in
fixed words. It never tries again or changes the assistant by itself.

The three requests go in one order and once each, and their answers cannot be put in the form. The next one can go only after this page has
checked the answer and told the sender that it arrived. Anything else ends it, and the page says if a request may have reached OpenAI.
Where the gateway for a choice does not run, it says that the assistant is not available. See [ADR 0006](adr/0006-rehearsal-sender.md) and
[ADR 0007](adr/0007-live-sender.md#the-page).

**Live use is not approved.** The [smoke test](copilot-smoke-test.md) says what it would send and cost.

### Missing data

Nothing stands in for data that is missing. The workbench says `Not recorded` for a value that
was never recorded, gives the reason for evidence that is unavailable, and shows the API's
own message when something cannot be read. Runs without a pressure or velocity image say so.
Coefficients appear only if the API reports them.

### Values

Computed values are rounded to six significant digits, with the exact one in the tooltip. A
reading kept in a chart is exact, as are inputs and limits. Times are in UTC. Limits, warnings
and conventions come from the API. The browser calculates no engineering value.

Figures and files are read through the API, which checks their SHA-256 each time. A file that
has changed is not shown.

## Screenshots

Taken in Chromium at 1440 x 900 on 27 December 2026, except the one at 390 px. The synthetic run comes from the test stub
in a temporary installation. The charts were taken before readings could be kept, so the text
under them differs. `scripts/test-browser.sh live` took those of a comparison, from the real API.
`scripts/test-workflow.sh` took those of Review & Execute, with made-up records and a stub solver.

| | |
|---|---|
| [Two executed runs compared](images/workbench/comparison.webp) | [A comparison withheld](images/workbench/comparison-withheld.webp) |
| [Cl and Cd of both runs, final window](images/workbench/comparison-forces.webp) | [Cp of both runs, expanded](images/workbench/comparison-surface-cp.webp) |
| [Pressure, expanded](images/workbench/field-expanded.webp) | [Pressure, zoomed in](images/workbench/field-zoomed.webp) |
| [Residuals](images/workbench/residuals.webp) | [Wall y+](images/workbench/wall-yplus.webp) |
| [Cl, start-up cut off](images/workbench/cl-history.webp) | [Cd over the final window](images/workbench/cd-history.webp) |
| [Surface Cp with the suction-peak warning](images/workbench/surface-cp.webp) | [Archived figure with both angles](images/workbench/archived-both-angles.webp) |
| [Pressure, bottom panel hidden](images/workbench/archived-pressure.webp) | [Speed and evidence](images/workbench/archived-evidence.webp) |
| [Archived failed run](images/workbench/archived-failed.webp) | [Run executed by the application](images/workbench/executed.webp) |
| [Synthetic failed run](images/workbench/synthetic-failed.webp) | [Synthetic converged run](images/workbench/synthetic-converged.webp) |
| [Review of a configuration](images/workbench/workflow-configuration-review.webp) | [Review of a plan, synthetic](images/workbench/workflow-plan-review.webp) |
| [An attempt whose launcher waits for the typed approval](images/workbench/workflow-launching.webp) | [Decision about a plan at 390 px](images/workbench/workflow-plan-review-narrow.webp) |
| [API unavailable](images/workbench/api-unavailable.webp) | [Differences at 390 px, scrolled to the last column](images/workbench/comparison-narrow.webp) |

## Acceptance of the comparison

Checked on 27 December 2026 in Chromium 156, with the workbench built from commit `c648526`, tree
`6be66c6`. The API was the running one, with the archived runs and the two runs of the
[v0.3.0 release](release-verification-v0.3.0.md). No solver was run. This shows that the workbench
presents the API's answers correctly. It is not physical validation.

| | Pair, reference first | Result |
|---|---|---|
| A | `v0.1.0/aoa0`, `v0.1.0/aoa5` | Compared |
| B | Executed runs `0385b9c6-ed25-456c-9913-fc71b8a28693` (0°) and `12dac6e5-7d01-4fab-9265-194be9e7381c` (5°) | Compared, with exactly the differences of A |
| C | `v0.1.0/aoa0-failed`, `v0.1.0/aoa5`, and reversed | Withheld, 11 reasons, no value shown |
| D | The same run twice | Error 422, `same_run` |
| D | Synthetic, missing evidence, incompatible. Recorded answers only, the last one edited | Withheld with the reasons, no value shown |
| E | A reversed, rapid swaps, late answers and images, refresh, error, outage, back | Never a value, sign, chart or image of another pair |

| API's answer | Cl | Cd |
|---|---:|---:|
| 0° | 6.00465653565e-10 | 0.00880579891091 |
| 5° | 0.527213642142 | 0.0116358902154 |
| Difference, A and B | +0.5272136415415343 | +0.002830091304489999 |
| Relative, A and B | None, the reference is zero within 1e-05 | +0.32138949947898987 |
| Difference, A reversed | −0.5272136415415343 | −0.002830091304489999 |
| Relative, A reversed | −0.9999999988610582 | −0.2432208668267081 |

B has its own evidence. Both runs are `executed`, by the solver of the OpenFOAM package, in the
executions `7ca52e1f-8b3d-482f-a26f-15b2fc453566` and `bb811afa-76e6-4d55-afb8-f8f196141232`. Their
CSV files were read through the API and have the recorded hashes. They have no field image, and
the workbench says so.

All of A, B, C, E and `same_run` passed through nginx and through the development server, and both
gave the API's answers byte for byte. The page sent nothing but reads and comparisons, and the
API listed the same records afterwards. `scripts/test-web.sh` checks what the proxies refuse.

To repeat it:

```bash
scripts/test-browser.sh          # recorded answers, no API needed
scripts/test-browser.sh live     # the running API. B needs the installation that made its runs
```

Limits:

- The API cannot produce a pair that is only incompatible, because every supported case has one mesh.
  Its own tests cover synthetic, missing and incompatible evidence with fixtures.
- An abandoned request is cancelled by the page, so a late answer never reaches it here. The
  interface tests cover one that does arrive.
- At 390 px the table of differences is wider than the window. It scrolls in a region of its own,
  with the arrow keys too, and nothing around it moves.
- Only Chromium was used.

## Acceptance of the workflow

Checked on 27 December 2026 in Chromium 156, at commit `11c9cf2`, tree `7f7b778`. `scripts/test-workflow.sh`
exited 0 after 9 minutes and 48 seconds, next to other tests, with 153 checks for each proxy and 17 on the host. One more, that
the set of installed containers stays the same, was reported as changed by something else meanwhile. The API, its
empty database, the images and the ports were made for the run. The solver was a stub, fixed by its image ID.
**No real solver ran, and nobody typed an approval, not even for the stub.** To repeat it:

```bash
scripts/test-workflow.sh
```

It goes through all of this once with nginx and once with the development server:

| Part | What was seen |
|---|---|
| Proposals | An empty form sends nothing. A draft with an unsupported angle, written by another tool, is found invalid with the API's reasons, and offers no decision. |
| Configuration | One rejected and two approved, each with its whole hash in the confirmation. A confirmation is gone after choosing the other decision and coming back, for a plan too. The second approval ends the first and cancels its open attempt. |
| Attempts | Five: cancelled before preparation, plan rejected, offered at a terminal, cancelled in the queue, and cancelled by another approval |
| Stale hashes | A configuration replaced during the decision, and the hash of another configuration or plan: 409, no record changed |
| Lost answers | A project, an approval and a queueing whose answers were thrown away, and an authorisation that never arrived. Each was sent again with the same key and body, and recorded once. Until then, whatever depends on it was blocked. |
| Validate and queue | `{}` accepted on valid records, from the page and from a tool. Any other body gets 422. A page of another website in the same browser gets 403 from the proxies and from the API's own port. No record changed. |
| Terminal | `run` without a terminal, and `run-case.sh` without an authorisation, refuse. In a terminal, the authorised and queued attempt still asks for the phrase. The input was closed without an answer: `typed_approval_not_given`, with no approval, solver log or run. |
| Out of reach | No route of the proxies or the API prepares, claims, launches or records. Their containers have no solver, Docker client or Docker socket. |
| Requests | The page sent only the 11 writes of ADR 0002, each with a key, as JSON and from its own origin. Reloading, going back and opening links sent none. |

At `7946041`, with the API's origin check taken out of a copy, the other website's request changed the draft and
the run failed. It also failed when the workbench repeated a request with a new key.

Limits:

- `RUNNING`, `COMPLETED` and a recorded run were not seen in a browser, because they need the typed approval. A person can do
  that with the stub, as in the [demonstration](execution-demo.md). `scripts/test-worker.sh` covers them without the page.
- A terminal step was a fixed command that the script started. Only its result was seen in the page.
- One case, one browser and the page's default width, except for the plan at 390 px.

## Checks in a browser

`scripts/test-workflow.sh` checks the writes of Review & Execute, as above. `scripts/test-browser.sh` checks the whole
workbench, built from the working tree. It never starts the real solver and types no approval. Only
`scripts/test-worker.sh`, which `outcomes` starts, answers its own proven stub. The workbench on port 8080 is left alone. Observations and
screenshots go to a new directory in `evidence/`, which Git ignores.

| Command | API and data | What it covers |
|---|---|---|
| `scripts/test-browser.sh` | None. Recorded answers | Inspect and Compare with archived, executed, failed, synthetic, incompatible and missing evidence. About 1 minute |
| `scripts/test-browser.sh assistant` | None. Recorded answers, and the gateway with made-up answers | The synthetic test of the assistant through both proxies: preview, confirmation, each kind of answer and failure, cancelling, a withheld comparison, and no gateway at all. No credential. About 1 minute |
| `scripts/test-browser.sh isolated` | Temporary API and database with the archived results | The same views, then Review & Execute from a new project to a queued attempt, with every decision, a lost answer, a late decision and an invalid proposal. Through nginx with the keyboard only, and through the development server with the pointer. Then the [rehearsal](adr/0006-rehearsal-sender.md) of the OpenAI assistant and the [live parts](adr/0007-live-sender.md) through each, with a stand-in that counts and no way out. About 15 minutes. With `isolated requests` only these two |
| `scripts/test-browser.sh outcomes` | Those of `scripts/test-worker.sh`, which it starts unchanged | The attempts of that test as a person sees them: running, completed, not converged, failed, interrupted, refused and recovered. About 6 to 11 minutes |
| `scripts/test-browser.sh demo DIRECTORY` | Temporary API and database with the archived results, and a stub solver | Films the [demonstration](workbench-demo.md) and writes it to an existing directory outside any Git repository. About 15 minutes |
| `scripts/test-browser.sh live` | The API that is running, and so your own records | Reading and comparing only. Any other request is stopped in the browser |

The browser image is about 1 GB. The script names it if it is missing. The other checks need the images of
`scripts/build.sh openfoam`. Run them one at a time, because a busy computer makes the worker test time out.

The first command can also read the original files of the two runs of the
[v0.3.0 release](release-verification-v0.3.0.md), without their database. It checks all 170 against their recorded hashes and
mounts them read-only:

```bash
EXECUTED_EVIDENCE=/path/to/evidence/executions scripts/test-browser.sh
```

**The step between queued and running is a person's.** `isolated` ends there. `outcomes` sees what comes after it, but
in attempts that the worker test made. To see one attempt from beginning to end, do the
[demonstration with a stub](execution-demo.md) in the workbench. After its [first command](execution-demo.md#start), in the
same terminal:

```bash
[[ "${COMPOSE_PROJECT_NAME:?}" == ec-demo-* ]] && scripts/web.sh build && scripts/web.sh up
```

Open the address that it prints, choose **Review & Execute**, and follow the page. Type the commands that it shows, and the
approval, in that terminal. The result has to be marked **Synthetic**. Afterwards use only the command under
[Clean up](execution-demo.md#clean-up), in the same terminal. It also removes this workbench, and needs none of the IDs.

## Development

```bash
scripts/web.sh dev                       # live reload on http://127.0.0.1:5173
scripts/test-frontend.sh                 # API types, type checking, lint, tests, build
scripts/test-frontend.sh workbench -t synthetic   # selected tests
scripts/test-web.sh                      # the containers, with a temporary API
scripts/test-browser.sh                  # Inspect and Compare, in a real browser
scripts/test-browser.sh assistant        # the assistant, with made-up answers
scripts/test-workflow.sh                 # Review & Execute, in a real browser, with a stub solver
scripts/test-browser.sh isolated         # the whole workbench, with a temporary API
scripts/test-browser.sh demo DIRECTORY   # film the demonstration
```

Everything runs in Docker. No Node.js is needed on the host, and there is no `node_modules`
in the working tree.

| Path in `frontend/` | Contents |
|---|---|
| `src/api/schema.d.ts` | Types generated from the API. Do not edit. |
| `src/api/client.ts` | The only code that sends requests |
| `src/useResource.ts` | Loading and error states, and whether something was read since the last refresh |
| `src/useIntent.ts` | One change that a person asked for: its key, its outcome, and repeating it safely |
| `src/template.ts` | The choices of a proposal, from the API's template |
| `src/components/forms.tsx` | Fields, forms and the notice of an outcome |
| `src/components/Workflow.tsx`, `Proposals.tsx`, `Review.tsx`, `Attempts.tsx`, `PlanReview.tsx` | Review & Execute |
| `src/components/Decision.tsx` | The form of both decisions, with the confirmation |
| `src/configuration.ts`, `src/review.ts`, `src/plan.ts` | What has to be in view before a decision, and whether it fits together |
| `src/terminal.ts` | The only commands that are shown for the terminal |
| `src/shape.ts` | Checks of what an answer contains |
| `src/format.ts` | How values are written |
| `src/evidence.ts` | Reads the CSV files and refuses malformed ones |
| `src/plots.ts`, `src/view.ts` | What a chart shows, and zooming |
| `src/overlay.ts` | Joins the charts of two runs into one |
| `src/chartjs.ts` | The only file that uses the chart library |
| `src/components/` | The panels |
| `src/pair.ts` | What the charts and fields of a comparison receive: two runs in order, each with its own files |
| `src/components/ComparisonCharts.tsx`, `ComparisonFields.tsx` | Mounted only for a pair the API compares |
| `src/settings.ts` | Two configurations side by side |
| `nginx.conf`, `nginx.js` | Files, proxy rules and security headers, and the checks that need a script |
| `tests/browser/` | What `scripts/test-browser.sh` does and checks: `browser.ts` is shared, `acceptance.ts` and `inspect.ts` read and compare, `decisions.ts` proposes and decides, `outcomes.ts` watches attempts, `demo.ts` has the scenes of the demonstration and `film.ts` records them |
| `tests/browser/workflow.ts`, `chromium.ts` | The same for `scripts/test-workflow.sh`, and the browser it drives |
| `tests/data/` | [Recorded API responses](../frontend/tests/data/README.md) for the tests |

After an API change, run `scripts/frontend-types.sh` and review the difference. To change a
dependency, run `scripts/lock-frontend.sh --save-exact <package>@<version>`. Dependencies cannot
run install scripts. TypeScript stays at 5.9 until typescript-eslint and openapi-typescript
support version 7.

An editor on the host needs the packages for completion. `npm ci --ignore-scripts` in `frontend/`
installs them there, and Git and the images ignore them.
