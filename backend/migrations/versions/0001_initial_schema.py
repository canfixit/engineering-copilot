# SPDX-License-Identifier: Apache-2.0
"""Initial schema

Revision ID: 0001
Revises:
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "case_templates",
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("version", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("solver", sa.String(length=100), nullable=False),
        sa.Column(
            "parameters", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column(
            "capabilities",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column("definition_sha256", sa.String(length=64), nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "definition_sha256 ~ '^[0-9a-f]{64}$'", name=op.f("ck_case_templates_definition_sha256")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_case_templates")),
        sa.UniqueConstraint("key", "version", name=op.f("uq_case_templates_key_version")),
    )
    op.create_table(
        "idempotency_keys",
        sa.Column("key", sa.String(length=200), nullable=False),
        sa.Column("operation", sa.String(length=200), nullable=False),
        sa.Column("request_sha256", sa.String(length=64), nullable=False),
        sa.Column(
            "response", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_idempotency_keys")),
    )
    op.create_table(
        "projects",
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("origin", sa.String(length=20), nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("origin IN ('user', 'archive')", name=op.f("ck_projects_origin")),
        sa.CheckConstraint("length(btrim(name)) > 0", name=op.f("ck_projects_name_not_blank")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_projects")),
        sa.UniqueConstraint("name", name=op.f("uq_projects_name")),
    )
    op.create_table(
        "simulation_cases",
        sa.Column("project_id", sa.UUID(), nullable=False),
        sa.Column("template_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "length(btrim(name)) > 0", name=op.f("ck_simulation_cases_name_not_blank")
        ),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], name=op.f("fk_simulation_cases_project_id")
        ),
        sa.ForeignKeyConstraint(
            ["template_id"], ["case_templates.id"], name=op.f("fk_simulation_cases_template_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_simulation_cases")),
        sa.UniqueConstraint("project_id", "name", name=op.f("uq_simulation_cases_project_id_name")),
    )
    op.create_index(
        op.f("ix_simulation_cases_template_id"), "simulation_cases", ["template_id"], unique=False
    )
    op.create_table(
        "case_revisions",
        sa.Column("case_id", sa.UUID(), nullable=False),
        sa.Column("revision_number", sa.Integer(), nullable=False),
        sa.Column("origin", sa.String(length=20), nullable=False),
        sa.Column("angle_of_attack_deg", sa.Float(precision=53), nullable=False),
        sa.Column("freestream_velocity_m_s", sa.Float(precision=53), nullable=False),
        sa.Column("density_kg_m3", sa.Float(precision=53), nullable=False),
        sa.Column("kinematic_viscosity_m2_s", sa.Float(precision=53), nullable=False),
        sa.Column("chord_m", sa.Float(precision=53), nullable=False),
        sa.Column("span_m", sa.Float(precision=53), nullable=False),
        sa.Column("reference_area_m2", sa.Float(precision=53), nullable=False),
        sa.Column("reynolds_number", sa.Float(precision=53), nullable=False),
        sa.Column("mesh_cells", sa.Integer(), nullable=False),
        sa.Column(
            "configuration",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column("configuration_sha256", sa.String(length=64), nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "configuration_sha256 ~ '^[0-9a-f]{64}$'",
            name=op.f("ck_case_revisions_configuration_sha256"),
        ),
        sa.CheckConstraint("origin IN ('user', 'archive')", name=op.f("ck_case_revisions_origin")),
        sa.CheckConstraint(
            "freestream_velocity_m_s > 0 AND density_kg_m3 > 0 AND kinematic_viscosity_m2_s > 0 AND chord_m > 0 AND span_m > 0 AND reference_area_m2 > 0 AND reynolds_number > 0 AND mesh_cells > 0",
            name=op.f("ck_case_revisions_positive"),
        ),
        sa.CheckConstraint("revision_number > 0", name=op.f("ck_case_revisions_revision_number")),
        sa.ForeignKeyConstraint(
            ["case_id"], ["simulation_cases.id"], name=op.f("fk_case_revisions_case_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_case_revisions")),
        sa.UniqueConstraint(
            "case_id",
            "configuration_sha256",
            name=op.f("uq_case_revisions_case_id_configuration_sha256"),
        ),
        sa.UniqueConstraint(
            "case_id", "revision_number", name=op.f("uq_case_revisions_case_id_revision_number")
        ),
        sa.UniqueConstraint("id", "case_id", name=op.f("uq_case_revisions_id_case_id")),
        sa.UniqueConstraint(
            "id", "configuration_sha256", name=op.f("uq_case_revisions_id_configuration_sha256")
        ),
    )
    op.create_index(
        op.f("ix_case_revisions_configuration_sha256"),
        "case_revisions",
        ["configuration_sha256"],
        unique=False,
    )
    op.create_index(
        op.f("ix_case_revisions_reynolds_number_angle_of_attack_deg"),
        "case_revisions",
        ["reynolds_number", "angle_of_attack_deg"],
        unique=False,
    )
    op.create_table(
        "proposals",
        sa.Column("case_id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("original_request", sa.Text(), nullable=True),
        sa.Column(
            "requested_parameters",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column("base_revision_id", sa.UUID(), nullable=True),
        sa.Column("proposed_revision_id", sa.UUID(), nullable=True),
        sa.Column(
            "differences", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True
        ),
        sa.Column(
            "validation", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status = 'DRAFT' OR validation IS NOT NULL", name=op.f("ck_proposals_validated")
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'INVALID') OR proposed_revision_id IS NOT NULL",
            name=op.f("ck_proposals_reviewed_has_revision"),
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'INVALID', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', 'SUPERSEDED')",
            name=op.f("ck_proposals_status"),
        ),
        sa.ForeignKeyConstraint(
            ["base_revision_id", "case_id"],
            ["case_revisions.id", "case_revisions.case_id"],
            name=op.f("fk_proposals_base_revision_id_case_id"),
        ),
        sa.ForeignKeyConstraint(
            ["case_id"], ["simulation_cases.id"], name=op.f("fk_proposals_case_id")
        ),
        sa.ForeignKeyConstraint(
            ["proposed_revision_id", "case_id"],
            ["case_revisions.id", "case_revisions.case_id"],
            name=op.f("fk_proposals_proposed_revision_id_case_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_proposals")),
        sa.UniqueConstraint(
            "id", "proposed_revision_id", name=op.f("uq_proposals_id_proposed_revision_id")
        ),
    )
    op.create_index(
        op.f("ix_proposals_case_id_created_at"),
        "proposals",
        ["case_id", "created_at"],
        unique=False,
    )
    op.create_index(op.f("ix_proposals_status"), "proposals", ["status"], unique=False)
    op.create_index(
        "uq_proposals_one_approved",
        "proposals",
        ["case_id"],
        unique=True,
        postgresql_where=sa.text("status = 'APPROVED'"),
    )
    op.create_index(
        "uq_proposals_one_awaiting",
        "proposals",
        ["case_id"],
        unique=True,
        postgresql_where=sa.text("status = 'AWAITING_APPROVAL'"),
    )
    op.create_table(
        "simulation_runs",
        sa.Column("revision_id", sa.UUID(), nullable=False),
        sa.Column("origin", sa.String(length=20), nullable=False),
        sa.Column("archive_reference", sa.String(length=200), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("solver_name", sa.String(length=100), nullable=False),
        sa.Column("solver_version", sa.String(length=200), nullable=False),
        sa.Column("environment_image", sa.String(length=200), nullable=True),
        sa.Column("input_manifest_sha256", sa.String(length=64), nullable=True),
        sa.Column(
            "input_manifest",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("exit_code", sa.Integer(), nullable=True),
        sa.Column("failure", sa.Text(), nullable=True),
        sa.Column(
            "provenance", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "input_manifest_sha256 IS NULL OR input_manifest_sha256 ~ '^[0-9a-f]{64}$'",
            name=op.f("ck_simulation_runs_input_manifest_sha256"),
        ),
        sa.CheckConstraint(
            "origin <> 'archived' OR (archive_reference IS NOT NULL AND status IN ('COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'))",
            name=op.f("ck_simulation_runs_archived_is_finished"),
        ),
        sa.CheckConstraint("origin = 'archived'", name=op.f("ck_simulation_runs_archived_only")),
        sa.CheckConstraint(
            "origin IN ('archived', 'executed')", name=op.f("ck_simulation_runs_origin")
        ),
        sa.CheckConstraint(
            "status <> 'COMPLETED' OR exit_code = 0",
            name=op.f("ck_simulation_runs_completed_exit_code"),
        ),
        sa.CheckConstraint(
            "status <> 'FAILED' OR failure IS NOT NULL",
            name=op.f("ck_simulation_runs_failed_has_reason"),
        ),
        sa.CheckConstraint(
            "status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED')",
            name=op.f("ck_simulation_runs_status"),
        ),
        sa.CheckConstraint(
            "started_at IS NULL OR completed_at >= started_at",
            name=op.f("ck_simulation_runs_time_order"),
        ),
        sa.ForeignKeyConstraint(
            ["revision_id"], ["case_revisions.id"], name=op.f("fk_simulation_runs_revision_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_simulation_runs")),
        sa.UniqueConstraint("archive_reference", name=op.f("uq_simulation_runs_archive_reference")),
    )
    op.create_index(
        op.f("ix_simulation_runs_revision_id"), "simulation_runs", ["revision_id"], unique=False
    )
    op.create_index(op.f("ix_simulation_runs_status"), "simulation_runs", ["status"], unique=False)
    op.create_table(
        "approvals",
        sa.Column("proposal_id", sa.UUID(), nullable=False),
        sa.Column("revision_id", sa.UUID(), nullable=False),
        sa.Column("configuration_sha256", sa.String(length=64), nullable=False),
        sa.Column("decision", sa.String(length=20), nullable=False),
        sa.Column("scope", sa.String(length=20), nullable=False),
        sa.Column("reviewer", sa.String(length=200), nullable=False),
        sa.Column("identity_kind", sa.String(length=30), nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "decision IN ('approved', 'rejected')", name=op.f("ck_approvals_decision")
        ),
        sa.CheckConstraint(
            "identity_kind IN ('local_development')", name=op.f("ck_approvals_identity_kind")
        ),
        sa.CheckConstraint("scope IN ('configuration')", name=op.f("ck_approvals_scope")),
        sa.ForeignKeyConstraint(
            ["proposal_id", "revision_id"],
            ["proposals.id", "proposals.proposed_revision_id"],
            name=op.f("fk_approvals_proposal_id_revision_id"),
        ),
        sa.ForeignKeyConstraint(
            ["revision_id", "configuration_sha256"],
            ["case_revisions.id", "case_revisions.configuration_sha256"],
            name=op.f("fk_approvals_revision_id_configuration_sha256"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_approvals")),
        sa.UniqueConstraint("proposal_id", "scope", name=op.f("uq_approvals_proposal_id_scope")),
    )
    op.create_index(op.f("ix_approvals_revision_id"), "approvals", ["revision_id"], unique=False)
    op.create_table(
        "assessments",
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("method_version", sa.String(length=50), nullable=False),
        sa.Column("numerical_convergence", sa.String(length=20), nullable=False),
        sa.Column("physical_validation_status", sa.String(length=20), nullable=False),
        sa.Column(
            "reasons", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column(
            "criteria", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column("stable_from_iteration", sa.Integer(), nullable=True),
        sa.Column(
            "final_window",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column("cl", sa.Float(precision=53), nullable=True),
        sa.Column("cd", sa.Float(precision=53), nullable=True),
        sa.Column("cl_peak_to_peak", sa.Float(precision=53), nullable=True),
        sa.Column("cd_peak_to_peak", sa.Float(precision=53), nullable=True),
        sa.Column("yplus_min", sa.Float(precision=53), nullable=True),
        sa.Column("yplus_mean", sa.Float(precision=53), nullable=True),
        sa.Column("yplus_max", sa.Float(precision=53), nullable=True),
        sa.Column(
            "pressure_integration",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column(
            "surface", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True
        ),
        sa.Column(
            "pitching_moment",
            postgresql.JSONB(none_as_null=True, astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column(
            "warnings", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "numerical_convergence <> 'converged' OR (stable_from_iteration IS NOT NULL AND final_window IS NOT NULL AND cl IS NOT NULL AND cd IS NOT NULL AND cl_peak_to_peak IS NOT NULL AND cd_peak_to_peak IS NOT NULL AND yplus_min IS NOT NULL AND yplus_mean IS NOT NULL AND yplus_max IS NOT NULL AND pressure_integration IS NOT NULL)",
            name=op.f("ck_assessments_converged_is_complete"),
        ),
        sa.CheckConstraint(
            "numerical_convergence = 'converged' OR jsonb_array_length(reasons) > 0",
            name=op.f("ck_assessments_failure_has_reason"),
        ),
        sa.CheckConstraint(
            "numerical_convergence IN ('converged', 'not_converged', 'not_assessable')",
            name=op.f("ck_assessments_numerical_convergence"),
        ),
        sa.CheckConstraint(
            "physical_validation_status IN ('not_validated')",
            name=op.f("ck_assessments_physical_validation_status"),
        ),
        sa.ForeignKeyConstraint(
            ["run_id"], ["simulation_runs.id"], name=op.f("fk_assessments_run_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_assessments")),
        sa.UniqueConstraint("id", "run_id", name=op.f("uq_assessments_id_run_id")),
        sa.UniqueConstraint(
            "run_id", "method_version", name=op.f("uq_assessments_run_id_method_version")
        ),
    )
    op.create_table(
        "run_events",
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("event_type", sa.String(length=100), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "detail", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("sequence > 0", name=op.f("ck_run_events_sequence")),
        sa.ForeignKeyConstraint(
            ["run_id"], ["simulation_runs.id"], name=op.f("fk_run_events_run_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_run_events")),
        sa.UniqueConstraint("run_id", "sequence", name=op.f("uq_run_events_run_id_sequence")),
    )
    op.create_table(
        "artifacts",
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("assessment_id", sa.UUID(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("artifact_type", sa.String(length=50), nullable=False),
        sa.Column("availability", sa.String(length=20), nullable=False),
        sa.Column("unavailable_reason", sa.Text(), nullable=True),
        sa.Column("storage_root", sa.String(length=50), nullable=True),
        sa.Column("relative_path", sa.String(length=500), nullable=True),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("content_type", sa.String(length=100), nullable=True),
        sa.Column("size_bytes", sa.BigInteger(), nullable=True),
        sa.Column(
            "provenance", postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=False
        ),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(availability = 'available' AND storage_root IS NOT NULL AND relative_path IS NOT NULL AND sha256 IS NOT NULL AND size_bytes IS NOT NULL AND content_type IS NOT NULL) OR (availability = 'unavailable' AND storage_root IS NULL AND relative_path IS NULL AND unavailable_reason IS NOT NULL)",
            name=op.f("ck_artifacts_location"),
        ),
        sa.CheckConstraint(
            "availability IN ('available', 'unavailable')", name=op.f("ck_artifacts_availability")
        ),
        sa.CheckConstraint(
            "relative_path IS NULL OR (relative_path !~ '^/' AND relative_path !~ '(^|/)\\.\\.(/|$)' AND relative_path !~ '\\\\')",
            name=op.f("ck_artifacts_relative_path"),
        ),
        sa.CheckConstraint(
            "sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'", name=op.f("ck_artifacts_sha256")
        ),
        sa.CheckConstraint(
            "size_bytes IS NULL OR size_bytes >= 0", name=op.f("ck_artifacts_size_bytes")
        ),
        sa.ForeignKeyConstraint(
            ["assessment_id", "run_id"],
            ["assessments.id", "assessments.run_id"],
            name=op.f("fk_artifacts_assessment_id_run_id"),
        ),
        sa.ForeignKeyConstraint(
            ["run_id"], ["simulation_runs.id"], name=op.f("fk_artifacts_run_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_artifacts")),
        sa.UniqueConstraint("run_id", "name", name=op.f("uq_artifacts_run_id_name")),
        sa.UniqueConstraint(
            "run_id",
            "storage_root",
            "relative_path",
            name=op.f("uq_artifacts_run_id_storage_root_relative_path"),
        ),
    )
    op.create_index(
        op.f("ix_artifacts_assessment_id"), "artifacts", ["assessment_id"], unique=False
    )


def downgrade() -> None:
    raise NotImplementedError("Downgrading would delete engineering records. Restore a backup.")
