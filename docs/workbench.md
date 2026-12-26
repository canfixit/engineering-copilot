# Workbench

A read-only web interface to the [API](api.md), for one person on one computer. It cannot
start a solver, record a decision or change anything.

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

### Missing data

Nothing stands in for data that is missing. The workbench says `Not recorded` for a value that
was never recorded, gives the reason for evidence that is unavailable, and shows the API's
own message when something cannot be read. Runs without a pressure or velocity image say so.
Coefficients appear only if the API reports them.

### Values

Computed values are rounded to six significant digits, with the exact one in the tooltip. Inputs
and limits are written exactly. Times are in UTC. Limits, warnings and conventions come from
the API. The browser calculates no engineering value.

Figures and files are read through the API, which checks their SHA-256 each time. A file that
has changed is not shown.

## Screenshots

Taken in Chromium at 1440 x 900 on 27 December 2026. The synthetic run comes from the test stub
in a temporary installation.

| | |
|---|---|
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
| `src/components/` | The panels |
| `nginx.conf` | Files, proxy rules and security headers |
| `tests/data/` | [Recorded API responses](../frontend/tests/data/README.md) for the tests |

After an API change, run `scripts/frontend-types.sh` and review the difference. To change a
dependency, run `scripts/lock-frontend.sh --save-exact <package>@<version>`. Dependencies cannot
run install scripts. TypeScript stays at 5.9 until typescript-eslint and openapi-typescript
support version 7.

An editor on the host needs the packages for completion. `npm ci --ignore-scripts` in `frontend/`
installs them there, and Git and the images ignore them.
