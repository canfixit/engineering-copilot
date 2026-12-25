# SPDX-License-Identifier: Apache-2.0
"""Read-only access to evidence files inside named storage roots."""

import hashlib
from collections.abc import Mapping
from pathlib import Path, PurePosixPath

from app.core.errors import EvidenceError


class EvidenceStore:
    def __init__(self, roots: Mapping[str, Path]):
        self.roots = dict(roots)

    def path(self, root: str, relative: str) -> Path:
        """Locate a file, refusing anything that could leave its storage root."""
        parts = PurePosixPath(relative)
        if (
            root not in self.roots
            or parts.is_absolute()
            or not parts.parts
            or ".." in parts.parts
            or "\\" in relative
            or "\0" in relative
        ):
            raise EvidenceError(f"Evidence location is not allowed: {root}")
        try:
            base = self.roots[root].resolve()
            path = (base / parts).resolve()  # Follows links, so a link cannot escape either.
        except (OSError, RuntimeError):  # Such as links that form a loop.
            raise EvidenceError(f"Evidence location is not usable: {root}/{relative}") from None
        if not path.is_relative_to(base):
            raise EvidenceError(f"Evidence location is not allowed: {root}/{relative}")
        return path

    def read(self, root: str, relative: str, sha256: str) -> bytes:
        """File content, only if it still matches its recorded checksum."""
        try:
            data = self.path(root, relative).read_bytes()
        except OSError:
            raise EvidenceError(f"Evidence is missing: {root}/{relative}") from None
        if hashlib.sha256(data).hexdigest() != sha256:
            raise EvidenceError(f"Evidence was modified: {root}/{relative}")
        return data

    def problems(self, files: Mapping[tuple[str, str], str]) -> list[str]:
        found = []
        for (root, relative), sha256 in files.items():
            try:
                self.read(root, relative, sha256)
            except EvidenceError as error:
                found.append(error.message)
        return found

    def available(self) -> bool:
        return all(path.is_dir() for path in self.roots.values())
