# SPDX-License-Identifier: Apache-2.0
"""The test scripts that make containers, volumes and images may remove only their own.

They run here against a recorder instead of Docker, so nothing real can be made or removed.
"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPTS = Path(__file__).parents[1]/'scripts'
# Every shell reads this first. docker writes down each command, with the names in force. TAKEN is a
# kind of thing that exists already, as THERE: its name and its Compose project, in which NAME is the
# name that the script chose. Nothing can be built or configured, so each script ends early.
RECORDER = r'''
docker() {
    echo "${COMPOSE_PROJECT_NAME-}|${API_IMAGE_TAG-}|${WEB_IMAGE_TAG-}|$*" >> "$RECORD"
    local name label line
    case " $* " in
        " image inspect "*) echo sha256:0;;
        *" build "*|*" config "*) return 1;;
        " $TAKEN ls "*)
            read -r name label <<< "${THERE//NAME/${COMPOSE_PROJECT_NAME-}}"
            while [[ $# -gt 1 && "$1" != --format ]]; do shift; done
            line=${2//'{{.Names}}'/$name}; line=${line//'{{.Name}}'/$name}; line=${line//'{{.Tag}}'/$name}
            line=${line//'{{.Repository}}'/engineering-copilot/api}
            echo "${line//'{{.Label "com.docker.compose.project"}}'/$label}";;
    esac
}
git() { :; }
script() { :; }
scripts/app.sh() { bash scripts/app.sh "$@"; }
scripts/web.sh() { bash scripts/web.sh "$@"; }
'''
CHANGES = {'build', 'create', 'down', 'kill', 'rm', 'run', 'start', 'stop', 'up'}
TESTED = 'test-workflow.sh', 'test-web.sh', 'test-app.sh'


class DisposableTests(unittest.TestCase):
    def run_script(self, name, taken='none', there=''):
        """The exit status, the errors, and what would have changed: (project, API tag, web tag, arguments)."""
        with tempfile.TemporaryDirectory() as folder:
            root, record = Path(folder), Path(folder)/'record'
            shutil.copytree(SCRIPTS, root/'scripts')
            (root/'.env.example').write_text('POSTGRES_PASSWORD=\n')
            (root/'recorder').write_text(RECORDER)
            env = {k: v for k, v in os.environ.items() if not k.endswith('_IMAGE_TAG')}
            env |= dict(BASH_ENV=str(root/'recorder'), RECORD=str(record), TAKEN=taken, THERE=there)
            done = subprocess.run(['bash', str(root/'scripts'/name)], env=env, capture_output=True, text=True, timeout=60)
            commands = [line.split('|') for line in record.read_text().splitlines()]
            return done.returncode, done.stderr, [(*names, args.split()) for *names, args in commands
                                                  if CHANGES & set(args.split())]

    def test_nothing_is_touched_if_a_name_is_taken(self):
        for script in TESTED:
            for taken, there in (('container', 'other NAME'), ('container', 'NAME-browser'), ('container', 'x NAME-web'),
                                 ('volume', 'NAME_db-data'), ('volume', 'other NAME-new'), ('network', 'NAME_localhost'),
                                 ('image', 'NAME')):
                with self.subTest(script=script, taken=taken, there=there):
                    status, errors, changes = self.run_script(script, taken, there)
                    self.assertNotEqual(status, 0)
                    self.assertEqual(changes, [])
                    self.assertIn('already exists', errors)

    def test_an_early_failure_removes_only_what_has_the_name_of_the_run(self):
        for script in TESTED:
            with self.subTest(script=script):
                status, _, changes = self.run_script(script)
                self.assertNotEqual(status, 0)
                mine = min((project for project, *_ in changes), key=len)
                self.assertRegex(mine, r'^ec-[a-z-]+-\d+-[0-9a-f]{8}$')
                self.assertTrue(any('down' in args and '--volumes' in args for *_, args in changes), changes)
                for project, api, web, args in changes:
                    self.assertTrue(project.startswith(mine), project)
                    # Never the tags that an installation or another checkout uses.
                    self.assertEqual((api, web), (mine, '' if script == 'test-app.sh' else mine))
                    if 'rm' in args:
                        self.assertEqual([a for a in args[args.index('rm')+1:] if a[0] != '-' and mine not in a], [])


if __name__ == '__main__':
    unittest.main()
