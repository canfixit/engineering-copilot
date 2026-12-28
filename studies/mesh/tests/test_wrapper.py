# SPDX-License-Identifier: Apache-2.0
"""scripts/study-mesh.sh against a recorder instead of Docker: what it refuses and what it would start."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

STUDY = '00000000-0000-4000-8000-000000000000'
RECORDER = '''
docker() {
    echo "$*" >> "$RECORD"
    [[ "$1" != image ]] || echo sha256:0
}
'''


class WrapperTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)/'project'
        (self.root/'scripts').mkdir(parents=True)
        for name in ('common.sh', 'study-mesh.sh'):
            shutil.copyfile(Path('/app/scripts')/name, self.root/'scripts'/name)
        self.record = Path(folder.name)/'record'
        self.recorder = Path(folder.name)/'recorder'
        self.recorder.write_text(RECORDER)
        self.study = self.root/'local-archive/m12'/STUDY

    def call(self, *arguments):
        self.record.write_text('')
        env = os.environ | dict(BASH_ENV=str(self.recorder), RECORD=str(self.record))
        done = subprocess.run(['bash', str(self.root/'scripts/study-mesh.sh'), *arguments], env=env,
                              capture_output=True, text=True, timeout=30)
        return done.returncode, done.stderr, self.record.read_text().splitlines()

    def test_unknown_arguments_start_nothing(self):
        for arguments in ((), ('solve',), ('test', 'x'), ('test', '../x'), ('close',), ('close', STUDY),
                          ('close', STUDY, '0'), ('close', STUDY, '1', 'M'), ('audit',), ('audit', STUDY), ('audit', STUDY, '0'),
                          ('audit', STUDY, '01'), ('audit', '../../evidence', '1'),
                          ('audit', STUDY.replace('4', 'A'), '1'),
                          ('audit', STUDY, '1', 'X'), ('audit', STUDY, '1', 'M;ls'), ('audit', STUDY, '1', '--help')):
            with self.subTest(arguments=arguments):
                code, error, commands = self.call(*arguments)
                self.assertEqual((code, commands), (1, []))
                self.assertIn('Usage', error)
        self.assertFalse((self.root/'local-archive').exists())

    def test_container_is_isolated(self):
        code, _, commands = self.call('audit', STUDY, '1', 'C')
        self.assertEqual((code, len(commands)), (0, 2))
        command = commands[1].split()
        for option in ('--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges'):
            self.assertIn(option, command)
        writable = [m for m in command if m.startswith('type=bind') and not m.endswith(',readonly')]
        self.assertEqual(writable, [f'type=bind,src={self.study}/1,dst=/output'])
        self.assertNotIn('docker.sock', commands[1])
        self.assertEqual(command[command.index('python'):], [
            'python', '-m', 'studies.mesh.audit', '--study', STUDY, '--revision', '1', '--image', 'sha256:0', 'C'])

    def test_existing_revision_is_left_alone(self):
        (self.study/'1').mkdir(parents=True)
        (self.study/'1/note').write_text('kept')
        code, error, commands = self.call('audit', STUDY, '1')
        self.assertEqual((code, commands), (1, []))
        self.assertIn('Nothing was changed', error)
        self.assertEqual([p.name for p in (self.study/'1').iterdir()], ['note'])

    def test_later_revision_needs_the_one_before(self):
        self.assertEqual(self.call('audit', STUDY, '2')[0], 1)
        self.assertFalse(self.study.exists())
        (self.study/'1/meshes').mkdir(parents=True)
        parent = self.study/'1/meshes/provenance.json'
        parent.write_text('{}')
        code, _, commands = self.call('audit', STUDY, '2')
        self.assertEqual(code, 0)
        self.assertIn(f'type=bind,src={parent},dst=/parent.json,readonly', commands[1])

    def test_an_interrupted_revision_is_closed_before_the_next(self):
        self.assertEqual(self.call('close', STUDY, '1')[::2], (1, []))
        (self.study/'1/meshes').mkdir(parents=True)
        code, error, commands = self.call('audit', STUDY, '2')
        self.assertEqual((code, commands), (1, []))
        self.assertIn(f'scripts/study-mesh.sh close {STUDY} 1', error)
        code, _, commands = self.call('close', STUDY, '1')
        self.assertEqual((code, len(commands)), (0, 2))
        self.assertIn(f'type=bind,src={self.study}/1,dst=/output', commands[1].split())
        self.assertTrue(commands[1].endswith(f'--study {STUDY} --revision 1 --image sha256:0 --close'))
        (self.study/'1/meshes/provenance.json').write_text('{}')
        code, error, commands = self.call('close', STUDY, '1')
        self.assertEqual((code, commands), (1, []))
        self.assertIn('sealed', error)

    def test_links_are_refused(self):
        elsewhere = self.root.parent/'elsewhere'
        elsewhere.mkdir()
        (self.root/'local-archive').symlink_to(elsewhere)
        code, error, commands = self.call('audit', STUDY, '1')
        self.assertEqual((code, commands, list(elsewhere.iterdir())), (1, [], []))
        self.assertIn('link', error)


if __name__ == '__main__':
    unittest.main()
