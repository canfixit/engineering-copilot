# SPDX-License-Identifier: Apache-2.0
"""The repository checker must reject what it claims to reject."""
import importlib.util
from pathlib import Path
import re
import unittest

SCRIPTS = Path(__file__).parents[1]/'scripts'
SPEC = importlib.util.spec_from_file_location('check_repository', SCRIPTS/'check_repository.py')
checker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(checker)


class RepositoryCheckerTests(unittest.TestCase):
    def setUp(self):
        self.files = {path: b'# Title\n' for path in checker.REQUIRED}
        self.files['docker/openfoam/Dockerfile'] = self.files['docker/paraview/Dockerfile'] = \
            self.files['backend/Dockerfile'] = self.files['frontend/Dockerfile'] = b'# SPDX-License-Identifier: Apache-2.0\n'

    def found(self, **extra):
        return checker.problems(self.files | {k: v for k, v in extra.get('files', {}).items()})

    def test_clean_repository(self):
        self.assertEqual(self.found(files={'docs/a.md': b'[x](../README.md#title) [d](../docs)'}), [])

    def test_missing_required_file(self):
        del self.files['LICENSE']
        self.assertEqual(self.found(), ['Missing required file: LICENSE'])

    def test_excluded_files(self):
        for path in ('evidence/aoa0-1/exit.json', 'cases/x/constant/polyMesh/points', 'results/2000/U',
                     '.env', '.env.local', 'backend/.env', '.env.example.local', 'image.tar', 'local-archive/x', 'a/hosts.yml'):
            with self.subTest(path=path):
                self.assertEqual(self.found(files={path: b''}), [f'File must not be tracked: {path}'])
        self.assertEqual(self.found(files={'evidence/examples/a/exit.json': b'{}'}), [])

    def test_example_settings_have_no_secrets(self):
        self.assertEqual(self.found(files={'.env.example': b'DB_PASSWORD=\nPORT=8000\n'}), [])
        self.assertEqual(self.found(files={'.env.example': b'DB_PASSWORD=x\n'}),
                         ['Example settings contain a secret: .env.example'])

    def test_versions_agree(self):
        def files(app, project, changelog):
            return {'backend/app/core/config.py': b'# SPDX-License-Identifier: Apache-2.0\nVERSION = "%s"\n' % app,
                    'backend/pyproject.toml': b'[project]\nversion = "%s"\n' % project,
                    'CHANGELOG.md': b'# Changelog\n\n## %s, Name (date)\n\n## 0.0.1, Old\n' % changelog}
        self.assertEqual(self.found(files=files(b'1.2.0', b'1.2.0', b'1.2.0')), [])
        for wrong in ((b'1.2.0.dev0', b'1.2.0', b'1.2.0'), (b'1.2.0', b'1.1.0', b'1.2.0'), (b'1.2.0', b'1.2.0', b'1.3.0')):
            with self.subTest(wrong=wrong):
                self.assertEqual(len(self.found(files=files(*wrong))), 1)

    def test_private_content(self):
        # Assembled here so this file does not trip the checker itself.
        for text in ('-----BEGIN RSA '+'PRIVATE KEY-----', 'ghp_'+'a'*36, '/home/'+'someone/x', 'C:'+'\\Users\\me'):
            with self.subTest(text=text[:12]):
                self.assertEqual(len(self.found(files={'a.txt': text.encode()})), 1)

    def test_links_headers_and_size(self):
        self.assertEqual(self.found(files={'a.md': b'[x](gone.md)'}), ['Broken link in a.md: gone.md'])
        self.assertEqual(self.found(files={'a.md': b'[x](README.md#none)'}),
                         ['Broken anchor in a.md: README.md#none'])
        for path in ('src/a.py', 'gateway/src/a.js'):
            self.assertEqual(self.found(files={path: b''}), [f'Missing SPDX header: {path}'])
        self.assertEqual(len(self.found(files={'a.txt': b'x'*(checker.MAX_FILE+1)})), 1)

    def test_total_size(self):
        """20 MB together, and still 1 MB for each file."""
        base = sum(map(len, self.files.values()))
        full = {f'docs/{i}.txt': b'x'*1_000_000 for i in range(19)} | {'docs/last.txt': b'x'*(1_000_000-base)}
        self.assertEqual(self.found(files=full), [])
        self.assertEqual(self.found(files=full | {'docs/more.txt': b'x'}), ['Repository larger than 20000000 bytes'])
        self.assertEqual(self.found(files={'docs/a.txt': b'x'*1_000_001}), ['File larger than 1000000 bytes: docs/a.txt'])


class ContainerTests(unittest.TestCase):
    def test_every_container_is_isolated(self):
        """Each one that scripts/ starts directly, except those that download to write a lock file."""
        started = 0
        for path in sorted(SCRIPTS.glob('*.sh')):
            if path.name.startswith('lock-'):
                continue
            for command in re.findall(r'(?m)^[^#\n]*?\bdocker run (.*)$', path.read_text().replace('\\\n', ' ')):
                started += 1
                with self.subTest(script=path.name, command=command[:60]):
                    for option in ('--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges'):
                        self.assertIn(option, command.split())
        self.assertGreaterEqual(started, 6)


if __name__ == '__main__':
    unittest.main()
