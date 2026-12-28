# SPDX-License-Identifier: Apache-2.0
"""The test scripts that make containers, volumes and images may remove only their own.

They run here against a recorder instead of Docker, so nothing real can be made or removed.
"""
import os
from pathlib import Path
import re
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


# A computer on which scripts/test-browser.sh gets as far as its browser. The browser leaves a note to
# prepare $ID, waits for the answer and fails, so that the cleanup follows. The database knows the
# executions in $PLANS, as lines of ID|SHA-256 of the plan. Like PostgreSQL, it gets its name from the
# first start on a new volume, and any other name does not exist.
BROWSER = r'''
docker() {
    echo "$*" >> "$RECORD"
    local word out
    case " $* " in
        *stub-solver*) echo true;;
        " image inspect "*stub-worker*) echo sha256:1;;
        " image inspect "*) echo sha256:0;;
        *" psql "*) [[ -z "${NO_DATABASE-}" && "$*" == *" -d $(cat "$PLANS.$COMPOSE_PROJECT_NAME") "* ]] || return 1; cat "$PLANS";;
        *" down --volumes "*) : > "$PLANS"; rm -f "$PLANS.$COMPOSE_PROJECT_NAME";;
        *" ps --quiet "*) echo container;;
        */browser/decisions.ts*|*/browser/demo.ts*)
            for word in "$@"; do [[ "$word" != *,dst=/out ]] || { out=${word#*src=}; out=${out%,dst=/out}; }; done
            echo "$ID" > "$out/1.prepare"
            for _ in {1..100}; do [[ ! -e "$out/1.exit" ]] || break; sleep .1; done
            return 1;;
    esac
}
git() { :; }
scripts/app.sh() { [[ $1 != up ]] || echo "${POSTGRES_DB:-engineering_copilot}" > "$PLANS.$COMPOSE_PROJECT_NAME"; }
scripts/db.sh() { echo same; }
scripts/worker.sh() { bash "$WORKER" "$@"; }
'''
ID = '11111111-1111-4111-8111-111111111111'
PLAN = '1b4025dc7b8d27cf38df85e77b20ed44a00851a2c28b338560560d85deded8e3'  # printf 'plan\n' | sha256sum


class EvidenceTests(unittest.TestCase):
    """A directory in evidence/executions is removed only if this run's database has its plan."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        shutil.copytree(SCRIPTS, self.root/'scripts')
        (self.root/'recorder').write_text(BROWSER)
        (self.root/'plans').write_text('')
        self.directory = self.root/'evidence/executions'/ID
        self.directory.parent.mkdir(parents=True)

    def isolated(self, worker, mode=('isolated',), **env):
        (self.root/'worker').write_text(worker)
        env = os.environ | dict(BASH_ENV=str(self.root/'recorder'), RECORD=str(self.root/'record'), ID=ID,
                                PLANS=str(self.root/'plans'), WORKER=str(self.root/'worker')) | env
        done = subprocess.run(['bash', str(self.root/'scripts/test-browser.sh'), *mode], env=env,
                              capture_output=True, text=True, timeout=60)
        self.assertNotEqual(done.returncode, 0)
        self.assertTrue(list(self.root.glob('evidence/browser-*/web/1.exit')), done.stderr)
        return done.stdout + done.stderr

    def test_a_directory_that_was_there_before_a_failed_preparation_is_kept(self):
        self.directory.mkdir()
        (self.directory/'preexisting').write_text('evidence')
        self.isolated('exit 1')
        self.assertEqual((self.directory/'preexisting').read_text(), 'evidence')

    def test_a_directory_without_a_plan_of_this_run_is_kept_and_named(self):
        self.directory.mkdir()
        (self.directory/'plan.json').write_text('plan\n')
        # The worker finds nothing to prepare for an ID that its database does not have, and exits 0.
        for plans, env, says in (('', {}, ''),
                                 (f'{ID}|{"0"*64}\n', {}, f'Left alone, because it does not hold a plan of this run: evidence/executions/{ID}'),
                                 (f'{ID}|\n', {}, f'evidence/executions/{ID}'),
                                 (f'{ID}|{PLAN}\n', dict(NO_DATABASE='yes'), 'None was removed')):
            with self.subTest(plans=plans, env=env):
                (self.root/'plans').write_text(plans)
                self.assertIn(says, self.isolated('exit 0', **env))
                self.assertEqual((self.directory/'plan.json').read_text(), 'plan\n')

    def test_what_this_run_prepared_is_removed_before_its_database(self):
        plan = 'mkdir "evidence/executions/$2" && echo plan > "evidence/executions/$2/plan.json"'
        for mode, env in ((('isolated',), {}), (('demo', tempfile.gettempdir()), {}),
                          (('isolated',), dict(POSTGRES_DB='restore_check'))):  # Exported in the terminal.
            with self.subTest(mode=mode, env=env):
                (self.root/'plans').write_text(f'{ID}|{PLAN}\n')
                self.isolated(plan, mode, **env)
                self.assertFalse(self.directory.exists())
                self.assertEqual(sorted(p.name for p in self.directory.parent.iterdir()), [])


# The commands of docs/execution-demo.md. The database knows the executions in $PLANS, but only while
# $COMPOSE_PROJECT_NAME is $OWNER.
DEMO = BROWSER.replace('cat "$PLANS"', '[[ $COMPOSE_PROJECT_NAME != "${OWNER-}" ]] || cat "$PLANS"').replace(
    'scripts/worker.sh()', 'scripts/demo.sh() { bash scripts/demo.sh "$@"; }\nscripts/worker.sh()').replace(
    'scripts/app.sh() {', 'scripts/app.sh() { [[ $1 != init ]] || echo secret > "$COMPOSE_ENV_FILES"; [[ -z "${FAIL_BUILD-}" || $1 != build ]] || return 1;').replace(
    'echo "$*" >>', 'echo "${COMPOSE_PROJECT_NAME-} $*" >>')


class DemonstrationTests(unittest.TestCase):
    """The demonstration that a person follows, pasted from its page."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        shutil.copytree(SCRIPTS, self.root/'scripts')
        (self.root/'tmp').mkdir()
        (self.root/'recorder').write_text(DEMO)
        (self.root/'plans').write_text('')
        self.executions = self.root/'evidence/executions'
        self.executions.mkdir(parents=True)

    def block(self, heading):
        """The first block of commands under a heading."""
        page = (SCRIPTS.parent/'docs/execution-demo.md').read_text()
        return re.search(r'^```bash\n(.*?)^```', page.split(f'## {heading}\n')[1], re.M | re.S)[1]

    def paste(self, *commands, **env):
        """What a terminal prints, and what Docker was asked to change."""
        record = self.root/'record'
        record.write_text('')
        env = {k: v for k, v in os.environ.items() if k in ('PATH', 'HOME')} | dict(
            BASH_ENV=str(self.root/'recorder'), RECORD=str(record), PLANS=str(self.root/'plans'),
            TMPDIR=str(self.root/'tmp')) | env
        done = subprocess.run(['bash'], input='\n'.join(commands), env=env, cwd=self.root,
                              capture_output=True, text=True, timeout=60)
        return done.stdout + done.stderr, [line for line in record.read_text().splitlines() if CHANGES & set(line.split())]

    def settings(self):
        return {path.name: (path/'env').read_text() for path in (self.root/'tmp').iterdir()}

    def test_a_second_start_shares_nothing_with_the_first(self):
        self.paste(self.block('Start'))
        (first,) = self.settings()
        (self.root/'tmp'/first/'env').write_text('settings of the first')
        shown, changes = self.paste(self.block('Start'), self.block('Clean up'))
        self.assertEqual(self.settings(), {first: 'settings of the first'}, shown)
        self.assertRegex(first, r'^ec-demo-\d+-[0-9a-f]{8}$')
        self.assertTrue(any('down --volumes' in change for change in changes), changes)
        self.assertEqual([change for change in changes if first in change or 'ec-demo-' not in change], [])

    def test_a_terminal_that_belongs_to_a_demonstration_cannot_start_another(self):
        shown, changes = self.paste(self.block('Start'), COMPOSE_PROJECT_NAME='ec-demo-1', COMPOSE_ENV_FILES='/tmp/ec-demo-1/env')
        self.assertIn('Nothing was made', shown)
        # The refused command has emptied $demo.
        self.assertIn('scripts/demo.sh clean /tmp/ec-demo-1\n', shown)
        self.assertEqual((changes, self.settings()), ([], {}))

    def test_only_the_attempts_of_the_demonstration_are_removed(self):
        older = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
        for name in older:
            (self.executions/name).mkdir()
            (self.executions/name/'plan.json').write_text('plan\n')
        fresh, stale = {}, dict(execution=older[0], second=older[1], demo=str(self.executions/older[0]))
        for variables in fresh, stale:
            for attempts in [], [ID], [ID, ID[:-1]+'2']:
                with self.subTest(variables=variables, attempts=attempts):
                    for name in attempts:  # Prepared with the commands of the page, which set no variable.
                        (self.executions/name).mkdir()
                        (self.executions/name/'plan.json').write_text('plan\n')
                    (self.root/'plans').write_text(''.join(f'{name}|{PLAN}\n' for name in attempts))
                    shown, _ = self.paste(self.block('Start'), 'export OWNER=$COMPOSE_PROJECT_NAME',
                                          self.block('Clean up'), 'echo "left: ${COMPOSE_PROJECT_NAME-}${demo-}"', **variables)
                    self.assertEqual(sorted(path.name for path in self.executions.iterdir()), older, shown)
                    self.assertEqual(self.settings(), {})
                    self.assertIn('left: \n', shown)

    def test_a_database_name_of_the_terminal_is_not_used(self):
        """An exported setting has priority over the file with the settings of the demonstration."""
        for elsewhere in False, True:
            with self.subTest(elsewhere=elsewhere):
                (self.executions/ID).mkdir(exist_ok=True)
                (self.executions/ID/'plan.json').write_text('plan\n')
                (self.root/'plans').write_text(f'{ID}|{PLAN}\n')
                if elsewhere:  # A terminal that has only the directory, and another name.
                    self.paste(self.block('Start'), POSTGRES_DB='restore_check')
                    (name,) = self.settings()
                    shown, changes = self.paste(f'scripts/demo.sh clean {self.root}/tmp/{name}', OWNER=name, POSTGRES_DB='other')
                else:
                    shown, changes = self.paste(self.block('Start'), 'export OWNER=$COMPOSE_PROJECT_NAME',
                                                self.block('Clean up'), POSTGRES_DB='restore_check')
                self.assertIn('Removed ec-demo-', shown)
                self.assertTrue(any('down --volumes' in change for change in changes), changes)
                self.assertEqual((list(self.executions.iterdir()), self.settings()), ([], {}), shown)

    def test_the_terminal_gets_its_own_settings_back(self):
        show = 'echo "now: ${POSTGRES_DB-unset} ${API_PORT-unset} ${WEB_PORT-unset} ${demo-unset}"'
        shown, _ = self.paste(self.block('Start'), 'echo "demo: $POSTGRES_DB $API_PORT"', self.block('Clean up'), show,
                              'env | grep "^POSTGRES_DB="', POSTGRES_DB='restore_check', API_PORT='8 $(echo 0)')
        self.assertIn('demo: engineering_copilot 0\n', shown)
        self.assertIn('now: restore_check 8 $(echo 0) unset unset\nPOSTGRES_DB=restore_check\n', shown)

    def test_nothing_is_removed_without_the_settings_and_database_of_a_demonstration(self):
        self.paste(self.block('Start'))
        (name,) = self.settings()
        directory = self.root/'tmp'/name
        other = self.root/'tmp/ec-demo'
        other.mkdir()
        (other/'env').write_text('')
        clean = 'scripts/demo.sh clean '
        for command, env in ((self.block('Clean up'), {}), (clean+str(other), {}), (clean+str(self.root), {}),
                             (clean+str(directory), dict(NO_DATABASE='yes')),
                             (f'echo /elsewhere > {directory}/root; {clean}{directory}', {})):
            with self.subTest(command=command):
                _, changes = self.paste(command, **env)
                self.assertEqual([change for change in changes if ' up ' not in change], [])
                self.assertEqual(set(self.settings()), {name, 'ec-demo'})

    def test_a_failed_start_removes_what_it_made(self):
        shown, changes = self.paste(self.block('Start'), 'echo "demo: $demo"', FAIL_BUILD='yes')
        self.assertIn('demo: \n', shown)
        self.assertEqual(self.settings(), {})
        self.assertTrue(any('down --volumes' in change for change in changes), changes)


if __name__ == '__main__':
    unittest.main()
