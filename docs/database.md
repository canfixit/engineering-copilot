# Database

PostgreSQL 17 holds the engineering records. Evidence files stay on disk. The schema is
defined in [models.py](../backend/app/persistence/models.py) and applied by the Alembic
migrations in [backend/migrations](../backend/migrations/versions).

```mermaid
erDiagram
    projects ||--o{ simulation_cases : groups
    case_templates ||--o{ simulation_cases : defines
    simulation_cases ||--o{ case_revisions : "has snapshots"
    simulation_cases ||--o{ proposals : receives
    case_revisions |o--o{ proposals : "is base of"
    case_revisions |o--o{ proposals : "is proposed by"
    proposals ||--o| approvals : "is decided by"
    case_revisions ||--o{ approvals : "is reviewed in"
    case_revisions ||--o{ simulation_runs : "is run as"
    proposals ||--o{ executions : "is executed by"
    approvals ||--o{ executions : "permits request of"
    executions ||--o| execution_authorisations : "is decided by"
    executions ||--|{ execution_events : logs
    executions ||--o| simulation_runs : "is recorded as"
    simulation_runs ||--o{ run_events : logs
    simulation_runs ||--o{ assessments : "is assessed by"
    simulation_runs ||--o{ artifacts : "has evidence"
    assessments |o--o{ artifacts : "is supported by"

    projects {
        uuid id PK
        varchar name UK
        varchar origin "user or archive"
    }
    case_templates {
        uuid id PK
        varchar key UK "unique with version"
        varchar version UK
        jsonb parameters
        jsonb capabilities
        char definition_sha256
    }
    simulation_cases {
        uuid id PK
        uuid project_id FK
        uuid template_id FK
        varchar name "unique in project"
    }
    case_revisions {
        uuid id PK
        uuid case_id FK
        int revision_number "unique in case"
        float angle_of_attack_deg
        float reynolds_number
        jsonb configuration
        char configuration_sha256 "unique in case"
    }
    proposals {
        uuid id PK
        uuid case_id FK
        varchar status
        text original_request
        jsonb requested_parameters
        uuid base_revision_id FK
        uuid proposed_revision_id FK
        jsonb differences
        jsonb validation
    }
    approvals {
        uuid id PK
        uuid proposal_id FK
        uuid revision_id FK
        char configuration_sha256 FK
        varchar decision
        varchar scope
        varchar reviewer
        varchar identity_kind
    }
    executions {
        uuid id PK
        uuid proposal_id FK
        uuid revision_id FK
        uuid configuration_approval_id FK
        varchar status
        jsonb status_detail
        varchar origin
        jsonb plan
        char plan_sha256
        varchar worker
        uuid claim_token UK
        timestamptz heartbeat_at
    }
    execution_authorisations {
        uuid id PK
        uuid execution_id FK "unique"
        char plan_sha256 FK
        varchar decision
        varchar reviewer
        varchar identity_kind
    }
    execution_events {
        uuid execution_id PK
        int sequence PK
        varchar from_status
        varchar to_status
        varchar actor "database role"
        jsonb detail
    }
    simulation_runs {
        uuid id PK
        uuid revision_id FK
        uuid execution_id FK "unique, null if archived"
        varchar origin
        varchar archive_reference UK
        varchar status
        varchar solver_version
        varchar environment_image
        char input_manifest_sha256
        int exit_code
        jsonb provenance
    }
    run_events {
        uuid id PK
        uuid run_id FK
        int sequence "unique in run"
        varchar event_type
        timestamptz occurred_at
    }
    assessments {
        uuid id PK
        uuid run_id FK
        varchar method_version "unique in run"
        varchar numerical_convergence
        varchar physical_validation_status
        float cl
        float cd
        jsonb final_window
        jsonb warnings
    }
    artifacts {
        uuid id PK
        uuid run_id FK
        uuid assessment_id FK
        varchar availability
        varchar storage_root
        varchar relative_path
        char sha256
        bigint size_bytes
    }
```

`idempotency_keys` stands alone. It keeps the first response to each request sent with
an `Idempotency-Key`. The diagram shows the main columns only.

## Conventions

- UUID primary keys. Archived records and the template have fixed IDs, the same in every
  installation. Everything else gets a random one.
- `timestamptz` everywhere, in UTC.
- Engineering values people search by are double-precision columns with the unit in the
  name. JSONB holds the full versioned configuration, criteria and provenance.
- The columns of a revision are copied from its configuration document, and
  `configuration_sha256` is the hash of that document as canonical JSON.

## Rules enforced by PostgreSQL

These hold even if the application has a bug.

| Rule | How |
|---|---|
| Revisions, approvals, runs, events, assessments, artifacts and templates never change | Triggers refuse `UPDATE`, `DELETE` and `TRUNCATE`, also for the schema owner |
| An approval belongs to one exact configuration | Composite foreign keys on (proposal, revision) and (revision, hash) |
| Only a proposal awaiting a decision can get one, and both must agree when the transaction commits | Triggers |
| One decision per proposal and scope | Unique constraint |
| One awaiting and one approved proposal per case | Partial unique indexes |
| Proposals follow the allowed transitions, and `APPROVED` needs a recorded approval | Trigger |
| An authorisation belongs to one execution and its exact plan, one decision each | Composite foreign key on (execution, plan hash), unique constraint |
| Executions follow the allowed transitions, and each role makes only its own | Trigger, by the role that logged in |
| Nothing is queued, claimed or launched without an approved configuration and an authorised plan | Trigger |
| A plan never changes, and what an execution is for never changes | Trigger |
| One unfinished execution per proposal | Partial unique index |
| A claim is taken over only after 120 seconds without a heartbeat | Trigger |
| Every status change is logged, and nobody else can write the log | Trigger. No role may insert. |
| A run is archived, or belongs to one execution that is running and matches it | Check constraint and trigger |
| `converged` needs complete results, and anything else needs a reason | Check constraints |
| Physical validation cannot be claimed | Check constraint |
| Evidence paths are relative and stay inside their root | Check constraint, and again when reading |

Requests that change a case lock its row first, so concurrent decisions take turns. The
second one sees the new state and gets a 409.

## Roles

| Role | Used by | Can |
|---|---|---|
| `postgres` | Backup and restore, inside the container | Everything |
| `ec_owner` | The `migrate` service | Own and change the schema |
| `ec_app` | The API and importer | Read, insert, and update proposal and execution status. No deletes, no schema changes, no other databases |
| `ec_worker` | Steps of `scripts/worker.sh` | Read what it needs, update executions, record runs and evidence. Cannot approve or authorise |

The importer uses the API's role, so that role can insert archived runs and assessments, but not runs of an execution.
No endpoint does. This is a
[known limitation](known-limitations.md#application). PostgreSQL also does not recalculate configuration hashes. The API does
so before every approval.

The access rules for the `postgres` and `template1` databases are set only when the data
volume is created. An older volume needs the
[upgrade procedure](development.md#upgrading-an-earlier-database).

Inside the database container, connections need no password. From any other container
they do.

## Evidence storage

`artifacts` stores a root name, a relative path, a SHA-256 and a size. The API container
has three roots, all mounted read-only:

| Root | Directory |
|---|---|
| `baseline` | `results/baseline/` |
| `examples` | `evidence/examples/` |
| `executions` | `evidence/executions/` |

Other directories under `evidence/` are not mounted. A file is read only if it stays
inside its root after resolving links, and is returned only if its checksum still
matches.

## Migrations

`scripts/app.sh up` and `scripts/app.sh migrate` apply them, then publish the template
definition. Migrations only go forward, because reversing one would delete engineering
records. To go back, [restore a backup](development.md#backup-and-restore). A published
template version never changes. If its dictionaries, mesh or parameters change,
`migrate` stops until the version is raised.
