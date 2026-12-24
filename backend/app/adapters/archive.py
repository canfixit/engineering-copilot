# SPDX-License-Identifier: Apache-2.0
"""Read the published v0.1.0 evidence and check it before anything is imported.

Checks run in three layers: every file against a checksum, the published summaries
against values recalculated from the published CSV files, and the records against each
other. Anything that was never recorded is reported as unavailable, not filled in.
"""

import json
import math
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, NamedTuple

from postprocessing import plots
from simulation import parameters
from validation import convergence, moment, pressure
from validation.convergence import Withheld

from app.adapters.storage import EvidenceStore
from app.core.errors import EvidenceError
from app.domain import configuration
from app.domain.states import Availability, Convergence, PhysicalValidation, RunOrigin, RunStatus

PINS = json.loads(Path(__file__).with_name("archive_v0_1_0.json").read_text())
RELEASE = PINS["release"]
METHOD_VERSION = "1"
NAMESPACE = uuid.uuid5(
    uuid.NAMESPACE_URL, f"https://github.com/canfixit/engineering-copilot/archive/{RELEASE}"
)
CONTENT_TYPES = {
    ".csv": "text/csv",
    ".json": "application/json",
    ".log": "text/plain",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}
FAILED = "failed-boundary-condition"
EXAMPLE_5 = "successful-aoa5"
CLI_APPROVAL_NOTE = (
    "Typed at the command line when the run was made. It is not an approval recorded by this "
    "application."
)


class Record(NamedTuple):
    kind: str
    values: dict[str, Any]


def archive_id(kind: str, name: str) -> uuid.UUID:
    """The same record has the same ID in every database."""
    return uuid.uuid5(NAMESPACE, f"{kind}/{name}")


def solver_version(version: str, patch: str) -> str:
    return f"OpenFOAM v{version} patch {patch}"


def require(ok: bool, message: str) -> None:
    if not ok:
        raise EvidenceError(message)


class Archive:
    def __init__(self, store: EvidenceStore):
        self.store = store
        self.checksums: dict[tuple[str, str], str] = {}
        self._verify_files()
        self.provenance = self._json("baseline", "provenance/provenance.json")
        self.manifests = self._json("baseline", "provenance/input-manifest.json")
        self.assessments = self._by_angle("summaries/assessment.json")
        self.moments = self._by_angle("summaries/moment.json")

    # Layer 1: checksums

    def _verify_files(self) -> None:
        pinned = {(r, p): h for r in ("baseline", "examples") for p, h in PINS[r].items()}
        self._require_intact(pinned)
        listed = json.loads(self._read("baseline", "provenance/provenance.json"))["files"]
        files = {("baseline", name): record["sha256"] for name, record in listed.items()}
        self._require_intact(files)
        base = self.store.roots["baseline"]
        present = {p.relative_to(base).as_posix() for p in base.rglob("*") if p.is_file()}
        unexpected = present - {p for r, p in self.checksums if r == "baseline"}
        require(not unexpected, f"Unlisted files in the baseline: {', '.join(sorted(unexpected))}")

    def _require_intact(self, files: dict[tuple[str, str], str]) -> None:
        problems = self.store.problems(files)
        if problems:
            raise EvidenceError("The archived evidence failed verification.", details=problems)
        self.checksums |= files

    def _read(self, root: str, name: str) -> bytes:
        return self.store.read(root, name, self.checksums[root, name])

    def _json(self, root: str, name: str) -> Any:
        return json.loads(self._read(root, name))

    def _by_angle(self, name: str) -> dict[int, dict[str, Any]]:
        return {item["angle"]: item for item in self._json("baseline", name)}

    # Layer 2: published summaries follow from published data

    def _assessment(self, angle: int) -> dict[str, Any]:
        published, reported = self.assessments[angle], self.moments[angle]
        where = f"at {angle} degrees"
        rows = plots.read_csv(self.store.path("baseline", f"data/history-{angle}.csv"))
        wall = plots.read_csv(self.store.path("baseline", f"data/wall-{angle}.csv"))
        require(len(rows) == parameters.ITERATIONS, f"Incomplete history {where}")
        passed, metrics = convergence.window(rows)
        require(
            metrics == published["metrics"]
            and convergence.stable_from(rows) == published["stable_from"]
            and rows[-1] == published["final"],
            f"The published assessment does not follow from the history {where}",
        )
        final = published["final"]
        try:
            faces = pressure.with_face_vectors(wall)
            recalculated = pressure.assess(faces, angle, final)
        except Withheld as error:
            raise EvidenceError(str(error)) from None
        yplus = [r["yPlus"] for r in wall]
        cm_z = moment.moment_z(faces)
        close = [
            (min(yplus), published["wall_stats"][0], 1e-5),
            (max(yplus), published["wall_stats"][1], 1e-5),
            (sum(yplus) / len(yplus), published["wall_stats"][2], 1e-5),
            (cm_z, reported["independent"]["Cm_z_pressure"], pressure.TOLERANCE),
            *(
                (recalculated["pressure_integral"][k], v, pressure.TOLERANCE)
                for k, v in published["pressure_integral"].items()
            ),
        ]
        require(
            all(math.isclose(a, b, rel_tol=0, abs_tol=tol) for a, b, tol in close)
            and reported["agrees"],
            f"The published wall data and summaries disagree {where}",
        )
        integral = published["pressure_integral"]
        return {
            "method_version": METHOD_VERSION,
            "numerical_convergence": (
                Convergence.CONVERGED if passed else Convergence.NOT_CONVERGED
            ).value,
            "physical_validation_status": PhysicalValidation.NOT_VALIDATED.value,
            "reasons": [] if passed else ["The final window exceeds the acceptance limits"],
            "criteria": self._criteria(),
            "stable_from_iteration": published["stable_from"],
            "final_window": metrics,
            "cl": final["Cl"],
            "cd": final["Cd"],
            "cl_peak_to_peak": metrics["Cl"],
            "cd_peak_to_peak": metrics["Cd"],
            "yplus_min": published["wall_stats"][0],
            "yplus_max": published["wall_stats"][1],
            "yplus_mean": published["wall_stats"][2],
            "pressure_integration": {
                "independent": integral,
                "solver": {k: final[f"{k}_pressure"] for k in integral},
                "absolute_difference": {
                    k: abs(v - final[f"{k}_pressure"]) for k, v in integral.items()
                },
                "tolerance": pressure.TOLERANCE,
                "agrees": True,
            },
            "surface": published["sides"],
            "pitching_moment": reported
            | {
                "convention": "OpenFOAM v1912 reports CmPitch about -Z, positive nose up. "
                "Cm_z is about +Z, positive nose down. Both use the quarter chord."
            },
            "warnings": self._warnings(wall, published["sides"]),
        }

    @staticmethod
    def _criteria() -> dict[str, Any]:
        return {
            "window": convergence.WINDOW,
            "iterations": parameters.ITERATIONS,
            "limits": convergence.LIMITS,
            "coefficient_limits_are": "peak-to-peak over the window",
        }

    @staticmethod
    def _warnings(wall: list[dict], sides: dict[str, dict]) -> list[dict[str, Any]]:
        warnings = [w.as_dict() for w in configuration.TEMPLATE_WARNINGS]
        low = {side: values["faces_below_30"] for side, values in sides.items()}
        if any(low.values()):
            issue = configuration.Issue(
                configuration.Category.WARNING,
                "near_wall_low_yplus",
                "mesh",
                f"y+ is below {pressure.LOW_YPLUS} on {low['upper']} upper and {low['lower']} "
                f"lower wall faces, where the wall functions are unsuitable.",
            )
            warnings.append(issue.as_dict())
        peak = min(wall, key=lambda r: r["Cp"])
        if peak["yPlus"] < pressure.LOW_YPLUS:
            warnings.append(
                configuration.SUCTION_PEAK_WARNING.as_dict()
                | {
                    "values": {
                        "cp_min": peak["Cp"],
                        "x_over_c": peak["xc"],
                        "yplus": peak["yPlus"],
                    }
                }
            )
        return warnings

    # Layer 3: records agree with each other, then become database rows

    def records(self) -> list[Record]:
        project = archive_id("project", "baseline")
        result = [
            Record(
                "project",
                {
                    "id": project,
                    "name": f"NACA 0012 archived baseline ({RELEASE})",
                    "description": "Historical results published with the release. "
                    "They were not run by this application.",
                    "origin": "archive",
                },
            )
        ]
        for angle in parameters.ANGLES:
            result.append(
                Record(
                    "case",
                    {
                        "id": archive_id("case", f"aoa{angle}"),
                        "project_id": project,
                        "name": f"NACA 0012 at {angle} degrees",
                        "description": "Archived case",
                    },
                )
            )
        result += self._failed_run()
        for angle in parameters.ANGLES:
            result += self._baseline_run(angle)
        return result

    def _baseline_run(self, angle: int) -> list[Record]:
        key = f"aoa{angle}"
        record, manifest = self.provenance["runs"][key], self.manifests[key]
        valid = configuration.validate(configuration.Requested(angle_of_attack=float(angle)))
        require(valid.configuration is not None, f"{key} is not a supported configuration")
        rendered = configuration.rendered_input_hashes(angle)
        require(
            {k: v for k, v in manifest.items() if "polyMesh" not in k} == rendered,
            f"The {key} input manifest does not match the case template",
        )
        require(record["returncode"] == 0, f"{key} did not exit cleanly")
        artifacts = self._baseline_artifacts(angle, record)
        if angle == 5:
            approval = self._json("examples", f"{EXAMPLE_5}/approval.json")
            exit_record = self._json("examples", f"{EXAMPLE_5}/exit.json")
            require(
                approval["at"] == record["approved_at"]
                and approval["manifest_sha256"] == record["manifest_sha256"]
                and exit_record["finished"] == record["finished_at"]
                and exit_record["returncode"] == record["returncode"],
                "The 5 degree example records differ from the provenance file",
            )
        revision = archive_id("revision", key)
        packages = self.provenance["packages"]
        return self._run(
            name=key,
            revision=self._revision(key, angle, 2 if angle == 0 else 1, valid.configuration),
            run={
                "revision_id": revision,
                "status": RunStatus.COMPLETED.value,
                "solver_version": solver_version(*re.split(r"[.-]", packages["openfoam"])[:2]),
                "environment_image": record["openfoam_image"],
                "input_manifest_sha256": record["manifest_sha256"],
                "input_manifest": manifest,
                "completed_at": datetime.fromisoformat(record["finished_at"]),
                "exit_code": record["returncode"],
                "failure": None,
                "provenance": {
                    "release": RELEASE,
                    "source": "baseline/provenance/provenance.json",
                    "original_run": record["run"],
                    "original_mesh": record["mesh"],
                    "solver_package": packages["openfoam"],
                    "original_assessment": self.provenance["assessment"],
                    "command_line_approval": {
                        "approved_at": record["approved_at"],
                        "note": CLI_APPROVAL_NOTE,
                    },
                    "not_recorded": ["solver start time"],
                },
            },
            approved_at=record["approved_at"],
            assessment=self._assessment(angle),
            artifacts=artifacts,
        )

    def _failed_run(self) -> list[Record]:
        approval = self._json("examples", f"{FAILED}/approval.json")
        exit_record = self._json("examples", f"{FAILED}/exit.json")
        log = self._read("examples", f"{FAILED}/simpleFoam.log").decode()
        build = re.search(r"^Build\s*:\s*OPENFOAM=(\d+) patch=(\d+)", log, re.M)
        error = re.search(r"^--> (FOAM FATAL[^:\n]*):\s*\n(.+)$", log, re.M)
        require(
            approval["approved"] == "RUN 0" and exit_record["returncode"] == 1 and bool(build),
            "The failed run records are inconsistent",
        )
        require(error is not None and "freestreamValue" in error[2], "The failure is not logged")
        try:
            convergence.read_run(self.store.path("examples", FAILED))
        except Withheld as withheld:
            reason = str(withheld)
        else:
            raise EvidenceError("The failed run would be accepted")
        message = f"{error[1]}: {re.sub(r' in dictionary.*', '', error[2])}"
        name, files = "aoa0-failed", ("approval.json", "exit.json", "simpleFoam.log")
        types = ("approval_record", "exit_record", "solver_log")
        artifacts = [
            self._artifact("examples", f"{FAILED}/{file}", kind)
            for file, kind in zip(files, types, strict=True)
        ]
        artifacts.append(
            self._missing(
                "solver-inputs", "solver_input", "The input files of this run were not published."
            )
        )
        return self._run(
            name=name,
            revision=self._revision(name, 0, 1, configuration.archived_failed_configuration()),
            run={
                "revision_id": archive_id("revision", name),
                "status": RunStatus.FAILED.value,
                "solver_version": solver_version(build[1], build[2]),
                "environment_image": None,
                "input_manifest_sha256": approval["manifest_sha256"],
                "input_manifest": None,
                "completed_at": datetime.fromisoformat(exit_record["finished"]),
                "exit_code": exit_record["returncode"],
                "failure": message,
                "provenance": {
                    "release": RELEASE,
                    "source": f"examples/{FAILED}",
                    "command_line_approval": {
                        "approved_at": approval["at"],
                        "note": CLI_APPROVAL_NOTE,
                    },
                    "not_recorded": ["solver start time", "environment image", "input manifest"],
                },
            },
            approved_at=approval["at"],
            assessment={
                "method_version": METHOD_VERSION,
                "numerical_convergence": Convergence.NOT_ASSESSABLE.value,
                "physical_validation_status": PhysicalValidation.NOT_VALIDATED.value,
                "reasons": [reason, message],
                "criteria": self._criteria(),
                "warnings": [w.as_dict() for w in configuration.TEMPLATE_WARNINGS],
            },
            artifacts=artifacts,
        )

    def _revision(self, name: str, angle: int, number: int, document: dict) -> Record:
        return Record(
            "revision",
            {
                "id": archive_id("revision", name),
                "case_id": archive_id("case", f"aoa{angle}"),
                "revision_number": number,
                "origin": "archive",
                **configuration.revision_columns(document),
            },
        )

    def _run(
        self,
        *,
        name: str,
        revision: Record,
        run: dict[str, Any],
        approved_at: str,
        assessment: dict[str, Any],
        artifacts: list[dict[str, Any]],
    ) -> list[Record]:
        run_id, assessment_id = archive_id("run", name), archive_id("assessment", name)
        events = [
            ("command_line_approval_recorded", approved_at, {"note": CLI_APPROVAL_NOTE}),
            (
                "solver_exited",
                run["completed_at"].isoformat(),
                {"exit_code": run["exit_code"], "failure": run["failure"]},
            ),
        ]
        return [
            revision,
            Record(
                "run",
                {
                    "id": run_id,
                    "origin": RunOrigin.ARCHIVED.value,
                    "archive_reference": f"{RELEASE}/{name}",
                    "solver_name": configuration.SOLVER_NAME,
                    "started_at": None,
                    **run,
                },
            ),
            *(
                Record(
                    "event",
                    {
                        "id": archive_id("event", f"{name}/{i}"),
                        "run_id": run_id,
                        "sequence": i,
                        "event_type": kind,
                        "occurred_at": datetime.fromisoformat(at),
                        "detail": detail,
                    },
                )
                for i, (kind, at, detail) in enumerate(events, 1)
            ),
            Record("assessment", {"id": assessment_id, "run_id": run_id, **assessment}),
            *(
                Record(
                    "artifact",
                    {
                        "id": archive_id("artifact", f"{name}/{item['name']}"),
                        "run_id": run_id,
                        **item,
                        "assessment_id": assessment_id if item["assessment_id"] else None,
                    },
                )
                for item in artifacts
            ),
        ]

    def _baseline_artifacts(self, angle: int, record: dict[str, Any]) -> list[dict[str, Any]]:
        files = {
            f"data/history-{angle}.csv": ("residual_force_history", True),
            f"data/wall-{angle}.csv": ("wall_data", True),
            f"data/velocity-samples-{angle}.csv": ("velocity_samples", False),
            f"figures/pressure-aoa{angle}.png": ("figure", False),
            f"figures/speed-aoa{angle}.png": ("figure", False),
            f"figures/vectors-aoa{angle}.png": ("figure", False),
            "figures/convergence.svg": ("figure", True),
            "figures/surface.svg": ("figure", True),
            "figures/mesh-revised-leading-edge.png": ("figure", False),
            "figures/mesh-revised-trailing-edge.png": ("figure", False),
            "summaries/assessment.json": ("assessment_summary", True),
            "summaries/moment.json": ("moment_summary", True),
            "summaries/mesh-quality.json": ("mesh_quality", False),
            "provenance/provenance.json": ("provenance", False),
            "provenance/input-manifest.json": ("input_manifest", False),
        }
        items = [self._artifact("baseline", name, *kind) for name, kind in files.items()]
        reason = "Kept out of the repository because of its size."
        items += [
            self._missing("simpleFoam.log", "solver_log", reason, record["solver_log_sha256"]),
            self._missing("fields", "solver_fields", reason),
            self._missing(
                "polyMesh", "mesh", f"{reason} Its file hashes are in the run's input manifest."
            ),
            self._missing(
                "coefficient.dat", "force_coefficients", "The solver's file was not published."
            ),
        ]
        if angle == 5:
            items += [
                self._artifact("examples", f"{EXAMPLE_5}/approval.json", "approval_record"),
                self._artifact("examples", f"{EXAMPLE_5}/exit.json", "exit_record"),
                self._artifact(
                    "examples", f"{EXAMPLE_5}/simpleFoam-excerpt.log", "solver_log_excerpt"
                ),
            ]
        else:
            reason = "Not published. The provenance file records its time and result."
            items += [
                self._missing("approval.json", "approval_record", reason),
                self._missing("exit.json", "exit_record", reason),
            ]
        return items

    def _artifact(
        self, root: str, name: str, kind: str, for_assessment: bool = False
    ) -> dict[str, Any]:
        listed = self.provenance["files"].get(name) if root == "baseline" else None
        path = self.store.path(root, name)
        return {
            "assessment_id": for_assessment,
            "name": f"{root}/{name}",
            "artifact_type": kind,
            "availability": Availability.AVAILABLE.value,
            "unavailable_reason": None,
            "storage_root": root,
            "relative_path": name,
            "sha256": self.checksums[root, name],
            "content_type": CONTENT_TYPES[path.suffix],
            "size_bytes": path.stat().st_size,
            "provenance": {
                "release": RELEASE,
                "origin": listed["origin"] if listed else f"published in the {RELEASE} tag",
            },
        }

    @staticmethod
    def _missing(name: str, kind: str, reason: str, sha256: str | None = None) -> dict[str, Any]:
        return {
            "assessment_id": False,
            "name": f"unavailable/{name}",
            "artifact_type": kind,
            "availability": Availability.UNAVAILABLE.value,
            "unavailable_reason": reason,
            "storage_root": None,
            "relative_path": None,
            "sha256": sha256,
            "content_type": None,
            "size_bytes": None,
            "provenance": {"release": RELEASE},
        }
