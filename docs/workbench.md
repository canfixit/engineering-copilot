# Workbench

A read-only web interface to the [API](api.md), for one person on one computer. It cannot
start a solver, record a decision or change anything. It can ask the API to
[compare two runs](#comparison), which stores nothing.

![The archived 5 degree run](images/workbench/archived-pressure.png)

## Start

The API has to be [running](development.md#start), with the archived results imported.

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

Taken in Chromium at 1440 x 900 on 27 December 2026. The synthetic run comes from the test stub
in a temporary installation. The charts were taken before readings could be kept, so the text
under them differs.

| | |
|---|---|
| [Pressure, expanded](images/workbench/field-expanded.png) | [Pressure, zoomed in](images/workbench/field-zoomed.png) |
| [Residuals](images/workbench/residuals.png) | [Wall y+](images/workbench/wall-yplus.png) |
| [Cl, start-up cut off](images/workbench/cl-history.png) | [Cd over the final window](images/workbench/cd-history.png) |
| [Surface Cp with the suction-peak warning](images/workbench/surface-cp.png) | [Archived figure with both angles](images/workbench/archived-both-angles.png) |
| [Pressure, bottom panel hidden](images/workbench/archived-pressure.png) | [Speed and evidence](images/workbench/archived-evidence.png) |
| [Archived failed run](images/workbench/archived-failed.png) | [Run executed by the application](images/workbench/executed.png) |
| [Synthetic failed run](images/workbench/synthetic-failed.png) | [Synthetic converged run](images/workbench/synthetic-converged.png) |
| [API unavailable](images/workbench/api-unavailable.png) | |

## Development

```bash
scripts/web.sh dev                       # live reload on http://127.0.0.1:5173
scripts/test-frontend.sh                 # API types, type checking, lint, tests, build
scripts/test-frontend.sh workbench -t synthetic   # selected tests
scripts/test-web.sh                      # the containers, with a temporary API
```

Everything runs in Docker. No Node.js is needed on the host, and there is no `node_modules`
in the working tree.

| Path in `frontend/` | Contents |
|---|---|
| `src/api/schema.d.ts` | Types generated from the API. Do not edit. |
| `src/api/client.ts` | The only code that sends requests |
| `src/useResource.ts` | Loading and error states |
| `src/format.ts` | How values are written |
| `src/evidence.ts` | Reads the CSV files and refuses malformed ones |
| `src/plots.ts`, `src/view.ts` | What a chart shows, and zooming |
| `src/overlay.ts` | Joins the charts of two runs into one |
| `src/chartjs.ts` | The only file that uses the chart library |
| `src/components/` | The panels |
| `src/pair.ts` | What the charts and fields of a comparison receive: two runs in order, each with its own files |
| `src/components/ComparisonCharts.tsx`, `ComparisonFields.tsx` | Mounted only for a pair the API compares |
| `src/settings.ts` | Two configurations side by side |
| `nginx.conf` | Files, proxy rules and security headers |
| `tests/data/` | [Recorded API responses](../frontend/tests/data/README.md) for the tests |

After an API change, run `scripts/frontend-types.sh` and review the difference. To change a
dependency, run `scripts/lock-frontend.sh --save-exact <package>@<version>`. Dependencies cannot
run install scripts. TypeScript stays at 5.9 until typescript-eslint and openapi-typescript
support version 7.

An editor on the host needs the packages for completion. `npm ci --ignore-scripts` in `frontend/`
installs them there, and Git and the images ignore them.
