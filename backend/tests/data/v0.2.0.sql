-- SPDX-License-Identifier: Apache-2.0
-- A database made by the v0.2.0 release, for the upgrade test: the imported baseline, one
-- approved, one rejected, one invalid and one open proposal. Written by pg_dump --inserts.
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (Debian 17.12-1.pgdg12+1)
-- Dumped by pg_dump version 17.12 (Debian 17.12-1.pgdg12+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: check_decision_applied(); Type: FUNCTION; Schema: public; Owner: ec_owner
--

CREATE FUNCTION public.check_decision_applied() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM proposals
                   WHERE id = NEW.proposal_id AND status = upper(NEW.decision)) THEN
        RAISE EXCEPTION 'Decision does not match its proposal'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NULL;
END $$;


ALTER FUNCTION public.check_decision_applied() OWNER TO ec_owner;

--
-- Name: guard_new_approval(); Type: FUNCTION; Schema: public; Owner: ec_owner
--

CREATE FUNCTION public.guard_new_approval() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM proposals
                   WHERE id = NEW.proposal_id AND status = 'AWAITING_APPROVAL') THEN
        RAISE EXCEPTION 'Proposal is not awaiting a decision'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;


ALTER FUNCTION public.guard_new_approval() OWNER TO ec_owner;

--
-- Name: guard_new_proposal(); Type: FUNCTION; Schema: public; Owner: ec_owner
--

CREATE FUNCTION public.guard_new_proposal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'A new proposal must be a draft' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;


ALTER FUNCTION public.guard_new_proposal() OWNER TO ec_owner;

--
-- Name: guard_proposal(); Type: FUNCTION; Schema: public; Owner: ec_owner
--

CREATE FUNCTION public.guard_proposal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF (NEW.id, NEW.case_id, NEW.requested_parameters, NEW.created_at)
           IS DISTINCT FROM (OLD.id, OLD.case_id, OLD.requested_parameters, OLD.created_at)
       OR NEW.original_request IS DISTINCT FROM OLD.original_request THEN
        RAISE EXCEPTION 'A proposal''s request cannot change'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status <> 'DRAFT' AND (NEW.proposed_revision_id, NEW.base_revision_id,
                                  NEW.differences, NEW.validation)
           IS DISTINCT FROM (OLD.proposed_revision_id, OLD.base_revision_id,
                             OLD.differences, OLD.validation) THEN
        RAISE EXCEPTION 'A validated proposal cannot change'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
        ('DRAFT', 'AWAITING_APPROVAL'), ('DRAFT', 'INVALID'),
        ('AWAITING_APPROVAL', 'APPROVED'), ('AWAITING_APPROVAL', 'REJECTED'),
        ('AWAITING_APPROVAL', 'SUPERSEDED'), ('APPROVED', 'SUPERSEDED')) THEN
        RAISE EXCEPTION 'Proposal cannot go from % to %', OLD.status, NEW.status
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status <> OLD.status AND NEW.status IN ('APPROVED', 'REJECTED') AND NOT EXISTS (
        SELECT 1 FROM approvals
        WHERE proposal_id = NEW.id AND scope = 'configuration' AND decision = lower(NEW.status)
    ) THEN
        RAISE EXCEPTION 'Proposal has no matching recorded decision'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;


ALTER FUNCTION public.guard_proposal() OWNER TO ec_owner;

--
-- Name: refuse_change(); Type: FUNCTION; Schema: public; Owner: ec_owner
--

CREATE FUNCTION public.refuse_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;


ALTER FUNCTION public.refuse_change() OWNER TO ec_owner;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: alembic_version; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.alembic_version (
    version_num character varying(32) NOT NULL
);


ALTER TABLE public.alembic_version OWNER TO ec_owner;

--
-- Name: approvals; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.approvals (
    proposal_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    configuration_sha256 character varying(64) NOT NULL,
    decision character varying(20) NOT NULL,
    scope character varying(20) NOT NULL,
    reviewer character varying(200) NOT NULL,
    identity_kind character varying(30) NOT NULL,
    comment text,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_approvals_decision CHECK (((decision)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT ck_approvals_identity_kind CHECK (((identity_kind)::text = 'local_development'::text)),
    CONSTRAINT ck_approvals_scope CHECK (((scope)::text = 'configuration'::text))
);


ALTER TABLE public.approvals OWNER TO ec_owner;

--
-- Name: artifacts; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.artifacts (
    run_id uuid NOT NULL,
    assessment_id uuid,
    name character varying(200) NOT NULL,
    artifact_type character varying(50) NOT NULL,
    availability character varying(20) NOT NULL,
    unavailable_reason text,
    storage_root character varying(50),
    relative_path character varying(500),
    sha256 character varying(64),
    content_type character varying(100),
    size_bytes bigint,
    provenance jsonb NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_artifacts_availability CHECK (((availability)::text = ANY ((ARRAY['available'::character varying, 'unavailable'::character varying])::text[]))),
    CONSTRAINT ck_artifacts_location CHECK (((((availability)::text = 'available'::text) AND (storage_root IS NOT NULL) AND (relative_path IS NOT NULL) AND (sha256 IS NOT NULL) AND (size_bytes IS NOT NULL) AND (content_type IS NOT NULL)) OR (((availability)::text = 'unavailable'::text) AND (storage_root IS NULL) AND (relative_path IS NULL) AND (unavailable_reason IS NOT NULL)))),
    CONSTRAINT ck_artifacts_relative_path CHECK (((relative_path IS NULL) OR (((relative_path)::text !~ '^/'::text) AND ((relative_path)::text !~ '(^|/)\.\.(/|$)'::text) AND ((relative_path)::text !~ '\\'::text)))),
    CONSTRAINT ck_artifacts_sha256 CHECK (((sha256 IS NULL) OR ((sha256)::text ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT ck_artifacts_size_bytes CHECK (((size_bytes IS NULL) OR (size_bytes >= 0)))
);


ALTER TABLE public.artifacts OWNER TO ec_owner;

--
-- Name: assessments; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.assessments (
    run_id uuid NOT NULL,
    method_version character varying(50) NOT NULL,
    numerical_convergence character varying(20) NOT NULL,
    physical_validation_status character varying(20) NOT NULL,
    reasons jsonb NOT NULL,
    criteria jsonb NOT NULL,
    stable_from_iteration integer,
    final_window jsonb,
    cl double precision,
    cd double precision,
    cl_peak_to_peak double precision,
    cd_peak_to_peak double precision,
    yplus_min double precision,
    yplus_mean double precision,
    yplus_max double precision,
    pressure_integration jsonb,
    surface jsonb,
    pitching_moment jsonb,
    warnings jsonb NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_assessments_converged_is_complete CHECK ((((numerical_convergence)::text <> 'converged'::text) OR ((stable_from_iteration IS NOT NULL) AND (final_window IS NOT NULL) AND (cl IS NOT NULL) AND (cd IS NOT NULL) AND (cl_peak_to_peak IS NOT NULL) AND (cd_peak_to_peak IS NOT NULL) AND (yplus_min IS NOT NULL) AND (yplus_mean IS NOT NULL) AND (yplus_max IS NOT NULL) AND (pressure_integration IS NOT NULL)))),
    CONSTRAINT ck_assessments_failure_has_reason CHECK ((((numerical_convergence)::text = 'converged'::text) OR (jsonb_array_length(reasons) > 0))),
    CONSTRAINT ck_assessments_numerical_convergence CHECK (((numerical_convergence)::text = ANY ((ARRAY['converged'::character varying, 'not_converged'::character varying, 'not_assessable'::character varying])::text[]))),
    CONSTRAINT ck_assessments_physical_validation_status CHECK (((physical_validation_status)::text = 'not_validated'::text))
);


ALTER TABLE public.assessments OWNER TO ec_owner;

--
-- Name: case_revisions; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.case_revisions (
    case_id uuid NOT NULL,
    revision_number integer NOT NULL,
    origin character varying(20) NOT NULL,
    angle_of_attack_deg double precision NOT NULL,
    freestream_velocity_m_s double precision NOT NULL,
    density_kg_m3 double precision NOT NULL,
    kinematic_viscosity_m2_s double precision NOT NULL,
    chord_m double precision NOT NULL,
    span_m double precision NOT NULL,
    reference_area_m2 double precision NOT NULL,
    reynolds_number double precision NOT NULL,
    mesh_cells integer NOT NULL,
    configuration jsonb NOT NULL,
    configuration_sha256 character varying(64) NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_case_revisions_configuration_sha256 CHECK (((configuration_sha256)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT ck_case_revisions_origin CHECK (((origin)::text = ANY ((ARRAY['user'::character varying, 'archive'::character varying])::text[]))),
    CONSTRAINT ck_case_revisions_positive CHECK (((freestream_velocity_m_s > (0)::double precision) AND (density_kg_m3 > (0)::double precision) AND (kinematic_viscosity_m2_s > (0)::double precision) AND (chord_m > (0)::double precision) AND (span_m > (0)::double precision) AND (reference_area_m2 > (0)::double precision) AND (reynolds_number > (0)::double precision) AND (mesh_cells > 0))),
    CONSTRAINT ck_case_revisions_revision_number CHECK ((revision_number > 0))
);


ALTER TABLE public.case_revisions OWNER TO ec_owner;

--
-- Name: case_templates; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.case_templates (
    key character varying(100) NOT NULL,
    version character varying(50) NOT NULL,
    name character varying(200) NOT NULL,
    solver character varying(100) NOT NULL,
    parameters jsonb NOT NULL,
    capabilities jsonb NOT NULL,
    definition_sha256 character varying(64) NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_case_templates_definition_sha256 CHECK (((definition_sha256)::text ~ '^[0-9a-f]{64}$'::text))
);


ALTER TABLE public.case_templates OWNER TO ec_owner;

--
-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.idempotency_keys (
    key character varying(200) NOT NULL,
    operation character varying(200) NOT NULL,
    request_sha256 character varying(64) NOT NULL,
    response jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.idempotency_keys OWNER TO ec_owner;

--
-- Name: projects; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.projects (
    name character varying(200) NOT NULL,
    description text,
    origin character varying(20) NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_projects_name_not_blank CHECK ((length(btrim((name)::text)) > 0)),
    CONSTRAINT ck_projects_origin CHECK (((origin)::text = ANY ((ARRAY['user'::character varying, 'archive'::character varying])::text[])))
);


ALTER TABLE public.projects OWNER TO ec_owner;

--
-- Name: proposals; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.proposals (
    case_id uuid NOT NULL,
    status character varying(20) NOT NULL,
    original_request text,
    requested_parameters jsonb NOT NULL,
    base_revision_id uuid,
    proposed_revision_id uuid,
    differences jsonb,
    validation jsonb,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_proposals_reviewed_has_revision CHECK ((((status)::text = ANY ((ARRAY['DRAFT'::character varying, 'INVALID'::character varying])::text[])) OR (proposed_revision_id IS NOT NULL))),
    CONSTRAINT ck_proposals_status CHECK (((status)::text = ANY ((ARRAY['DRAFT'::character varying, 'INVALID'::character varying, 'AWAITING_APPROVAL'::character varying, 'APPROVED'::character varying, 'REJECTED'::character varying, 'SUPERSEDED'::character varying])::text[]))),
    CONSTRAINT ck_proposals_validated CHECK ((((status)::text = 'DRAFT'::text) OR (validation IS NOT NULL)))
);


ALTER TABLE public.proposals OWNER TO ec_owner;

--
-- Name: run_events; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.run_events (
    run_id uuid NOT NULL,
    sequence integer NOT NULL,
    event_type character varying(100) NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    detail jsonb NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_run_events_sequence CHECK ((sequence > 0))
);


ALTER TABLE public.run_events OWNER TO ec_owner;

--
-- Name: simulation_cases; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.simulation_cases (
    project_id uuid NOT NULL,
    template_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_simulation_cases_name_not_blank CHECK ((length(btrim((name)::text)) > 0))
);


ALTER TABLE public.simulation_cases OWNER TO ec_owner;

--
-- Name: simulation_runs; Type: TABLE; Schema: public; Owner: ec_owner
--

CREATE TABLE public.simulation_runs (
    revision_id uuid NOT NULL,
    origin character varying(20) NOT NULL,
    archive_reference character varying(200),
    status character varying(20) NOT NULL,
    solver_name character varying(100) NOT NULL,
    solver_version character varying(200) NOT NULL,
    environment_image character varying(200),
    input_manifest_sha256 character varying(64),
    input_manifest jsonb,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    exit_code integer,
    failure text,
    provenance jsonb NOT NULL,
    id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_simulation_runs_archived_is_finished CHECK ((((origin)::text <> 'archived'::text) OR ((archive_reference IS NOT NULL) AND ((status)::text = ANY ((ARRAY['COMPLETED'::character varying, 'FAILED'::character varying, 'CANCELLED'::character varying, 'INTERRUPTED'::character varying])::text[]))))),
    CONSTRAINT ck_simulation_runs_archived_only CHECK (((origin)::text = 'archived'::text)),
    CONSTRAINT ck_simulation_runs_completed_exit_code CHECK ((((status)::text <> 'COMPLETED'::text) OR (exit_code = 0))),
    CONSTRAINT ck_simulation_runs_failed_has_reason CHECK ((((status)::text <> 'FAILED'::text) OR (failure IS NOT NULL))),
    CONSTRAINT ck_simulation_runs_input_manifest_sha256 CHECK (((input_manifest_sha256 IS NULL) OR ((input_manifest_sha256)::text ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT ck_simulation_runs_origin CHECK (((origin)::text = ANY ((ARRAY['archived'::character varying, 'executed'::character varying])::text[]))),
    CONSTRAINT ck_simulation_runs_status CHECK (((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'RUNNING'::character varying, 'COMPLETED'::character varying, 'FAILED'::character varying, 'CANCELLED'::character varying, 'INTERRUPTED'::character varying])::text[]))),
    CONSTRAINT ck_simulation_runs_time_order CHECK (((started_at IS NULL) OR (completed_at >= started_at)))
);


ALTER TABLE public.simulation_runs OWNER TO ec_owner;

--
-- Data for Name: alembic_version; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.alembic_version VALUES
	('0003');


--
-- Data for Name: approvals; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.approvals VALUES
	('a332d5bd-eb45-4b8c-98a7-55363c545b82', '1b9f9153-2d4c-4abe-9589-e40d1f3fb1a8', 'dc304fbe9bc57fa20fd40fd190149156c537ba80c81ad05d694c5404afc4d4d4', 'approved', 'configuration', 'local-developer', 'local_development', NULL, '5c7c5fde-7467-4214-b33f-b9ba1793e28a', '2026-12-25 19:29:37.646868+00'),
	('28ab7a36-6a29-4ee8-a61d-08228cfe12c3', '0179828e-a7de-49b1-b727-690078911567', '113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d', 'rejected', 'configuration', 'local-developer', 'local_development', NULL, '0632b69d-4c35-4097-bd45-7c34fa18dfac', '2026-12-25 19:29:37.732301+00');


--
-- Data for Name: artifacts; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.artifacts VALUES
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', NULL, 'examples/failed-boundary-condition/approval.json', 'approval_record', 'available', NULL, 'examples', 'failed-boundary-condition/approval.json', 'ca9327448da8a33a29b195321a697d6ca26baeb57c1768eea3b5d4fb1e55b176', 'application/json', 186, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '7c285ae3-784c-5ef4-b7ca-4618b7637ece', '2026-12-25 19:29:33.522931+00'),
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', NULL, 'examples/failed-boundary-condition/exit.json', 'exit_record', 'available', NULL, 'examples', 'failed-boundary-condition/exit.json', 'd0328730dcbc43cadc803a01fd912318deceee03350c5fcd4e529b74f524c36b', 'application/json', 101, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '10dc940e-03ad-5fb3-b7f9-e41ae5b49f82', '2026-12-25 19:29:33.522931+00'),
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', NULL, 'examples/failed-boundary-condition/simpleFoam.log', 'solver_log', 'available', NULL, 'examples', 'failed-boundary-condition/simpleFoam.log', '7413768390c0287a4774f4581ea27d526b1d8b7aee61993310313f1271f8c1f2', 'text/plain', 1601, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', 'ec768a6c-03a7-5ae6-9568-975e7a1e889c', '2026-12-25 19:29:33.522931+00'),
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', NULL, 'unavailable/solver-inputs', 'solver_input', 'unavailable', 'The input files of this run were not published.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '12d913e9-46ff-53bc-9320-c4f4bc899f51', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/data/history-0.csv', 'residual_force_history', 'available', NULL, 'baseline', 'data/history-0.csv', 'b2fcdf47c7b5d9a1cde485616cf9ab89904129c927ef3a91991d764b5b2034bc', 'text/csv', 331080, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'c05e451c-134f-5825-a3ab-f41cf9d9140c', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/data/wall-0.csv', 'wall_data', 'available', NULL, 'baseline', 'data/wall-0.csv', '15552c1afcbf7e1b83de4048db74b71fbec8ba024f24b0b3b64497d3cb92892a', 'text/csv', 33937, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'f4df36b3-80cf-5be4-af6e-828ab9855935', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/data/velocity-samples-0.csv', 'velocity_samples', 'available', NULL, 'baseline', 'data/velocity-samples-0.csv', '4e31968d632bf3ac4628d7abd280f92c40eba53e2a0f4785e0b2772a19f76dcb', 'text/csv', 175903, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'f1220b0e-e2a2-5f50-802e-70fc6d624be8', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/figures/pressure-aoa0.png', 'figure', 'available', NULL, 'baseline', 'figures/pressure-aoa0.png', '7926d46f8a8788ea6583ca6d7ad9d7fd12d147e9101fc2ae495b15c848be2144', 'image/png', 97327, '{"origin": "rendered 2026-12-24 from the unmodified baseline output", "release": "v0.1.0"}', '3474329e-ebb6-5226-bd2f-958e4587de97', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/figures/speed-aoa0.png', 'figure', 'available', NULL, 'baseline', 'figures/speed-aoa0.png', '3b4a35fbfb22c61cd9bb028380516c8e9b41ed6fae148bc840eadd74e2ffa578', 'image/png', 87292, '{"origin": "rendered 2026-12-24 from the unmodified baseline output", "release": "v0.1.0"}', '337b8e7e-f021-5eeb-87ce-dcc1b419de93', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/figures/vectors-aoa0.png', 'figure', 'available', NULL, 'baseline', 'figures/vectors-aoa0.png', '1f003d67230e3285e630c11f74af8c9642bd0a3d3e73558f075e9d9e74198330', 'image/png', 167479, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'b9d296c4-1b15-5d44-a39f-96c091235196', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/figures/convergence.svg', 'figure', 'available', NULL, 'baseline', 'figures/convergence.svg', 'd621c30eb90afbf6d2fae1405aa9ccb87b80374e2453a9d9f192c0955424d1bf', 'image/svg+xml', 399507, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '32d61f63-07a5-560d-957e-f71f50a6ca08', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/figures/surface.svg', 'figure', 'available', NULL, 'baseline', 'figures/surface.svg', 'be150c7220ad02087455d3a933ab37279632eab36f7bfdf77310fc0485ebcabc', 'image/svg+xml', 23680, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'f95f8d6a-656a-555c-bd00-7657a6642ad8', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/figures/mesh-revised-leading-edge.png', 'figure', 'available', NULL, 'baseline', 'figures/mesh-revised-leading-edge.png', 'b0e90683cc0d7c84310f0bc08bcfcf41fe7221d11ca99f5e1784e6ca9d875a7e', 'image/png', 610125, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '61f668cc-ad54-58cf-818e-1c9185f4d070', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/figures/mesh-revised-trailing-edge.png', 'figure', 'available', NULL, 'baseline', 'figures/mesh-revised-trailing-edge.png', 'dba89ecf3684fa107f4dae01f6fd1fd4fd80d0f7694cfe7102ddc49e68a64500', 'image/png', 742620, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '4d6204f6-5607-587d-9816-3957861f4ecb', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/summaries/assessment.json', 'assessment_summary', 'available', NULL, 'baseline', 'summaries/assessment.json', 'be0a548874b9012c9184ab89c986b39d051dae81a0904b458f5836db44378ef0', 'application/json', 2542, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'a0289a80-4ade-5175-a2e7-04e8caba4427', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '03073f28-c3b6-5b8b-bbff-cd9804af574f', 'baseline/summaries/moment.json', 'moment_summary', 'available', NULL, 'baseline', 'summaries/moment.json', '178d66df4318aa71f62bad1a508fb147cc92f91a8368d2daa51e311f7c740354', 'application/json', 1020, '{"origin": "derived 2026-12-24 from the unmodified baseline output", "release": "v0.1.0"}', 'e8cf9a9b-3c39-58a2-a159-086858ffdeb4', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/summaries/mesh-quality.json', 'mesh_quality', 'available', NULL, 'baseline', 'summaries/mesh-quality.json', '67986a629238f9c787c5af5217297e0c89f4f865f515ba38325b7d397b677508', 'application/json', 639, '{"origin": "extracted 2026-12-24 from the original checkMesh logs", "release": "v0.1.0"}', '0fa0eb69-8c1e-5898-ac6b-ce6c2f3b0415', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/provenance/provenance.json', 'provenance', 'available', NULL, 'baseline', 'provenance/provenance.json', '16448fb076223f1b55d22f421fed53705d496f4b955bbbced2a84686314fd899', 'application/json', 5554, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '58fa8064-d041-5c9a-b379-700fadc3b439', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'baseline/provenance/input-manifest.json', 'input_manifest', 'available', NULL, 'baseline', 'provenance/input-manifest.json', '23ff8f4e4c1ee1d4d69c7cffc39e798a1031149ff8bee01f4bc187c39088c590', 'application/json', 3888, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '5e79f3b3-e991-51a8-8113-614ccc4b043a', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/simpleFoam.log', 'solver_log', 'unavailable', 'Kept out of the repository because of its size.', NULL, NULL, 'f7826c31127d9159abeb51e1fcc0f350e30abcfba8311bed4ed6c4a7074a3f03', NULL, NULL, '{"release": "v0.1.0"}', '9cacb0a9-fff7-5ffa-83e3-f4680d73c124', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/fields', 'solver_fields', 'unavailable', 'Kept out of the repository because of its size.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '56842bf5-7902-5739-bdc2-1469c381cd12', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/polyMesh', 'mesh', 'unavailable', 'Kept out of the repository because of its size. Its file hashes are in the run''s input manifest.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '9cb70fcf-d72c-5e65-b81c-09e2753ba506', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/coefficient.dat', 'force_coefficients', 'unavailable', 'The solver''s file was not published.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '13956011-422d-5bae-b067-42eec6c1ad3f', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/approval.json', 'approval_record', 'unavailable', 'Not published. The provenance file records its time and result.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '6f4523a6-9959-591b-84a3-ab00dd0f97b4', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', NULL, 'unavailable/exit.json', 'exit_record', 'unavailable', 'Not published. The provenance file records its time and result.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '18184b9c-f4f7-5e59-aa14-ffc5bf84c006', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/data/history-5.csv', 'residual_force_history', 'available', NULL, 'baseline', 'data/history-5.csv', '942ce76fd4125af7be67d6210110b9f3176f3848271f04742dba0a421ac536c4', 'text/csv', 314085, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'a3146fdd-74cd-509b-890d-33a6bf90229a', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/data/wall-5.csv', 'wall_data', 'available', NULL, 'baseline', 'data/wall-5.csv', '3b17e7026046a85407dbbd2f1df47c9c9eb6311b05438030b5a3052ad72da3e7', 'text/csv', 33899, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '02c5456d-559b-5b61-af93-12c036de8c55', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/data/velocity-samples-5.csv', 'velocity_samples', 'available', NULL, 'baseline', 'data/velocity-samples-5.csv', 'f4f055f5d6b5f41bee65aae09c35b4623599a3049e70aa6df5376f091fca7bdb', 'text/csv', 175259, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '2e434598-3fff-5f0b-a5f1-a7ce0dd92602', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/figures/pressure-aoa5.png', 'figure', 'available', NULL, 'baseline', 'figures/pressure-aoa5.png', 'c954901f2cb51aa4082e69fbae31c1a45a2cb2d5a4e4f12b6e595cfe2adce521', 'image/png', 81082, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '6be97d3e-1152-5647-9178-ac66c46882e7', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/figures/speed-aoa5.png', 'figure', 'available', NULL, 'baseline', 'figures/speed-aoa5.png', '59c5ee3e1fd784723cc7e7eb5405ee858f021393de5d729a6e1935f8e01533ac', 'image/png', 78937, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '4645189c-168d-5901-8b1e-bef1c94e1cd8', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/figures/vectors-aoa5.png', 'figure', 'available', NULL, 'baseline', 'figures/vectors-aoa5.png', '157a7de35b4fb7e4c033a54befef5b4c1d425bb4b07e7106c797753085cb00e6', 'image/png', 162626, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '7bac7e7d-602e-59bb-a6ae-7a9eba065589', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/figures/convergence.svg', 'figure', 'available', NULL, 'baseline', 'figures/convergence.svg', 'd621c30eb90afbf6d2fae1405aa9ccb87b80374e2453a9d9f192c0955424d1bf', 'image/svg+xml', 399507, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '434f7591-0e09-5b65-b797-ebdb1cfd7314', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/figures/surface.svg', 'figure', 'available', NULL, 'baseline', 'figures/surface.svg', 'be150c7220ad02087455d3a933ab37279632eab36f7bfdf77310fc0485ebcabc', 'image/svg+xml', 23680, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '7538ce05-dd19-5f50-ab85-3ab44a4a4f17', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/figures/mesh-revised-leading-edge.png', 'figure', 'available', NULL, 'baseline', 'figures/mesh-revised-leading-edge.png', 'b0e90683cc0d7c84310f0bc08bcfcf41fe7221d11ca99f5e1784e6ca9d875a7e', 'image/png', 610125, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'dd77e226-2197-5037-ab38-7058c95f6cd8', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/figures/mesh-revised-trailing-edge.png', 'figure', 'available', NULL, 'baseline', 'figures/mesh-revised-trailing-edge.png', 'dba89ecf3684fa107f4dae01f6fd1fd4fd80d0f7694cfe7102ddc49e68a64500', 'image/png', 742620, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', '87758a02-c6e0-524c-a764-0795ab729eaa', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/summaries/assessment.json', 'assessment_summary', 'available', NULL, 'baseline', 'summaries/assessment.json', 'be0a548874b9012c9184ab89c986b39d051dae81a0904b458f5836db44378ef0', 'application/json', 2542, '{"origin": "unmodified baseline output, 2026-12-23", "release": "v0.1.0"}', 'dc4c1a5d-7100-595b-ad4b-434299f1629e', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '6d8fe103-b375-5cdd-bf04-067d972418d8', 'baseline/summaries/moment.json', 'moment_summary', 'available', NULL, 'baseline', 'summaries/moment.json', '178d66df4318aa71f62bad1a508fb147cc92f91a8368d2daa51e311f7c740354', 'application/json', 1020, '{"origin": "derived 2026-12-24 from the unmodified baseline output", "release": "v0.1.0"}', 'e573d988-8393-5e8d-84ff-c4666dca0eb0', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/summaries/mesh-quality.json', 'mesh_quality', 'available', NULL, 'baseline', 'summaries/mesh-quality.json', '67986a629238f9c787c5af5217297e0c89f4f865f515ba38325b7d397b677508', 'application/json', 639, '{"origin": "extracted 2026-12-24 from the original checkMesh logs", "release": "v0.1.0"}', 'ac790845-bd34-54b8-af7c-1280b9bf7c9b', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/provenance/provenance.json', 'provenance', 'available', NULL, 'baseline', 'provenance/provenance.json', '16448fb076223f1b55d22f421fed53705d496f4b955bbbced2a84686314fd899', 'application/json', 5554, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '11078ef9-9274-5aab-ac24-5ed54b11f4b4', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'baseline/provenance/input-manifest.json', 'input_manifest', 'available', NULL, 'baseline', 'provenance/input-manifest.json', '23ff8f4e4c1ee1d4d69c7cffc39e798a1031149ff8bee01f4bc187c39088c590', 'application/json', 3888, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '9385342c-bd19-59ca-84c0-1b4feef73153', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'unavailable/simpleFoam.log', 'solver_log', 'unavailable', 'Kept out of the repository because of its size.', NULL, NULL, '67010d2cc01b8f3941954090cb83a5eccab7179c8e50eb5bae6c1efdb7d7a1ae', NULL, NULL, '{"release": "v0.1.0"}', '7f2ff4db-586b-59a9-9a20-3b55a5536349', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'unavailable/fields', 'solver_fields', 'unavailable', 'Kept out of the repository because of its size.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '9c391c3f-be67-52f3-aba4-cbc9beded7fe', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'unavailable/polyMesh', 'mesh', 'unavailable', 'Kept out of the repository because of its size. Its file hashes are in the run''s input manifest.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', '27120e91-d3bc-50f6-9d52-357ef38a41a3', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'unavailable/coefficient.dat', 'force_coefficients', 'unavailable', 'The solver''s file was not published.', NULL, NULL, NULL, NULL, NULL, '{"release": "v0.1.0"}', 'dd92a70c-9f98-5b50-bc89-3fb2fe68d183', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'examples/successful-aoa5/approval.json', 'approval_record', 'available', NULL, 'examples', 'successful-aoa5/approval.json', '45170c59f369d6bae120715eb156cbf42daa60088594145b8427a693917e4e82', 'application/json', 186, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '57a111de-2708-5de2-bf5c-fbd30f5ce1b8', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'examples/successful-aoa5/exit.json', 'exit_record', 'available', NULL, 'examples', 'successful-aoa5/exit.json', '208f31a4804f93a66acdc663e66ee3f86d62bba9f5469b4d7a17279cf6917970', 'application/json', 101, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', '477f4709-e0e5-5b2d-ae93-92532a1af1b8', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', NULL, 'examples/successful-aoa5/simpleFoam-excerpt.log', 'solver_log_excerpt', 'available', NULL, 'examples', 'successful-aoa5/simpleFoam-excerpt.log', '78b61e353edf2157d94b577efa7dfcfe3358904b4857f99cb6fd3976ed10be6e', 'text/plain', 5708, '{"origin": "published in the v0.1.0 tag", "release": "v0.1.0"}', 'c4e15edd-84d5-5d23-8795-b5cef370d8ab', '2026-12-25 19:29:33.522931+00');


--
-- Data for Name: assessments; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.assessments VALUES
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', '1', 'not_assessable', 'not_validated', '["Incomplete solver exit", "FOAM FATAL IO ERROR: Entry ''freestreamValue'' not found"]', '{"limits": {"k": 0.00001, "p": 0.0001, "Cd": 0.0001, "Cl": 0.001, "Ux": 0.00001, "Uy": 0.00001, "omega": 0.00001}, "window": 100, "iterations": 2000, "coefficient_limits_are": "peak-to-peak over the window"}', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '[{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}]', '4ad726f1-1e41-54fb-90da-6f0df55fc4a7', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', '1', 'converged', 'not_validated', '[]', '{"limits": {"k": 0.00001, "p": 0.0001, "Cd": 0.0001, "Cl": 0.001, "Ux": 0.00001, "Uy": 0.00001, "omega": 0.00001}, "window": 100, "iterations": 2000, "coefficient_limits_are": "peak-to-peak over the window"}', 563, '{"k": 0.0000000000905652383544, "p": 0.0000000392839381525, "Cd": 0.000000000006070000405089537, "Cl": 0.00000000013486252372099996, "Ux": 0.000000000114742247109, "Uy": 0.000000000181863434451, "omega": 0.0000000000855007224265}', 6.00465653565e-10, 0.00880579891091, 1.3486252372099996e-10, 6.070000405089537e-12, 1.91532976666, 48.6892450306, 64.0902597456, '{"agrees": true, "solver": {"Cd": 0.00187167965426, "Cl": 0.000000000603681699332}, "tolerance": 0.00001, "independent": {"Cd": 0.0018716796542489853, "Cl": 0.0000000006037217632858373}, "absolute_difference": {"Cd": 0.000000000000011014626710714737, "Cl": 0.000000000000040063953837291257}}', '{"lower": {"Cp_min": -0.40928422079555554, "xc_at_min": 0.12302142688449999, "faces_below_30": 23, "length_pct_below_30": 6.353309940841398}, "upper": {"Cp_min": -0.40928422150444443, "xc_at_min": 0.12302142688449999, "faces_below_30": 23, "length_pct_below_30": 6.353309940841398}}', '{"angle": 0, "agrees": true, "centre": [0.25, 0.0, 0.0], "openfoam": {"axis": [0.0, 0.0, -1.0], "CmPitch": -0.000000000115811182897, "CmPitch_viscous": -0.0000000000024497870628, "CmPitch_pressure": -0.000000000113361395834}, "convention": "OpenFOAM v1912 reports CmPitch about -Z, positive nose up. Cm_z is about +Z, positive nose down. Both use the quarter chord.", "independent": {"axis": [0.0, 0.0, 1.0], "Cm_z_pressure": 0.00000000011334899807833817}, "difference_on_openfoam_axis": 0.000000000000012397755661829696}', '[{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}, {"code": "near_wall_low_yplus", "field": "mesh", "message": "y+ is below 30 on 23 upper and 23 lower wall faces, where the wall functions are unsuitable.", "category": "engineering_warning"}]', '03073f28-c3b6-5b8b-bbff-cd9804af574f', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '1', 'converged', 'not_validated', '[]', '{"limits": {"k": 0.00001, "p": 0.0001, "Cd": 0.0001, "Cl": 0.001, "Ux": 0.00001, "Uy": 0.00001, "omega": 0.00001}, "window": 100, "iterations": 2000, "coefficient_limits_are": "peak-to-peak over the window"}', 715, '{"k": 0.00000000010001766444, "p": 0.00000000539316932122, "Cd": 0.00000000035140000111122394, "Cl": 0.000000005285999971071931, "Ux": 0.000000000104127046369, "Uy": 0.000000000109953849915, "omega": 0.0000000000977721948141}', 0.527213642142, 0.0116358902154, 5.285999971071931e-09, 3.5140000111122394e-10, 1.67855920039, 49.320396037, 78.6772100266, '{"agrees": true, "solver": {"Cd": 0.00488149167761, "Cl": 0.527798513524}, "tolerance": 0.00001, "independent": {"Cd": 0.004881491677616777, "Cl": 0.5277985135242147}, "absolute_difference": {"Cd": 0.000000000000006776697258903397, "Cl": 0.00000000000021471713296250527}}', '{"lower": {"Cp_min": -0.05026130764022222, "xc_at_min": 0.3880613707695, "faces_below_30": 25, "length_pct_below_30": 7.261834362281742}, "upper": {"Cp_min": -1.7558779622533331, "xc_at_min": 0.008697037876715, "faces_below_30": 23, "length_pct_below_30": 6.353309940841398}}', '{"angle": 5, "agrees": true, "centre": [0.25, 0.0, 0.0], "openfoam": {"axis": [0.0, 0.0, -1.0], "CmPitch": 0.00337124153918, "CmPitch_viscous": 0.0000239628095083, "CmPitch_pressure": 0.00334727872967}, "convention": "OpenFOAM v1912 reports CmPitch about -Z, positive nose up. Cm_z is about +Z, positive nose down. Both use the quarter chord.", "independent": {"axis": [0.0, 0.0, 1.0], "Cm_z_pressure": -0.0033472787296750617}, "difference_on_openfoam_axis": 0.000000000000005061489422031329}', '[{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}, {"code": "near_wall_low_yplus", "field": "mesh", "message": "y+ is below 30 on 23 upper and 25 lower wall faces, where the wall functions are unsuitable.", "category": "engineering_warning"}, {"code": "suction_peak_low_yplus", "field": "mesh", "values": {"yplus": 3.36454986166, "cp_min": -1.7558779622533331, "x_over_c": 0.008697037876715}, "message": "Near-wall resolution at the suction peak is unsuitable for the intended wall-function treatment, which affects lift and pressure drag by an unknown amount.", "category": "engineering_warning"}]', '6d8fe103-b375-5cdd-bf04-067d972418d8', '2026-12-25 19:29:33.522931+00');


--
-- Data for Name: case_revisions; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.case_revisions VALUES
	('361c26f0-8bb6-5421-8e00-a3c32ab15c1e', 1, 'archive', 0, 30, 1.225, 1.5e-05, 1, 1, 1, 2000000, 80640, '{"mesh": {"cells": 80640, "variant": "revised", "radial_layers": 112, "wake_intervals_per_side": 200, "surface_intervals_per_side": 160}, "schema": 1, "solver": {"algorithm": "steady SIMPLE", "iterations": 2000, "application": "simpleFoam", "openfoam_version": "v1912", "turbulence_model": "kOmegaSST"}, "derived": {"drag_direction": [1.0, 0.0, 0.0], "lift_direction": [0.0, 1.0, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [30.0, 0.0, 0.0], "kinematic_dynamic_pressure": 450.0}, "physical": {"span": {"unit": "m", "value": 1.0}, "chord": {"unit": "m", "value": 1.0}, "density": {"unit": "kg/m^3", "value": 1.225}, "angle_of_attack": {"unit": "deg", "value": 0.0}, "freestream_velocity": {"unit": "m/s", "value": 30.0}, "kinematic_viscosity": {"unit": "m^2/s", "value": 0.000015}}, "template": {"key": "naca0012", "version": "1.0.0", "definition_sha256": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, "assumptions": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"], "conventions": {"aerofoil": "fixed; the freestream, lift and drag axes rotate together", "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, "input_sha256": null, "boundary_conditions": {"outlet": "zero gradient, fixed pressure of 0", "airfoil": "no slip, wall functions for k, omega and nut", "farfield": "freestream velocity and turbulence, freestreamPressure without the required freestreamValue", "frontAndBack": "empty, two-dimensional"}}', 'e498be93989a7538aa0f185b16d68f18e4bebf87b307735429046664de8b7caa', '29b66e1f-ad4f-58de-8573-98e0b9693ee1', '2026-12-25 19:29:33.522931+00'),
	('361c26f0-8bb6-5421-8e00-a3c32ab15c1e', 2, 'archive', 0, 30, 1.225, 1.5e-05, 1, 1, 1, 2000000, 80640, '{"mesh": {"cells": 80640, "variant": "revised", "radial_layers": 112, "wake_intervals_per_side": 200, "surface_intervals_per_side": 160}, "schema": 1, "solver": {"algorithm": "steady SIMPLE", "iterations": 2000, "application": "simpleFoam", "openfoam_version": "v1912", "turbulence_model": "kOmegaSST"}, "derived": {"drag_direction": [1.0, 0.0, 0.0], "lift_direction": [0.0, 1.0, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [30.0, 0.0, 0.0], "kinematic_dynamic_pressure": 450.0}, "physical": {"span": {"unit": "m", "value": 1.0}, "chord": {"unit": "m", "value": 1.0}, "density": {"unit": "kg/m^3", "value": 1.225}, "angle_of_attack": {"unit": "deg", "value": 0.0}, "freestream_velocity": {"unit": "m/s", "value": 30.0}, "kinematic_viscosity": {"unit": "m^2/s", "value": 0.000015}}, "template": {"key": "naca0012", "version": "1.0.0", "definition_sha256": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, "assumptions": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"], "conventions": {"aerofoil": "fixed; the freestream, lift and drag axes rotate together", "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, "input_sha256": {"0/U": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05"}, "boundary_conditions": {"outlet": "zero gradient, fixed pressure of 0", "airfoil": "no slip, wall functions for k, omega and nut", "farfield": "freestream velocity and turbulence, freestreamPressure of 0", "frontAndBack": "empty, two-dimensional"}}', 'dc304fbe9bc57fa20fd40fd190149156c537ba80c81ad05d694c5404afc4d4d4', 'b5b45bfa-1041-506e-aa60-5286de2bdb7b', '2026-12-25 19:29:33.522931+00'),
	('6796e4a1-655b-52ad-b775-e5c1a398b9d7', 1, 'archive', 5, 30, 1.225, 1.5e-05, 1, 1, 1, 2000000, 80640, '{"mesh": {"cells": 80640, "variant": "revised", "radial_layers": 112, "wake_intervals_per_side": 200, "surface_intervals_per_side": 160}, "schema": 1, "solver": {"algorithm": "steady SIMPLE", "iterations": 2000, "application": "simpleFoam", "openfoam_version": "v1912", "turbulence_model": "kOmegaSST"}, "derived": {"drag_direction": [0.9961946980917455, 0.08715574274765817, 0.0], "lift_direction": [-0.08715574274765817, 0.9961946980917455, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [29.885840942752367, 2.614672282429745, 0.0], "kinematic_dynamic_pressure": 450.0}, "physical": {"span": {"unit": "m", "value": 1.0}, "chord": {"unit": "m", "value": 1.0}, "density": {"unit": "kg/m^3", "value": 1.225}, "angle_of_attack": {"unit": "deg", "value": 5.0}, "freestream_velocity": {"unit": "m/s", "value": 30.0}, "kinematic_viscosity": {"unit": "m^2/s", "value": 0.000015}}, "template": {"key": "naca0012", "version": "1.0.0", "definition_sha256": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, "assumptions": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"], "conventions": {"aerofoil": "fixed; the freestream, lift and drag axes rotate together", "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, "input_sha256": {"0/U": "42642d520ad9792993063b6d744562480744461e04be75046115e0601b8fdda3", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "77935e70bac720bc7f7794a71684af4b795dabcb8623a2d8f11a905397b0ce9f", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05"}, "boundary_conditions": {"outlet": "zero gradient, fixed pressure of 0", "airfoil": "no slip, wall functions for k, omega and nut", "farfield": "freestream velocity and turbulence, freestreamPressure of 0", "frontAndBack": "empty, two-dimensional"}}', '113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d', '32f94bba-0435-5afe-a03c-c86a1b401e5b', '2026-12-25 19:29:33.522931+00'),
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 1, 'user', 0, 30, 1.225, 1.5e-05, 1, 1, 1, 2000000, 80640, '{"mesh": {"cells": 80640, "variant": "revised", "radial_layers": 112, "wake_intervals_per_side": 200, "surface_intervals_per_side": 160}, "schema": 1, "solver": {"algorithm": "steady SIMPLE", "iterations": 2000, "application": "simpleFoam", "openfoam_version": "v1912", "turbulence_model": "kOmegaSST"}, "derived": {"drag_direction": [1.0, 0.0, 0.0], "lift_direction": [0.0, 1.0, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [30.0, 0.0, 0.0], "kinematic_dynamic_pressure": 450.0}, "physical": {"span": {"unit": "m", "value": 1.0}, "chord": {"unit": "m", "value": 1.0}, "density": {"unit": "kg/m^3", "value": 1.225}, "angle_of_attack": {"unit": "deg", "value": 0.0}, "freestream_velocity": {"unit": "m/s", "value": 30.0}, "kinematic_viscosity": {"unit": "m^2/s", "value": 0.000015}}, "template": {"key": "naca0012", "version": "1.0.0", "definition_sha256": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, "assumptions": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"], "conventions": {"aerofoil": "fixed; the freestream, lift and drag axes rotate together", "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, "input_sha256": {"0/U": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05"}, "boundary_conditions": {"outlet": "zero gradient, fixed pressure of 0", "airfoil": "no slip, wall functions for k, omega and nut", "farfield": "freestream velocity and turbulence, freestreamPressure of 0", "frontAndBack": "empty, two-dimensional"}}', 'dc304fbe9bc57fa20fd40fd190149156c537ba80c81ad05d694c5404afc4d4d4', '1b9f9153-2d4c-4abe-9589-e40d1f3fb1a8', '2026-12-25 19:29:35.481762+00'),
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 2, 'user', 5, 30, 1.225, 1.5e-05, 1, 1, 1, 2000000, 80640, '{"mesh": {"cells": 80640, "variant": "revised", "radial_layers": 112, "wake_intervals_per_side": 200, "surface_intervals_per_side": 160}, "schema": 1, "solver": {"algorithm": "steady SIMPLE", "iterations": 2000, "application": "simpleFoam", "openfoam_version": "v1912", "turbulence_model": "kOmegaSST"}, "derived": {"drag_direction": [0.9961946980917455, 0.08715574274765817, 0.0], "lift_direction": [-0.08715574274765817, 0.9961946980917455, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [29.885840942752367, 2.614672282429745, 0.0], "kinematic_dynamic_pressure": 450.0}, "physical": {"span": {"unit": "m", "value": 1.0}, "chord": {"unit": "m", "value": 1.0}, "density": {"unit": "kg/m^3", "value": 1.225}, "angle_of_attack": {"unit": "deg", "value": 5.0}, "freestream_velocity": {"unit": "m/s", "value": 30.0}, "kinematic_viscosity": {"unit": "m^2/s", "value": 0.000015}}, "template": {"key": "naca0012", "version": "1.0.0", "definition_sha256": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, "assumptions": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"], "conventions": {"aerofoil": "fixed; the freestream, lift and drag axes rotate together", "pitching_moment": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, "input_sha256": {"0/U": "42642d520ad9792993063b6d744562480744461e04be75046115e0601b8fdda3", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "77935e70bac720bc7f7794a71684af4b795dabcb8623a2d8f11a905397b0ce9f", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05"}, "boundary_conditions": {"outlet": "zero gradient, fixed pressure of 0", "airfoil": "no slip, wall functions for k, omega and nut", "farfield": "freestream velocity and turbulence, freestreamPressure of 0", "frontAndBack": "empty, two-dimensional"}}', '113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d', '0179828e-a7de-49b1-b727-690078911567', '2026-12-25 19:29:37.689652+00');


--
-- Data for Name: case_templates; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.case_templates VALUES
	('naca0012', '1.0.0', 'NACA 0012 aerofoil, steady incompressible flow', 'simpleFoam', '{"mesh": {"default": "revised", "required": false, "supported": ["revised"]}, "span": {"unit": "m", "default": 1.0, "required": false, "supported": [1.0]}, "chord": {"unit": "m", "default": 1.0, "required": false, "supported": [1.0]}, "density": {"unit": "kg/m^3", "default": 1.225, "required": false, "supported": [1.225]}, "angle_of_attack": {"unit": "deg", "required": true, "supported": [0.0, 5.0]}, "freestream_velocity": {"unit": "m/s", "default": 30.0, "required": false, "supported": [30.0]}, "kinematic_viscosity": {"unit": "m^2/s", "default": 0.000015, "required": false, "supported": [0.000015]}}', '{"comparison": true, "archived_results": true, "configuration_review": true, "execution_through_api": false}', '0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef', '80f75a09-61e8-5d98-a372-dd7cba6155a9', '2026-12-25 19:29:23.755392+00');


--
-- Data for Name: idempotency_keys; Type: TABLE DATA; Schema: public; Owner: ec_owner
--



--
-- Data for Name: projects; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.projects VALUES
	('NACA 0012 archived baseline (v0.1.0)', 'Historical results published with the release. They were not run by this application.', 'archive', 'f97db5db-ff79-5f8e-b6a8-e9e5f4622dfd', '2026-12-25 19:29:33.522931+00'),
	('Walkthrough', NULL, 'user', '97833ac6-dea9-45cc-abc8-915d460ffe2a', '2026-12-25 19:29:35.391577+00');


--
-- Data for Name: proposals; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.proposals VALUES
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 'INVALID', NULL, '{"mesh": "revised", "angle_of_attack": {"unit": "deg", "value": 7.0}}', NULL, NULL, NULL, '{"valid": false, "issues": [{"code": "unsupported_value", "field": "angle_of_attack", "message": "Template naca0012 1.0.0 supports angle_of_attack of 0 or 5 deg only.", "category": "unsupported_configuration"}], "derived": {"reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "kinematic_dynamic_pressure": 450.0}, "warnings": [], "classification": "unsupported_configuration", "defaulted_parameters": ["freestream_velocity", "density", "kinematic_viscosity", "chord", "span"], "demonstrated_by_runs": []}', '2026-12-25 19:29:37.764188+00', 'de7244ff-b913-447b-a510-ab85ff69a56d', '2026-12-25 19:29:37.752063+00'),
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 'APPROVED', NULL, '{"mesh": "revised", "angle_of_attack": {"unit": "deg", "value": 0.0}}', NULL, '1b9f9153-2d4c-4abe-9589-e40d1f3fb1a8', '[{"field": "assumptions", "previous": null, "proposed": ["steady, incompressible, two-dimensional flow", "fully turbulent, transition is not modelled", "freestream turbulence of 0.1% intensity and 0.01 m length scale"]}, {"field": "boundary_conditions/airfoil", "previous": null, "proposed": "no slip, wall functions for k, omega and nut"}, {"field": "boundary_conditions/farfield", "previous": null, "proposed": "freestream velocity and turbulence, freestreamPressure of 0"}, {"field": "boundary_conditions/frontAndBack", "previous": null, "proposed": "empty, two-dimensional"}, {"field": "boundary_conditions/outlet", "previous": null, "proposed": "zero gradient, fixed pressure of 0"}, {"field": "conventions/aerofoil", "previous": null, "proposed": "fixed; the freestream, lift and drag axes rotate together"}, {"field": "conventions/pitching_moment", "previous": null, "proposed": "OpenFOAM v1912 CmPitch about -Z at the quarter chord, positive nose up"}, {"field": "derived/drag_direction", "previous": null, "proposed": [1.0, 0.0, 0.0]}, {"field": "derived/dynamic_pressure", "previous": null, "proposed": 551.25}, {"field": "derived/kinematic_dynamic_pressure", "previous": null, "proposed": 450.0}, {"field": "derived/lift_direction", "previous": null, "proposed": [0.0, 1.0, 0.0]}, {"field": "derived/reference_area", "previous": null, "proposed": 1.0}, {"field": "derived/reynolds_number", "previous": null, "proposed": 2000000.0}, {"field": "derived/velocity_components", "previous": null, "proposed": [30.0, 0.0, 0.0]}, {"field": "input_sha256/0/U", "previous": null, "proposed": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0"}, {"field": "input_sha256/0/k", "previous": null, "proposed": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e"}, {"field": "input_sha256/0/nut", "previous": null, "proposed": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65"}, {"field": "input_sha256/0/omega", "previous": null, "proposed": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00"}, {"field": "input_sha256/0/p", "previous": null, "proposed": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4"}, {"field": "input_sha256/constant/transportProperties", "previous": null, "proposed": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979"}, {"field": "input_sha256/constant/turbulenceProperties", "previous": null, "proposed": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05"}, {"field": "input_sha256/proposal.json", "previous": null, "proposed": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388"}, {"field": "input_sha256/system/blockMeshDict", "previous": null, "proposed": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2"}, {"field": "input_sha256/system/controlDict", "previous": null, "proposed": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683"}, {"field": "input_sha256/system/fvSchemes", "previous": null, "proposed": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62"}, {"field": "input_sha256/system/fvSolution", "previous": null, "proposed": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997"}, {"field": "mesh/cells", "previous": null, "proposed": 80640}, {"field": "mesh/radial_layers", "previous": null, "proposed": 112}, {"field": "mesh/surface_intervals_per_side", "previous": null, "proposed": 160}, {"field": "mesh/variant", "previous": null, "proposed": "revised"}, {"field": "mesh/wake_intervals_per_side", "previous": null, "proposed": 200}, {"field": "physical/angle_of_attack/unit", "previous": null, "proposed": "deg"}, {"field": "physical/angle_of_attack/value", "previous": null, "proposed": 0.0}, {"field": "physical/chord/unit", "previous": null, "proposed": "m"}, {"field": "physical/chord/value", "previous": null, "proposed": 1.0}, {"field": "physical/density/unit", "previous": null, "proposed": "kg/m^3"}, {"field": "physical/density/value", "previous": null, "proposed": 1.225}, {"field": "physical/freestream_velocity/unit", "previous": null, "proposed": "m/s"}, {"field": "physical/freestream_velocity/value", "previous": null, "proposed": 30.0}, {"field": "physical/kinematic_viscosity/unit", "previous": null, "proposed": "m^2/s"}, {"field": "physical/kinematic_viscosity/value", "previous": null, "proposed": 0.000015}, {"field": "physical/span/unit", "previous": null, "proposed": "m"}, {"field": "physical/span/value", "previous": null, "proposed": 1.0}, {"field": "schema", "previous": null, "proposed": 1}, {"field": "solver/algorithm", "previous": null, "proposed": "steady SIMPLE"}, {"field": "solver/application", "previous": null, "proposed": "simpleFoam"}, {"field": "solver/iterations", "previous": null, "proposed": 2000}, {"field": "solver/openfoam_version", "previous": null, "proposed": "v1912"}, {"field": "solver/turbulence_model", "previous": null, "proposed": "kOmegaSST"}, {"field": "template/definition_sha256", "previous": null, "proposed": "0781fcca9bdaa1f597032c82b2647b9551fb444ba88b5d0a724c1f54279d00ef"}, {"field": "template/key", "previous": null, "proposed": "naca0012"}, {"field": "template/version", "previous": null, "proposed": "1.0.0"}]', '{"valid": true, "issues": [], "derived": {"drag_direction": [1.0, 0.0, 0.0], "lift_direction": [0.0, 1.0, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [30.0, 0.0, 0.0], "kinematic_dynamic_pressure": 450.0}, "warnings": [{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}], "classification": "previously_demonstrated", "defaulted_parameters": ["freestream_velocity", "density", "kinematic_viscosity", "chord", "span"], "demonstrated_by_runs": ["35d712be-6eb8-5abb-ba9a-23f6bff55631"]}', '2026-12-25 19:29:37.646868+00', 'a332d5bd-eb45-4b8c-98a7-55363c545b82', '2026-12-25 19:29:35.449033+00'),
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 'REJECTED', NULL, '{"mesh": "revised", "angle_of_attack": {"unit": "deg", "value": 5.0}}', '1b9f9153-2d4c-4abe-9589-e40d1f3fb1a8', '0179828e-a7de-49b1-b727-690078911567', '[{"field": "derived/drag_direction", "previous": [1.0, 0.0, 0.0], "proposed": [0.9961946980917455, 0.08715574274765817, 0.0]}, {"field": "derived/lift_direction", "previous": [0.0, 1.0, 0.0], "proposed": [-0.08715574274765817, 0.9961946980917455, 0.0]}, {"field": "derived/velocity_components", "previous": [30.0, 0.0, 0.0], "proposed": [29.885840942752367, 2.614672282429745, 0.0]}, {"field": "input_sha256/0/U", "previous": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0", "proposed": "42642d520ad9792993063b6d744562480744461e04be75046115e0601b8fdda3"}, {"field": "input_sha256/proposal.json", "previous": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388", "proposed": "77935e70bac720bc7f7794a71684af4b795dabcb8623a2d8f11a905397b0ce9f"}, {"field": "input_sha256/system/controlDict", "previous": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683", "proposed": "cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157"}, {"field": "physical/angle_of_attack/value", "previous": 0.0, "proposed": 5.0}]', '{"valid": true, "issues": [], "derived": {"drag_direction": [0.9961946980917455, 0.08715574274765817, 0.0], "lift_direction": [-0.08715574274765817, 0.9961946980917455, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [29.885840942752367, 2.614672282429745, 0.0], "kinematic_dynamic_pressure": 450.0}, "warnings": [{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}, {"code": "suction_peak_low_yplus", "field": "mesh", "message": "Near-wall resolution at the suction peak is unsuitable for the intended wall-function treatment, which affects lift and pressure drag by an unknown amount.", "category": "engineering_warning"}], "classification": "previously_demonstrated", "defaulted_parameters": ["freestream_velocity", "density", "kinematic_viscosity", "chord", "span"], "demonstrated_by_runs": ["a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5"]}', '2026-12-25 19:29:37.732301+00', '28ab7a36-6a29-4ee8-a61d-08228cfe12c3', '2026-12-25 19:29:37.678153+00'),
	('75e036c2-2af1-4dd4-91fc-0c125b513427', 'AWAITING_APPROVAL', NULL, '{"mesh": "revised", "angle_of_attack": {"unit": "deg", "value": 5.0}}', '1b9f9153-2d4c-4abe-9589-e40d1f3fb1a8', '0179828e-a7de-49b1-b727-690078911567', '[{"field": "derived/drag_direction", "previous": [1.0, 0.0, 0.0], "proposed": [0.9961946980917455, 0.08715574274765817, 0.0]}, {"field": "derived/lift_direction", "previous": [0.0, 1.0, 0.0], "proposed": [-0.08715574274765817, 0.9961946980917455, 0.0]}, {"field": "derived/velocity_components", "previous": [30.0, 0.0, 0.0], "proposed": [29.885840942752367, 2.614672282429745, 0.0]}, {"field": "input_sha256/0/U", "previous": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0", "proposed": "42642d520ad9792993063b6d744562480744461e04be75046115e0601b8fdda3"}, {"field": "input_sha256/proposal.json", "previous": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388", "proposed": "77935e70bac720bc7f7794a71684af4b795dabcb8623a2d8f11a905397b0ce9f"}, {"field": "input_sha256/system/controlDict", "previous": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683", "proposed": "cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157"}, {"field": "physical/angle_of_attack/value", "previous": 0.0, "proposed": 5.0}]', '{"valid": true, "issues": [], "derived": {"drag_direction": [0.9961946980917455, 0.08715574274765817, 0.0], "lift_direction": [-0.08715574274765817, 0.9961946980917455, 0.0], "reference_area": 1.0, "reynolds_number": 2000000.0, "dynamic_pressure": 551.25, "velocity_components": [29.885840942752367, 2.614672282429745, 0.0], "kinematic_dynamic_pressure": 450.0}, "warnings": [{"code": "mesh_independence_unverified", "field": "mesh", "message": "Mesh independence is unverified. Sensitivity to resolution has not been measured.", "category": "engineering_warning"}, {"code": "experimental_validation_outstanding", "field": null, "message": "There is no comparison with experiment. Numerical convergence is not physical validation.", "category": "engineering_warning"}, {"code": "fully_turbulent_assumption", "field": null, "message": "The flow is assumed fully turbulent. Transition is not modelled.", "category": "engineering_warning"}, {"code": "suction_peak_low_yplus", "field": "mesh", "message": "Near-wall resolution at the suction peak is unsuitable for the intended wall-function treatment, which affects lift and pressure drag by an unknown amount.", "category": "engineering_warning"}], "classification": "previously_demonstrated", "defaulted_parameters": ["freestream_velocity", "density", "kinematic_viscosity", "chord", "span"], "demonstrated_by_runs": ["a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5"]}', '2026-12-25 19:29:38.737564+00', '57e9005a-9c1d-449c-96ed-7355234fecc3', '2026-12-25 19:29:38.719958+00');


--
-- Data for Name: run_events; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.run_events VALUES
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', 1, 'command_line_approval_recorded', '2026-12-23 07:09:20.531572+00', '{"note": "Typed at the command line when the run was made. It is not an approval recorded by this application."}', 'f1f74d0b-c95d-5d80-9baf-5f24c4667018', '2026-12-25 19:29:33.522931+00'),
	('bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', 2, 'solver_exited', '2026-12-23 07:09:21.613997+00', '{"failure": "FOAM FATAL IO ERROR: Entry ''freestreamValue'' not found", "exit_code": 1}', 'a92b9f59-73d4-55cc-85b6-9c9ae1af0a5c', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', 1, 'command_line_approval_recorded', '2026-12-23 07:18:57.276283+00', '{"note": "Typed at the command line when the run was made. It is not an approval recorded by this application."}', '333d73aa-de9b-5ee6-8345-187afebfb95b', '2026-12-25 19:29:33.522931+00'),
	('35d712be-6eb8-5abb-ba9a-23f6bff55631', 2, 'solver_exited', '2026-12-23 07:29:06.659659+00', '{"failure": null, "exit_code": 0}', '02dfdc44-3f22-563c-a5f2-3691a83676ac', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', 1, 'command_line_approval_recorded', '2026-12-23 11:47:07.484689+00', '{"note": "Typed at the command line when the run was made. It is not an approval recorded by this application."}', '2d6b5133-5335-5b32-b0f2-1a94d0329a03', '2026-12-25 19:29:33.522931+00'),
	('a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', 2, 'solver_exited', '2026-12-23 11:58:46.148845+00', '{"failure": null, "exit_code": 0}', 'b47619f4-90e1-5cdf-8258-267b6a0f061f', '2026-12-25 19:29:33.522931+00');


--
-- Data for Name: simulation_cases; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.simulation_cases VALUES
	('f97db5db-ff79-5f8e-b6a8-e9e5f4622dfd', '80f75a09-61e8-5d98-a372-dd7cba6155a9', 'NACA 0012 at 0 degrees', 'Archived case', '361c26f0-8bb6-5421-8e00-a3c32ab15c1e', '2026-12-25 19:29:33.522931+00'),
	('f97db5db-ff79-5f8e-b6a8-e9e5f4622dfd', '80f75a09-61e8-5d98-a372-dd7cba6155a9', 'NACA 0012 at 5 degrees', 'Archived case', '6796e4a1-655b-52ad-b775-e5c1a398b9d7', '2026-12-25 19:29:33.522931+00'),
	('97833ac6-dea9-45cc-abc8-915d460ffe2a', '80f75a09-61e8-5d98-a372-dd7cba6155a9', 'Section', NULL, '75e036c2-2af1-4dd4-91fc-0c125b513427', '2026-12-25 19:29:35.406132+00');


--
-- Data for Name: simulation_runs; Type: TABLE DATA; Schema: public; Owner: ec_owner
--

INSERT INTO public.simulation_runs VALUES
	('29b66e1f-ad4f-58de-8573-98e0b9693ee1', 'archived', 'v0.1.0/aoa0-failed', 'FAILED', 'simpleFoam', 'OpenFOAM v1912 patch 200626', NULL, 'ed45b3ae314dc0d9df5c5e7c3a4dbe8772d354f22ed9bf3c8eeaff5678b32261', NULL, NULL, '2026-12-23 07:09:21.613997+00', 1, 'FOAM FATAL IO ERROR: Entry ''freestreamValue'' not found', '{"source": "examples/failed-boundary-condition", "release": "v0.1.0", "not_recorded": ["solver start time", "environment image", "input manifest"], "command_line_approval": {"note": "Typed at the command line when the run was made. It is not an approval recorded by this application.", "approved_at": "2026-12-23T07:09:20.531572+00:00"}}', 'bcb6cf97-0c6f-56b9-acaf-7103c28dfadd', '2026-12-25 19:29:33.522931+00'),
	('b5b45bfa-1041-506e-aa60-5286de2bdb7b', 'archived', 'v0.1.0/aoa0', 'COMPLETED', 'simpleFoam', 'OpenFOAM v1912 patch 200626', 'sha256:90b5a4a8f0bc9b4878d3bf587e5ed9aa380a1a53a1f74cbe72536d659afffa52', '17d8254a0ddce258a997c72b7315497bf8fd21464814a3033aa8020d0f1c3e33', '{"0/U": "95033ee992c0c54c8d7fdeeca428466b08b80e944bd4eb68b1e4c9f3aed2d2b0", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "8275916763a66b428e8e6e1a58b5cabf574ae421e1c5d60a52722a495a635388", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "2ac1616f3b219718fbff6213abdca74c493b8ab5faf7b34ed5ca02722e594683", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/polyMesh/faces": "bb634a5f7dfebee24a7db0dad80834d5dafcc628b97443185dcacf536c710a06", "constant/polyMesh/owner": "8c459ea7ea9c5ae2a8e1d3e5a158f849240d37d0a49fa89b490736de764aad2e", "constant/polyMesh/points": "db4eac7688c50c594294ca6e8554d261c205238e018867d1e91c804c095c28d8", "constant/polyMesh/boundary": "d1da8ce4aa3123c156762f74cf82128579493364336e4d9412b7f8eae7030d62", "constant/polyMesh/neighbour": "26bf180ac95e6933b78cbd8f4863752783f245f9be6f19c72b1e58132ef0af4c", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05", "constant/polyMesh/sets/nearPoints": "fda7d9fa87ddf7543de9d7359b780fad8f184dd7b99b1f7bb55d8287b7e0b04d", "constant/polyMesh/sets/twoInternalFacesCells": "0fdfa45ddb5a03ed799e4c41b2966c76decc7c1ebabd36220e2b6d848559cb21"}', NULL, '2026-12-23 07:29:06.659659+00', 0, NULL, '{"source": "baseline/provenance/provenance.json", "release": "v0.1.0", "not_recorded": ["solver start time"], "original_run": "baseline-20261223T071848Z-24786", "original_mesh": "mesh-20261222T095053Z-9926", "solver_package": "1912.200626-1+b1", "original_assessment": "review-20261223T121335Z-43501", "command_line_approval": {"note": "Typed at the command line when the run was made. It is not an approval recorded by this application.", "approved_at": "2026-12-23T07:18:57.276283+00:00"}}', '35d712be-6eb8-5abb-ba9a-23f6bff55631', '2026-12-25 19:29:33.522931+00'),
	('32f94bba-0435-5afe-a03c-c86a1b401e5b', 'archived', 'v0.1.0/aoa5', 'COMPLETED', 'simpleFoam', 'OpenFOAM v1912 patch 200626', 'sha256:90b5a4a8f0bc9b4878d3bf587e5ed9aa380a1a53a1f74cbe72536d659afffa52', '35ad6ccdaaf427faf6f6b4b0963086bc85ba8e86226fb6af1916c13d9ad9b9ac', '{"0/U": "42642d520ad9792993063b6d744562480744461e04be75046115e0601b8fdda3", "0/k": "42ec254ce5532e1d51908ee83fd3af410c0da21fe1b1612ac67fb839b258a99e", "0/p": "ac7f23267b7d444d51a370f1b64679aac773b20b1f9fab7379d042a5a01441b4", "0/nut": "b8c51b95d6d274002ca731d64cd6ec0046b2053dfa830c3ad2f6f777b2adbd65", "0/omega": "07668a64dcb44fb59efd5abc8c38927c6443c02ba4b29ce9b38982a45b117a00", "proposal.json": "77935e70bac720bc7f7794a71684af4b795dabcb8623a2d8f11a905397b0ce9f", "system/fvSchemes": "57b720634aee014c79b95608b30a4945d2798123776f7d912399f0ed5ae86b62", "system/fvSolution": "18ad22360148fa335ac044d4ab3a1e625199e2d65ab67d004e7238375a955997", "system/controlDict": "cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157", "system/blockMeshDict": "1c8738a241b82772167626c3bd9f5691f1083f6de1fa56b6e0234f1016c33ed2", "constant/polyMesh/faces": "bb634a5f7dfebee24a7db0dad80834d5dafcc628b97443185dcacf536c710a06", "constant/polyMesh/owner": "8c459ea7ea9c5ae2a8e1d3e5a158f849240d37d0a49fa89b490736de764aad2e", "constant/polyMesh/points": "db4eac7688c50c594294ca6e8554d261c205238e018867d1e91c804c095c28d8", "constant/polyMesh/boundary": "d1da8ce4aa3123c156762f74cf82128579493364336e4d9412b7f8eae7030d62", "constant/polyMesh/neighbour": "26bf180ac95e6933b78cbd8f4863752783f245f9be6f19c72b1e58132ef0af4c", "constant/transportProperties": "412c7d1cd6e04ac8b1daead79c8937ef02bef6170c39a022e645c446d6010979", "constant/turbulenceProperties": "8bbb0e73b16a9fc1da42f5b9ea69ed0fd59a6777cdcea4b3332831ddaa470a05", "constant/polyMesh/sets/nearPoints": "fda7d9fa87ddf7543de9d7359b780fad8f184dd7b99b1f7bb55d8287b7e0b04d", "constant/polyMesh/sets/twoInternalFacesCells": "0fdfa45ddb5a03ed799e4c41b2966c76decc7c1ebabd36220e2b6d848559cb21"}', NULL, '2026-12-23 11:58:46.148845+00', 0, NULL, '{"source": "baseline/provenance/provenance.json", "release": "v0.1.0", "not_recorded": ["solver start time"], "original_run": "aoa5-20261223T114657Z-38230", "original_mesh": "mesh-20261222T095053Z-9926", "solver_package": "1912.200626-1+b1", "original_assessment": "review-20261223T121335Z-43501", "command_line_approval": {"note": "Typed at the command line when the run was made. It is not an approval recorded by this application.", "approved_at": "2026-12-23T11:47:07.484689+00:00"}}', 'a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5', '2026-12-25 19:29:33.522931+00');


--
-- Name: alembic_version alembic_version_pkc; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.alembic_version
    ADD CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num);


--
-- Name: approvals pk_approvals; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT pk_approvals PRIMARY KEY (id);


--
-- Name: artifacts pk_artifacts; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT pk_artifacts PRIMARY KEY (id);


--
-- Name: assessments pk_assessments; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT pk_assessments PRIMARY KEY (id);


--
-- Name: case_revisions pk_case_revisions; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT pk_case_revisions PRIMARY KEY (id);


--
-- Name: case_templates pk_case_templates; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_templates
    ADD CONSTRAINT pk_case_templates PRIMARY KEY (id);


--
-- Name: idempotency_keys pk_idempotency_keys; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT pk_idempotency_keys PRIMARY KEY (key);


--
-- Name: projects pk_projects; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT pk_projects PRIMARY KEY (id);


--
-- Name: proposals pk_proposals; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.proposals
    ADD CONSTRAINT pk_proposals PRIMARY KEY (id);


--
-- Name: run_events pk_run_events; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.run_events
    ADD CONSTRAINT pk_run_events PRIMARY KEY (id);


--
-- Name: simulation_cases pk_simulation_cases; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_cases
    ADD CONSTRAINT pk_simulation_cases PRIMARY KEY (id);


--
-- Name: simulation_runs pk_simulation_runs; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_runs
    ADD CONSTRAINT pk_simulation_runs PRIMARY KEY (id);


--
-- Name: approvals uq_approvals_proposal_id_scope; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT uq_approvals_proposal_id_scope UNIQUE (proposal_id, scope);


--
-- Name: artifacts uq_artifacts_run_id_name; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT uq_artifacts_run_id_name UNIQUE (run_id, name);


--
-- Name: artifacts uq_artifacts_run_id_storage_root_relative_path; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT uq_artifacts_run_id_storage_root_relative_path UNIQUE (run_id, storage_root, relative_path);


--
-- Name: assessments uq_assessments_id_run_id; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT uq_assessments_id_run_id UNIQUE (id, run_id);


--
-- Name: assessments uq_assessments_run_id_method_version; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT uq_assessments_run_id_method_version UNIQUE (run_id, method_version);


--
-- Name: case_revisions uq_case_revisions_case_id_configuration_sha256; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT uq_case_revisions_case_id_configuration_sha256 UNIQUE (case_id, configuration_sha256);


--
-- Name: case_revisions uq_case_revisions_case_id_revision_number; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT uq_case_revisions_case_id_revision_number UNIQUE (case_id, revision_number);


--
-- Name: case_revisions uq_case_revisions_id_case_id; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT uq_case_revisions_id_case_id UNIQUE (id, case_id);


--
-- Name: case_revisions uq_case_revisions_id_configuration_sha256; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT uq_case_revisions_id_configuration_sha256 UNIQUE (id, configuration_sha256);


--
-- Name: case_templates uq_case_templates_key_version; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_templates
    ADD CONSTRAINT uq_case_templates_key_version UNIQUE (key, version);


--
-- Name: projects uq_projects_name; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT uq_projects_name UNIQUE (name);


--
-- Name: proposals uq_proposals_id_proposed_revision_id; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.proposals
    ADD CONSTRAINT uq_proposals_id_proposed_revision_id UNIQUE (id, proposed_revision_id);


--
-- Name: run_events uq_run_events_run_id_sequence; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.run_events
    ADD CONSTRAINT uq_run_events_run_id_sequence UNIQUE (run_id, sequence);


--
-- Name: simulation_cases uq_simulation_cases_project_id_name; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_cases
    ADD CONSTRAINT uq_simulation_cases_project_id_name UNIQUE (project_id, name);


--
-- Name: simulation_runs uq_simulation_runs_archive_reference; Type: CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_runs
    ADD CONSTRAINT uq_simulation_runs_archive_reference UNIQUE (archive_reference);


--
-- Name: ix_approvals_revision_id; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_approvals_revision_id ON public.approvals USING btree (revision_id);


--
-- Name: ix_artifacts_assessment_id; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_artifacts_assessment_id ON public.artifacts USING btree (assessment_id);


--
-- Name: ix_case_revisions_configuration_sha256; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_case_revisions_configuration_sha256 ON public.case_revisions USING btree (configuration_sha256);


--
-- Name: ix_case_revisions_reynolds_number_angle_of_attack_deg; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_case_revisions_reynolds_number_angle_of_attack_deg ON public.case_revisions USING btree (reynolds_number, angle_of_attack_deg);


--
-- Name: ix_proposals_case_id_created_at; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_proposals_case_id_created_at ON public.proposals USING btree (case_id, created_at);


--
-- Name: ix_proposals_status; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_proposals_status ON public.proposals USING btree (status);


--
-- Name: ix_simulation_cases_template_id; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_simulation_cases_template_id ON public.simulation_cases USING btree (template_id);


--
-- Name: ix_simulation_runs_revision_id; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_simulation_runs_revision_id ON public.simulation_runs USING btree (revision_id);


--
-- Name: ix_simulation_runs_status; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE INDEX ix_simulation_runs_status ON public.simulation_runs USING btree (status);


--
-- Name: uq_proposals_one_approved; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE UNIQUE INDEX uq_proposals_one_approved ON public.proposals USING btree (case_id) WHERE ((status)::text = 'APPROVED'::text);


--
-- Name: uq_proposals_one_awaiting; Type: INDEX; Schema: public; Owner: ec_owner
--

CREATE UNIQUE INDEX uq_proposals_one_awaiting ON public.proposals USING btree (case_id) WHERE ((status)::text = 'AWAITING_APPROVAL'::text);


--
-- Name: approvals append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: artifacts append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.artifacts FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: assessments append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.assessments FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: case_revisions append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.case_revisions FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: case_templates append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.case_templates FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: run_events append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.run_events FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: simulation_runs append_only; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.simulation_runs FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: approvals decision_applied; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE CONSTRAINT TRIGGER decision_applied AFTER INSERT ON public.approvals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_decision_applied();


--
-- Name: approvals guard_new_approval; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER guard_new_approval BEFORE INSERT ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.guard_new_approval();


--
-- Name: proposals guard_new_proposal; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER guard_new_proposal BEFORE INSERT ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.guard_new_proposal();


--
-- Name: proposals guard_proposal; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER guard_proposal BEFORE UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.guard_proposal();


--
-- Name: proposals no_delete; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_delete BEFORE DELETE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: approvals no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.approvals FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: artifacts no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.artifacts FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: assessments no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.assessments FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: case_revisions no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.case_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: case_templates no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.case_templates FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: run_events no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.run_events FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: simulation_runs no_truncate; Type: TRIGGER; Schema: public; Owner: ec_owner
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.simulation_runs FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();


--
-- Name: approvals fk_approvals_proposal_id_revision_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT fk_approvals_proposal_id_revision_id FOREIGN KEY (proposal_id, revision_id) REFERENCES public.proposals(id, proposed_revision_id);


--
-- Name: approvals fk_approvals_revision_id_configuration_sha256; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT fk_approvals_revision_id_configuration_sha256 FOREIGN KEY (revision_id, configuration_sha256) REFERENCES public.case_revisions(id, configuration_sha256);


--
-- Name: artifacts fk_artifacts_assessment_id_run_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT fk_artifacts_assessment_id_run_id FOREIGN KEY (assessment_id, run_id) REFERENCES public.assessments(id, run_id);


--
-- Name: artifacts fk_artifacts_run_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT fk_artifacts_run_id FOREIGN KEY (run_id) REFERENCES public.simulation_runs(id);


--
-- Name: assessments fk_assessments_run_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT fk_assessments_run_id FOREIGN KEY (run_id) REFERENCES public.simulation_runs(id);


--
-- Name: case_revisions fk_case_revisions_case_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.case_revisions
    ADD CONSTRAINT fk_case_revisions_case_id FOREIGN KEY (case_id) REFERENCES public.simulation_cases(id);


--
-- Name: proposals fk_proposals_base_revision_id_case_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.proposals
    ADD CONSTRAINT fk_proposals_base_revision_id_case_id FOREIGN KEY (base_revision_id, case_id) REFERENCES public.case_revisions(id, case_id);


--
-- Name: proposals fk_proposals_case_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.proposals
    ADD CONSTRAINT fk_proposals_case_id FOREIGN KEY (case_id) REFERENCES public.simulation_cases(id);


--
-- Name: proposals fk_proposals_proposed_revision_id_case_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.proposals
    ADD CONSTRAINT fk_proposals_proposed_revision_id_case_id FOREIGN KEY (proposed_revision_id, case_id) REFERENCES public.case_revisions(id, case_id);


--
-- Name: run_events fk_run_events_run_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.run_events
    ADD CONSTRAINT fk_run_events_run_id FOREIGN KEY (run_id) REFERENCES public.simulation_runs(id);


--
-- Name: simulation_cases fk_simulation_cases_project_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_cases
    ADD CONSTRAINT fk_simulation_cases_project_id FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: simulation_cases fk_simulation_cases_template_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_cases
    ADD CONSTRAINT fk_simulation_cases_template_id FOREIGN KEY (template_id) REFERENCES public.case_templates(id);


--
-- Name: simulation_runs fk_simulation_runs_revision_id; Type: FK CONSTRAINT; Schema: public; Owner: ec_owner
--

ALTER TABLE ONLY public.simulation_runs
    ADD CONSTRAINT fk_simulation_runs_revision_id FOREIGN KEY (revision_id) REFERENCES public.case_revisions(id);


--
-- Name: TABLE alembic_version; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT ON TABLE public.alembic_version TO ec_app;


--
-- Name: TABLE approvals; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.approvals TO ec_app;


--
-- Name: TABLE artifacts; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.artifacts TO ec_app;


--
-- Name: TABLE assessments; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.assessments TO ec_app;


--
-- Name: TABLE case_revisions; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.case_revisions TO ec_app;


--
-- Name: TABLE case_templates; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT ON TABLE public.case_templates TO ec_app;


--
-- Name: TABLE idempotency_keys; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.idempotency_keys TO ec_app;


--
-- Name: COLUMN idempotency_keys.response; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(response) ON TABLE public.idempotency_keys TO ec_app;


--
-- Name: TABLE projects; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.projects TO ec_app;


--
-- Name: TABLE proposals; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.status; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(status) ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.base_revision_id; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(base_revision_id) ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.proposed_revision_id; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(proposed_revision_id) ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.differences; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(differences) ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.validation; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(validation) ON TABLE public.proposals TO ec_app;


--
-- Name: COLUMN proposals.updated_at; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(updated_at) ON TABLE public.proposals TO ec_app;


--
-- Name: TABLE run_events; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.run_events TO ec_app;


--
-- Name: TABLE simulation_cases; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.simulation_cases TO ec_app;


--
-- Name: COLUMN simulation_cases.description; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT UPDATE(description) ON TABLE public.simulation_cases TO ec_app;


--
-- Name: TABLE simulation_runs; Type: ACL; Schema: public; Owner: ec_owner
--

GRANT SELECT,INSERT ON TABLE public.simulation_runs TO ec_app;


--
-- PostgreSQL database dump complete
--


