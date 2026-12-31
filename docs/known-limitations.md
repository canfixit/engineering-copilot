# Known limitations

## Engineering

**Convergence is not validation.** The runs meet strict iterative criteria and have
been reproduced exactly, from a fresh clone and through the application. A run can complete without converging,
converge without matching the baseline, and match the baseline while being wrong: none of these shows that the coefficients
are physically accurate. The workbench says `Not validated` for every run.

**Low y+ near the leading edge.** The wall functions assume the first cell sits in
the log layer, for which this project uses y+ = 30 as a guide. The first cells
towards the leading edge fall below it.

| Angle | Side | Faces below 30, of 160 | Extent, x/c | Share of surface length |
|---|---|---:|---:|---:|
| 0° | both | 23 each | 0 to 0.048 | 6.4% |
| 5° | upper | 23 | 0 to 0.048 | 6.4% |
| 5° | lower | 25 | 0 to 0.057 | 7.3% |

**The 5° suction peak lies in this region.** Minimum Cp is −1.756 at x/c = 0.0087,
where y+ is 3.4. The peak contributes to lift and pressure drag, so its uncertainty
carries into both. The size of the effect is unknown.

**Mesh independence is outstanding.** There is one usable mesh. Sensitivity to
resolution, farfield distance and outlet position has not been measured.

**Experimental validation is outstanding.** The reference case has Re = 6 million
against 2 million here, so its data cannot be used directly. Finding suitable
measurements is on the [roadmap](roadmap.md).

**Fully turbulent flow is assumed.** Transition is not modelled. At Re = 2 million
a smooth aerofoil may have substantial laminar flow, which would lower drag.

**First-order turbulence convection** may smear k and omega.

**Thin aerofoil theory** and the **independent pressure integration** are
consistency checks, not evidence of accuracy.

**Narrow scope.** Two angles, one speed, one section, steady two-dimensional flow.
The workflow rejects other inputs.

**One computer.** All solver runs so far used the same machine. Results on other
processors have not been compared.

**Old OpenFOAM version.** v1912 is the version packaged by Debian Bookworm. It was
chosen for repeatable installation, not for currency.

## Application

**No authentication, localhost only.** The API is published on 127.0.0.1, which keeps
other computers out. It does not separate users or programs on this computer: any of them
can read the records and record a decision. The reviewer name is a configured label, not
proof of who decided. Do not publish the port on another address or put it behind a proxy. The
workbench's own proxy is also localhost only. It passes on reading, the request to compare two
runs, and the writes listed in [ADR 0002](adr/0002-workbench-workflow.md) if they come from its
own page. That stops other websites, not other programs.

**The typed approval is not authentication either.** It is a phrase bound to the input hashes, asked for at a terminal. It
shows that someone or something with that terminal typed it, not who. The repository's tests type it only to their own stub
solver. A user who can run Docker on the computer has, in effect, administrator rights, and can go around every check here.

**The workbench cannot prepare, launch, stop or recover an execution.** It records requests and
decisions, and shows the commands for the terminal. An execution that never launched a solver, or has
not ended, has no run. It appears in Review & Execute, not in Inspect or Compare.

**Limited interface testing.** The workbench was checked in Chromium only, without a screen reader. No browser check has
followed one attempt from queued to completed: the step between needs a person to type the approval. The
[demonstration](workbench-demo.md) stops there, and shows that attempt with a stub.

**Runs from the application have no pressure or velocity image.** The worker draws residuals,
forces and surface data. Only the archived runs have field images. The workbench says so.

**The importer shares the API's database role.** Both connect as `ec_app`, so that role
can insert archived runs, assessments and evidence records. No endpoint does, but
PostgreSQL would not stop a compromised API process from doing so. Such a run would be
stored as `archived`, never as the result of an execution. Separate roles are left for a later version.

**The real solver has been run through the application twice**, once for each angle, in a
[manual acceptance](release-verification-v0.3.0.md). Failures, interruption and recovery have
been tested only with a stub.

**Execution authorisations are not authenticated either.** Any program on this computer
could authorise and queue an execution. The solver still would not start, because a person
has to type the approval at the worker's terminal.

**The binding has a boundary.** A plan binds the [listed files and the OpenFOAM
image](execution.md#what-ends-an-authorisation), not the application image, its Python
packages, PostgreSQL or Docker. It detects changes. It cannot stop someone who controls the
computer. An authorisation does not expire with time.

**Someone has to be present.** Each run needs a person at the terminal, and the terminal has
to stay open. A run cannot be stopped through the API.

**Recovery is manual.** After a crash, an execution stays in its last state until someone
runs `scripts/worker.sh recover`. An outcome without an exit record is a failure, even if the
solver had nearly finished.

**"Executed" means the packaged solver, not a trusted computer.** The solver file is compared
with the checksums of its OpenFOAM package, inside the same image. That catches a stub or a
replaced file, not an image built to deceive.

**Append-only is not tamper-proof.** Triggers stop accidental changes. Someone with the
database administrator password can remove them.

**Evidence is checked when it is read, not continuously.** Import, download and
comparison verify checksums. Backups contain the records but not the evidence files, so
`evidence/executions/` must be copied separately.

**Runs started directly with `scripts/run-case.sh` cannot be imported.** Only executions
requested through the application are recorded.

**One template.** The API supports exactly the two configurations already demonstrated.
