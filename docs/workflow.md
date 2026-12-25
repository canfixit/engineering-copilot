# Engineering workflow

How a configuration is proposed, checked and decided in the API, and how results are
compared. Running an approved configuration is a separate step with its own decisions, in
[Execution](execution.md).

## Proposal lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: create
    DRAFT --> INVALID: validate, problems found
    DRAFT --> AWAITING_APPROVAL: validate, passed
    AWAITING_APPROVAL --> APPROVED: approve
    AWAITING_APPROVAL --> REJECTED: reject
    AWAITING_APPROVAL --> SUPERSEDED: newer proposal validated
    APPROVED --> SUPERSEDED: newer proposal approved
    INVALID --> [*]
    REJECTED --> [*]
    SUPERSEDED --> [*]
```

There is no separate `VALIDATED` state. Validation and submission for review happen in
one transaction, so nobody could ever observe it.

- **Create** records the request as it was made. It can never be edited. To change
  something, create another proposal.
- **Validate** checks the request, stores the full configuration as an immutable
  revision, and lists every difference from the current one. The baseline for the
  differences is the case's approved revision, or its latest revision if none is
  approved.
- **Approve or reject** requires the configuration's SHA-256 in the request, so the
  decision applies to what the reviewer saw. Approval also regenerates the solver
  inputs and stops if they no longer match the stored hashes.

Each case has at most one proposal awaiting a decision and at most one approved.
Returning to an earlier configuration reuses its revision but needs a new decision.

## What an approval means

An approval has the scope `configuration`: a person accepted these parameters. It does
**not** authorise a solver run. That takes an [execution authorisation](execution.md#approvals),
bound to an exact plan, and then the typed phrase at the terminal.

When a newer configuration of the case is approved, executions of the old one that no worker
has claimed are cancelled.

The reviewer is recorded as `local_development` with a name from `EC_REVIEWER`. That is
a label, not a verified identity.

## Validation

| Category | Meaning | Example |
|---|---|---|
| `physically_invalid` | Not a possible flow | Negative density, a non-finite value |
| `inconsistent` | Contradicts the other values | Stated Re of 6 million when the inputs give 2 million |
| `unsupported_configuration` | Possible, but outside the template | 7°, or 40 m/s |
| `engineering_warning` | Allowed, with a known limitation | Suction peak in the low y+ region at 5° |

A valid proposal is classified as `previously_demonstrated` when a run of the identical
configuration, imported or executed here, completed and converged, and as `supported` otherwise.

"Unsupported" is a limit of this template, not a statement about physics. No engineering
validity ranges have been assumed. The only numeric limits are that speed, density,
viscosity, chord and span are finite and greater than zero.

### Parameters

| Parameter | Unit | Supported | Required |
|---|---|---|---|
| `angle_of_attack` | `deg` | 0 or 5 | yes |
| `freestream_velocity` | `m/s` | 30 | default |
| `density` | `kg/m^3` | 1.225 | default |
| `kinematic_viscosity` | `m^2/s` | 1.5e-5 | default |
| `chord`, `span` | `m` | 1 | default |
| `mesh` | | `revised`, 80,640 cells | default |
| `reference_area`, `reynolds_number` | `m^2`, `1` | Checked against the calculated value | optional |

Units must be stated and are never converted. The Reynolds number, reference area,
dynamic pressure, velocity components and lift and drag directions are calculated by the
same code as the command-line workflow.

OpenFOAM v1912 reports pitching moment about −Z here, so nose up is positive. See the
[sign convention](verification-and-validation.md#pitching-moment-convention).

## Three separate questions about a run

| Question | Field | Values |
|---|---|---|
| Did the solver finish? | `status` | `COMPLETED`, `FAILED`, `CANCELLED`, `INTERRUPTED` |
| Did the iterations converge? | `numerical_convergence` | `converged`, `not_converged`, `not_assessable` |
| Does it match reality? | `physical_validation_status` | `not_validated` only |

No answer implies another. The database refuses any other value for physical validation
until there is a method to support it.

A run is recorded once, when its solver has ended, and never changes. Progress before that
is the status of its [execution](execution.md#lifecycle). `origin` says where a run comes
from: `archived`, `executed` or `synthetic`.

## Archived baseline

`scripts/app.sh import-baseline` imports three historical runs:

| Archive reference | Case | Execution | Convergence |
|---|---|---|---|
| `v0.1.0/aoa0-failed` | 0°, incomplete farfield pressure condition | `FAILED` | `not_assessable` |
| `v0.1.0/aoa0` | 0° | `COMPLETED` | `converged` |
| `v0.1.0/aoa5` | 5° | `COMPLETED` | `converged` |

Before writing anything it checks that:

1. Every file matches its SHA-256, starting from hashes fixed in the code, and the
   baseline folder contains nothing else.
2. The published summaries follow from the published data. Convergence, y+, pressure
   force and moment are recalculated from the CSV files.
3. The records agree with each other, and the input manifests match the inputs that the
   case template generates today.

Any failure stops the import and nothing is stored. Repeating a successful import adds
nothing.

What was never recorded stays empty. Solver start times are null, and raw logs, fields
and meshes that are not in the repository are listed as `unavailable` with the reason,
and with their hash where it is known. The approvals typed at the command line appear as
run events. They are not turned into approvals in this application.

## Comparison

A comparison is calculated from stored records on request and is not saved. It is
**withheld**, with every reason listed, unless both runs:

- are `archived` or `executed`. Synthetic test data is never compared.
- completed with exit code 0 and have a converged, complete assessment
- have all required evidence, still matching its checksums at that moment
- share the template, solver, settings, mesh files, boundary conditions, reference
  values and assessment method, and differ only in flow direction

A withheld comparison contains no lift or drag values.

The relative difference is omitted when the reference coefficient is zero within the
release tolerance, 1e-5 for Cl and 1e-6 for Cd. At 0° lift is 6e-10, so a percentage
change in lift would be meaningless.

| Reference 0°, other 5° | Reference | Other | Difference | Relative |
|---|---:|---:|---:|---:|
| Cl | 6.005e-10 | 0.527214 | +0.527214 | omitted |
| Cd | 0.0088058 | 0.0116359 | +0.0028301 | +32.1% |

Every response carries the [known limitations](known-limitations.md) of its runs.
