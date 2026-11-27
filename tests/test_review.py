"""Exercise make review with a temporary index and an offline CLI stand-in."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class CheckoutTests(unittest.TestCase):
    def test_missing_local_reviewer(self):
        with tempfile.TemporaryDirectory() as directory:
            shutil.copy(ROOT / 'Makefile', directory)
            result = subprocess.run(['make', 'review'], cwd=directory, text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('缺少本机审核脚本 scripts/review.py', result.stderr)


@unittest.skipUnless((ROOT / 'scripts/review.py').is_file(), '本机审核脚本未配置')
class ReviewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        self.env.pop('DEEPSEEK_API_KEY', None)
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
        (self.repo / 'scripts').mkdir()
        shutil.copy(ROOT / 'scripts/review.py', self.repo / 'scripts')
        shutil.copy(ROOT / 'Makefile', self.repo)
        self.git('init', '-q')
        self.cli = self.repo / 'fake-dsh'
        self.cli.write_text('#!/bin/sh\nexit 97\n')
        self.cli.chmod(0o755)

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.repo, env=self.env)

    def stage(self, name, content):
        path = self.repo / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(content)
        self.git('add', '--', name)

    def review(self):
        return subprocess.run(['make', 'review'], cwd=self.repo, text=True, capture_output=True,
                              env={**self.env, 'DSH_BIN': str(self.cli), 'REVIEW_GOAL': 'round up'})

    def test_staged_only_and_permissions(self):
        self.stage('price.py', 'old = 10\n')
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
                 'commit', '-qm', 'initial')
        self.stage('price.py', 'staged = 13\n')
        (self.repo / 'price.py').write_text('unstaged = 21\n')
        self.cli.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\npwd\ncat\n')
        result = self.review()
        self.assertEqual(result.returncode, 0, result.stderr)
        for expected in ['-old = 10', '+staged = 13', 'round up',
                         '--permission-mode\nread-only\n--approval-policy\nnever']:
            self.assertIn(expected, result.stdout)
        self.assertNotIn('unstaged', result.stdout)
        self.assertNotIn(str(self.repo), result.stdout)

    def test_empty_index_skips_cli(self):
        result = self.review()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('跳过审核', result.stdout)

    def test_desktop_login_disables_extended_reasoning_for_review(self):
        self.stage('hello.py', 'print(1)\n')
        self.cli.write_text('#!/bin/sh\n'
                            'test "$1" = --profile && test "$2" = headless && '
                            'test "$3" = --patch && cat "$4"\n')
        result = self.review()
        self.assertEqual(result.returncode, 0, result.stderr)
        for setting in ('provider: deepseek-account', 'model: deepseek-flash',
                        'reasoningEffort: "off"'):
            self.assertIn(setting, result.stdout)

    def test_api_key_retains_profile_model_and_provider(self):
        self.env['DEEPSEEK_API_KEY'] = 'offline-sample'
        self.stage('hello.py', 'print(1)\n')
        self.cli.write_text("""#!/bin/sh
if [ "$3" = --dump-config ]; then
  cat <<'PROFILE'
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: custom-provider
    model: 'custom:model'
    reasoningEffort: high
- id: unrelated
  config:
    model: private-field
PROFILE
else
  cat "$4"
fi
""")
        result = self.review()
        self.assertEqual(result.returncode, 0, result.stderr)
        for field in ('provider: custom-provider', "model: 'custom:model'", 'reasoningEffort: "off"'):
            self.assertIn(field, result.stdout)
        for field in ('private-field', 'deepseek-account', 'offline-sample', 'reasoningEffort: high'):
            self.assertNotIn(field, result.stdout)

    def test_sensitive_staged_file_stops_before_cli(self):
        for path in ['Data/notes.txt', 'backup.sqlite-wal', 'db.sqlite.bak', '.envrc',
                     'config.env', '.netrc', '.git-credentials', 'service-account.json']:
            with self.subTest(path=path):
                self.stage(path, 'private')
                result = self.review()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('暂存范围', result.stderr)
                self.assertNotIn('private', result.stderr)
                self.git('update-index', '--force-remove', '--', path)

    def test_cli_failure_and_empty_report(self):
        self.stage('hello.py', 'print(1)\n')
        for script in ['exit 7', 'echo " "']:
            self.cli.write_text(f'#!/bin/sh\n{script}\n')
            result = self.review()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('审核未完成', result.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
