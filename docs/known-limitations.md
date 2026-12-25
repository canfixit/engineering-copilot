# Known limitations

## Engineering

**Convergence is not validation.** The runs meet strict iterative criteria and have
been reproduced exactly from a fresh clone. That does not show that the coefficients
are physically accurate.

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
measurements is part of the next milestone.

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
proof of who decided. Do not publish the port on another address or put it behind a proxy.

**The importer shares the API's database role.** Both connect as `ec_app`, so that role
can insert archived runs, assessments and evidence records. No endpoint does, but
PostgreSQL would not stop a compromised API process from doing so. Such a run would be
stored as `archived`, never as a new execution. Separate roles are left for a later version.

**Approval is not execution.** The API cannot run a solver, and its approvals do not
replace the typed approval in `scripts/run-case.sh`.

**Append-only is not tamper-proof.** Triggers stop accidental changes. Someone with the
database administrator password can remove them.

**Evidence is checked when it is read, not continuously.** Import, download and
comparison verify checksums. Backups contain the records but not the evidence files.

**Archived results only.** New command-line runs cannot be imported yet.

**One template.** The API supports exactly the two configurations already demonstrated.
