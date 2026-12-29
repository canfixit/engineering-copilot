#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Check tracked files: required files, links, licences, size and exclusions.

Needs only Git and Python 3. Run from anywhere: scripts/check_repository.py
"""
from pathlib import Path
import re
import subprocess
import sys

REQUIRED = """README.md AGENTS.md CHANGELOG.md LICENSE NOTICE THIRD_PARTY_NOTICES.md
LICENSES/CC-BY-4.0.txt LICENSES/GPL-3.0-or-later.txt cases/naca0012/README.md
docker/openfoam/Dockerfile docker/paraview/Dockerfile docs/architecture.md
docs/engineering-methodology.md docs/known-limitations.md docs/reproducibility.md
.github/workflows/ci.yml docs/roadmap.md docs/database.md docs/api.md docs/workflow.md
docs/development.md docs/execution.md docs/execution-demo.md docs/solver-acceptance.md
docs/release-verification-v0.3.0.md docs/adr/0001-controlled-solver-execution.md
compose.yaml compose.web.yaml .env.example docs/workbench.md frontend/Dockerfile frontend/package-lock.json
backend/Dockerfile backend/requirements/runtime.txt docs/verification-and-validation.md
results/baseline/provenance/provenance.json results/baseline/provenance/input-manifest.json
results/baseline/summaries/assessment.json results/baseline/summaries/moment.json""".split()
MAX_FILE, MAX_TOTAL = 1_000_000, 10_000_000

EXCLUDED = re.compile(r'(^|/)(polyMesh|processor\d+|postProcessing|__pycache__|viewer-exports|local-archive)(/|$)'
                      r'|^evidence/(?!examples/)|^results/(.*/)?\d+/|\.(foam|vt[kpu]|pyc|pem|key|tar|t?gz|zip)$'
                      r'|(^|/)(\.env(?!\.example$)[^/]*|id_(rsa|ed25519)[^/]*|hosts\.yml|\.git-credentials)$')
PRIVATE = {
    'private key': re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY-----'),
    'access token': re.compile(r'\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[\w-]{10,}|sk-[A-Za-z0-9_-]{24,})'),
    'personal path': re.compile(r'(/home/(?!runner\b)[a-z][\w-]*/|/mnt/[a-z]/Users/|[A-Z]:\\Users\\)'),
}
LINK = re.compile(r'!?\[[^\]]*\]\(([^)\s]+)\)')
EMPTY_SECRETS = re.compile(r'(?mi)^\w*(PASSWORD|SECRET|TOKEN|KEY)\w*=[^\S\n]*\S')
VERSIONS = {'backend/app/core/config.py': re.compile(r'(?m)^VERSION = "([^"]+)"$'),
            'backend/pyproject.toml': re.compile(r'(?m)^version = "([^"]+)"$'),
            'CHANGELOG.md': re.compile(r'(?m)^## ([^\s,]+),')}
CODE = re.compile(r'^(src|tests|scripts|docker|backend|frontend|gateway)/.*(\.py|\.sh|\.tsx?|\.js|\.css|\.conf|Dockerfile)$')


def anchors(text):
    """GitHub heading anchors, ignoring headings inside code blocks."""
    text = re.sub(r'(?ms)^```.*?^```', '', text)
    return {re.sub(r'[^\w\- ]', '', h.strip().lower()).replace(' ', '-')
            for h in re.findall(r'(?m)^#+ (.+)$', text)}


def problems(files):
    """files maps a tracked path to its bytes. Returns a list of messages."""
    found = [f'Missing required file: {p}' for p in REQUIRED if p not in files]
    folders = {str(parent) for p in files for parent in Path(p).parents}
    texts = {}
    for path, data in files.items():
        if EXCLUDED.search(path):
            found.append(f'File must not be tracked: {path}')
        if len(data) > MAX_FILE:
            found.append(f'File larger than {MAX_FILE} bytes: {path}')
        if b'\0' in data:
            continue
        texts[path] = text = data.decode(errors='replace')
        found += [f'Possible {kind} in {path}' for kind, rule in PRIVATE.items() if rule.search(text)]
        if path.endswith('.env.example') and EMPTY_SECRETS.search(text):
            found.append(f'Example settings contain a secret: {path}')
        if CODE.match(path) and 'SPDX-License-Identifier: Apache-2.0' not in text[:300]:
            found.append(f'Missing SPDX header: {path}')
    if 'backend/pyproject.toml' in texts:
        stated = {p: m and m[1] for p, rule in VERSIONS.items() for m in [rule.search(texts.get(p, ''))]}
        if None in stated.values() or len(set(stated.values())) > 1:
            found.append('Versions disagree: '+', '.join(f'{p} {v}' for p, v in stated.items()))
    if sum(map(len, files.values())) > MAX_TOTAL:
        found.append(f'Repository larger than {MAX_TOTAL} bytes')
    for path in (p for p in texts if p.endswith('.md')):
        for link in LINK.findall(texts[path]):
            if re.match(r'[a-z]+:', link):
                continue
            target, _, anchor = link.partition('#')
            parts = []
            for part in ([] if not target else [*Path(path).parent.parts, *Path(target).parts]):
                parts = parts[:-1] if part == '..' else parts+[part]
            name = '/'.join(parts) if target else path
            if name not in files and name not in folders:
                found.append(f'Broken link in {path}: {link}')
            elif anchor and name in texts and anchor not in anchors(texts[name]):
                found.append(f'Broken anchor in {path}: {link}')
    return found


def main():
    root = Path(__file__).resolve().parents[1]
    names = subprocess.run(['git', 'ls-files', '-z'], cwd=root, check=True, capture_output=True,
                           text=True).stdout.split('\0')
    files = {n: (root/n).read_bytes() for n in names if n}
    found = problems(files)
    print('\n'.join(found) or f'PASS: {len(files)} tracked files, {sum(map(len, files.values()))/1e6:.2f} MB')
    sys.exit(bool(found))


if __name__ == '__main__':
    main()
