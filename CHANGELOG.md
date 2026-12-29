# Changelog

## Unreleased

- [Workbench](docs/workbench.md), a local web interface to projects, cases, revisions, runs,
  assessments, events and evidence, with the archived pressure and velocity images. It keeps
  origin, execution, convergence and physical validation apart, and says what is missing.
- Interactive charts of each run's residuals, Cl, Cd, surface Cp and wall y+, drawn from its CSV
  evidence, with the recorded suction-peak warning marked. Figures expand to the full screen.
- Comparison of two recorded runs side by side, across cases. The API decides whether they can be
  compared and calculates the differences. A withheld comparison shows every reason and no value.
- Review & Execute: create projects and cases, propose and check configurations, approve or reject
  them, request attempts, and authorise, queue or cancel them. Preparing, launching and the typed
  approval stay at the terminal. See [ADR 0002](docs/adr/0002-workbench-workflow.md).
- Its proxy listens on localhost and passes on only reading, the comparison and the listed writes,
  from its own page. The API also refuses writes that a page of another website sends to its own
  port. There is still no authentication.
- [Browser checks](docs/workbench.md#checks-in-a-browser) with a temporary API and a stub solver, and a
  [captioned demonstration](docs/workbench-demo.md) that a script films.
- An opt-in [gateway](gateway/README.md) from the assistant to the OpenAI Responses API, off by default, not
  approved for live use. The page asks it only after a preview, a confirmation and a click, and starts with the
  offline [assistant](docs/workbench.md#assistant). See [ADR 0005](docs/adr/0005-responses-gateway.md).
- An offline rehearsal of three approved requests, with a separate sender, a ledger and a stand-in for OpenAI. The
  gateway has no way out any more. See [ADR 0006](docs/adr/0006-rehearsal-sender.md).
- A live sender for those three requests, off by default and not approved for use. It alone has the credential, and
  its only way out is a relay that leads to `api.openai.com:443`. See [ADR 0007](docs/adr/0007-live-sender.md).
- The assistant names four choices apart: offline, a synthetic test, the rehearsal and OpenAI. For an approved request it
  shows every byte that OpenAI would get, and after a failure whether it may have got there. Only checked offline.
- The limit for all tracked files is 20 MB instead of 10 MB. The one for each file is still 1 MB.
- The database schema, the execution workflow, the acceptance criteria and the published results
  are unchanged. `backend/app` is bound by execution plans, so plans made with v0.3.0 can no longer
  be launched. Request and authorise a new attempt.

## 0.3.0, Controlled Solver Execution (26 December 2026)

Approved configurations can now be run through the application, one attempt at a time, with
a person at the terminal. The case files, acceptance criteria and v0.1.0 results are
unchanged.

On 26 December 2026 a person ran both cases with the real solver through the application. Both
converged and [reproduce the baseline exactly](docs/release-verification-v0.3.0.md). That is
not physical validation. Automated tests use a stub and never the real solver.

- Executions: request, plan, authorise or reject, queue, cancel and follow through the API.
- An execution plan with the hashes of the configuration, inputs, mesh, solver, image,
  commands and code. An authorisation covers one attempt with that exact plan.
- `scripts/worker.sh` prepares and launches executions from the engineer's terminal. The
  typed approval of `scripts/run-case.sh` is unchanged and still required.
- Inputs, configuration, OpenFOAM image, commands, launch scripts and code are checked again
  before launch. The [exact list](docs/execution.md#what-ends-an-authorisation) says what is
  bound and what is not.
- Outcomes come from the evidence: logs, exit record, assessment, provenance and the hash of
  every file. Missing exit evidence is a failure.
- Recovery after a crash, without ever launching anything again.
- Results from anything but the packaged solver are labelled `synthetic` and never compared.
- A separate database role for the worker. PostgreSQL enforces who may do what.
- An output write error during a run is recorded as an interruption, no longer as a solver
  that could not start.
- `verify-release.sh` and `assess.sh` accept the run directories of executions.
- Limits on memory, CPU and processes for the solver container, also when `run-case.sh` is
  used directly.
- The acceptance procedure refuses to act on a missing identifier, clears identifiers after a
  failed request, and checks case, configuration, angle and plan before authorisation.
- `scripts/compare-executions.sh` shows two executions and compares them once both are finished,
  or waits for that with `--wait`.
- [Design decision](docs/adr/0001-controlled-solver-execution.md),
  [execution guide](docs/execution.md) and a [demonstration](docs/execution-demo.md)
  without CFD.

Upgrading from v0.2.0 needs one [extra command](docs/development.md#upgrading-from-v020).

Not included: unattended execution, authentication, AI and a web interface. See the
[known limitations](docs/known-limitations.md).

## 0.2.0, Engineering Workflow API (25 December 2026)

A local, single-user API over the existing engineering rules. The command-line workflow
and the v0.1.0 results are unchanged.

- FastAPI service and PostgreSQL 17 in Docker Compose, with pinned, hashed dependencies.
- Projects, cases, immutable configuration revisions, proposals and recorded decisions.
- Validation that separates impossible, inconsistent and unsupported values from
  engineering warnings.
- Approval bound to the hash of the configuration, including every generated solver
  input. It covers the configuration only and does not authorise a solver run.
- Import of the archived 0° and 5° runs and the failed 0° run, after checking checksums
  and recalculating the published assessment. Missing evidence is listed as unavailable.
- Comparison of eligible runs, or a withheld comparison with every reason.
- Append-only records, approval binding and state transitions enforced by PostgreSQL.
- Backup, and restore into a separate database.
- An [upgrade procedure](docs/development.md#upgrading-an-earlier-database) for databases
  created from this branch before the release.
- API tests against a real PostgreSQL, and a full workflow check, both in CI.

Not included: solver execution through the API, authentication, AI and a web interface.
Anyone who can reach the API on the computer can record a decision, so keep it on
localhost. See the [known limitations](docs/known-limitations.md#application).

## 0.1.0, Reproducible CFD Engineering Baseline (24 December 2026)

First archived version of the engineering foundation.

- Pinned Docker environments for OpenFOAM v1912 and ParaView 5.11.
- NACA 0012 geometry, and the original and revised C-grid generators.
- Case template with corrected farfield pressure condition, for 0° and 5°.
- SHA-256 input manifests, typed approval and evidence capture for solver runs.
- Convergence assessment, independent pressure integration, Cp and y+ analysis.
- Pressure moment check, with the v1912 pitch-axis convention documented.
- ParaView views of mesh, pressure, speed and near-wall velocity vectors.
- 72 deterministic tests, and continuous integration that never runs the real solver.
- Comparison of new solver runs with the published baseline.
- Curated baseline results with provenance, and examples of a failed run, a
  successful run and a run left awaiting approval.
- Licences: Apache-2.0 for code, CC BY 4.0 for documentation and results,
  GPL-3.0-or-later for the OpenFOAM dictionaries.

The code was consolidated from earlier working scripts. Regenerated inputs and
meshes, and the reassessed results, match the original evidence byte for byte. Both
cases were then solved again from a fresh clone and reproduced the baseline exactly.
See the [release verification](docs/release-verification-v0.1.0.md).
