"""Documentation, source provenance, JSON, and C-format validation."""
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
C_FORMAT_CONFIG = 'config/clang-format.yaml'


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate JSON key: {key}')
        result[key] = value
    return result


class ValidationTests(unittest.TestCase):
    def test_interface_copy(self):
        sources = '\n'.join(p.read_text() for p in (ROOT / 'frontend/src').glob('*.tsx'))
        for copy in ['每一步行动，都有去处', '完成准备，是向前一步', '成绩与申请结果，留给事实确认',
                     '包含未来目标，准备与结果分别记录', '本月还没有安排行动', '给这一步一个清晰的名字']:
            self.assertNotIn(copy, sources)
        rules = ROOT / 'AGENTS.md'
        if rules.exists():
            self.assertIn('界面文案', rules.read_text())

    def test_language_catalog_and_readme(self):
        catalog = json.loads((ROOT / 'frontend/src/en.json').read_text(), object_pairs_hook=unique)
        for key, value in catalog.items():
            self.assertTrue(value.strip(), key)
            self.assertEqual(sorted(re.findall(r'\{\w+\}', key)), sorted(re.findall(r'\{\w+\}', value)), key)
        for path in ['src/planner.c', 'src/server.c']:
            # Startup diagnostics go to the terminal, outside the browser API.
            source = (ROOT / path).read_text().split('int main(', 1)[0]
            for message in re.findall(r'"([^"\n]*[\u4e00-\u9fff][^"\n]*)"', source):
                self.assertIn(message, catalog)
        chinese = (ROOT / 'README.zh-CN.md').read_text()
        english = (ROOT / 'README.md').read_text()
        self.assertIn('设置 → 语言', chinese)
        self.assertIn('Settings → Language', english)
        self.assertNotRegex(english, r'[\u4e00-\u9fff]')
        self.assertIn('](README.zh-CN.md)', english)
        self.assertIn('](README.md)', chinese)

    def test_canvas_controls_in_both_guides(self):
        catalog = json.loads((ROOT / 'frontend/src/en.json').read_text())
        chinese = (ROOT / 'README.zh-CN.md').read_text()
        english = (ROOT / 'README.md').read_text()
        for control in ('适合全图', '取消指向'):
            self.assertIn(control, chinese)
            self.assertIn(catalog[control], english)

    def test_json_and_lockfile(self):
        paths = list((ROOT / 'frontend').glob('*.json'))
        for path in paths:
            with self.subTest(path=path.name):
                json.loads(path.read_text(), object_pairs_hook=unique,
                           parse_constant=lambda x: self.fail(f'invalid constant {x}'))
        package = json.loads((ROOT / 'frontend/package.json').read_text())
        lock = json.loads((ROOT / 'frontend/package-lock.json').read_text())
        for kind in ['dependencies', 'devDependencies']:
            self.assertEqual(package[kind], lock['packages'][''][kind])
            for name, version in package[kind].items():
                self.assertRegex(version, r'^\d+\.\d+\.\d+$')

    def test_vendor_hashes_and_licenses(self):
        base = ROOT / 'vendor'
        for line in (base / 'SHA256SUMS').read_text().splitlines():
            expected, name = line.split('  ', 1)
            self.assertEqual(hashlib.sha256((base / name).read_bytes()).hexdigest(), expected, name)
        for license_path in ['civetweb/LICENSE.md', 'cjson/LICENSE']:
            text = (base / license_path).read_text()
            self.assertIn('Permission is hereby granted', text)
        manifest = {line.split('  ', 1)[1] for line in (base / 'SHA256SUMS').read_text().splitlines()}
        actual = {p.relative_to(base).as_posix() for folder in ['civetweb', 'cjson'] for p in (base / folder).iterdir() if p.is_file()}
        self.assertEqual(manifest, actual)
        attributes = subprocess.run(['git', 'check-attr', 'text', 'whitespace', '--',
                                     'vendor/civetweb/match.inl', 'vendor/cjson/cJSON.c'],
                                    cwd=ROOT, capture_output=True, text=True, check=True)
        self.assertEqual(len(attributes.stdout.splitlines()), 4)
        self.assertTrue(all(line.endswith(': unset') for line in attributes.stdout.splitlines()))

    def test_markdown_links_and_structure(self):
        readmes = [ROOT / 'README.md', ROOT / 'README.zh-CN.md']
        files = [*readmes, ROOT / 'CONTRIBUTING.md', ROOT / 'vendor/README.md']
        files += [p for p in (ROOT / 'docs').glob('*.md')
                  if p.name.startswith('MVP') or p.name == 'PRODUCT_PLAN.md']
        for path in files:
            text = path.read_text()
            self.assertTrue(text.startswith('# '), path.name)
            self.assertEqual(text.count('```') % 2, 0, path.name)
            for link in re.findall(r'\]\(([^)]+)\)', text):
                if '://' not in link and not link.startswith('#'):
                    target = (path.parent / link.split('#')[0]).resolve()
                    if path in readmes:
                        tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', '--',
                                                  target.relative_to(ROOT)], cwd=ROOT, capture_output=True)
                        self.assertEqual(tracked.returncode, 0, f'Untracked README link: {link}')
                    elif not target.exists() and 'docs' in target.parts:
                        continue  # Existing user policy intentionally excludes local docs from Git.
                    self.assertTrue(target.exists(), (path.name, link))

    def test_readmes_show_local_address_after_start(self):
        address = 'http://127.0.0.1:8765'
        for name in ('README.md', 'README.zh-CN.md'):
            with self.subTest(guide=name):
                text = (ROOT / name).read_text()
                _, launch, following = text.partition('\nmake run\n```\n')
                self.assertTrue(launch, 'Missing startup command')
                instructions = following.partition('\n## ')[0]
                self.assertTrue(f'<{address}>' in instructions or
                                f'[{address}]({address})' in instructions,
                                'Show the clickable local address after make run')

    def test_readmes_link_to_review_instructions(self):
        guide = (ROOT / 'CONTRIBUTING.md').read_text()
        english, heading, chinese = guide.partition('\n## 提交前审核\n')
        self.assertTrue(heading, 'Missing Chinese review section')
        for name, anchor, section in [('README.md', '', english),
                                      ('README.zh-CN.md', '#提交前审核', chinese)]:
            with self.subTest(guide=name):
                readme = (ROOT / name).read_text()
                self.assertIn(f'](CONTRIBUTING.md{anchor})', readme)
                for detail in ('scripts/review.py', 'REVIEW_GOAL', 'DSH_BIN', 'DEEPSEEK_API_KEY'):
                    self.assertIn(detail, section)
                    self.assertNotIn(detail, readme)

    def test_readme_cli_examples_use_example_database(self):
        for guide in ('README.md', 'README.zh-CN.md'):
            with self.subTest(guide=guide):
                text = (ROOT / guide).read_text()
                databases = re.findall(r'^\./build/planner (\S+) ', text, re.M)
                self.assertTrue(databases, 'Missing CLI example')
                self.assertEqual(set(databases), {'data/example.sqlite'})

    def test_readmes_document_database_folder_selection(self):
        for guide in ('README.md', 'README.zh-CN.md'):
            with self.subTest(guide=guide):
                text = (ROOT / guide).read_text()
                for token in ('scripts/choose-data-folder.command', 'make data-folder',
                              '~/Library/Application Support/My Path/planner.sqlite',
                              'data/planner.sqlite'):
                    self.assertIn(token, text)

    def test_object_management_guides(self):
        for filename, labels in [('README.md', ('Object Management', 'Goals', 'Members', 'Condition details')),
                                 ('README.zh-CN.md', ('对象管理', '目标', '组内成员', '条件详情'))]:
            guide = (ROOT / filename).read_text()
            for label in (*labels, '↙'):
                self.assertIn(label, guide, filename)
        handoff = ROOT / 'docs/FRONTEND_HANDOFF.md'
        if handoff.exists():
            guide = handoff.read_text()
            for term in ('对象管理', '↙', '/#groups/group', '/#groups/action',
                         '/#groups/condition', 'ObjectDetail.tsx'):
                self.assertIn(term, guide)
            for link in re.findall(r'\]\((\.\./[^)#]+)\)', guide):
                self.assertTrue((handoff.parent / link).is_file(), link)

    def test_teaching_plan(self):
        path = ROOT / 'docs/MVP_V1_C_TEACHING_PLAN.md'
        if not path.exists():
            self.skipTest('Local docs are intentionally ignored by project policy')
        text = path.read_text()
        for token in ['Ownership', 'Transaction', 'Prepared statement', 'Regression test',
                      'Resume prompt', 'src/cli.c', 'src/planner.c', 'src/server.c', '31',
                      'ASan', '正式规划', '本轮直接实现']:
            self.assertIn(token, text)
        self.assertEqual(len(re.findall(r'^### 第 \d+ 课', text, re.M)), 9)

    def test_format_configs_are_tracked(self):
        result = subprocess.run(['git', 'ls-files', '--error-unmatch', '--',
                                 C_FORMAT_CONFIG, 'frontend/.prettierrc.json'],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_c_format(self):
        tool = shutil.which('clang-format')
        fallback = pathlib.Path('/Library/Developer/CommandLineTools/usr/bin/clang-format')
        if not tool and fallback.is_file():
            tool = str(fallback)
        self.assertTrue(tool, 'clang-format required for complete validation')
        paths = sorted((ROOT / 'src').glob('*.c')) + sorted((ROOT / 'src').glob('*.h')) + [ROOT / 'tests/test_core.c']
        result = subprocess.run([tool, f'--style=file:{C_FORMAT_CONFIG}', '--dry-run', '--Werror']
                                + [str(p) for p in paths], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_pstack_marketplace(self):
        path = ROOT / '.agents/plugins/marketplace.json'
        try:
            content = path.read_text()
        except FileNotFoundError:
            self.skipTest('Local pstack marketplace is not configured')
        marketplace = json.loads(content, object_pairs_hook=unique)
        self.assertEqual(marketplace['name'], 'task-priority-plugins')
        self.assertEqual(len(marketplace['plugins']), 1)
        plugin = marketplace['plugins'][0]
        self.assertEqual(plugin['name'], 'pstack')
        self.assertEqual(plugin['source']['source'], 'git-subdir')
        self.assertEqual(plugin['source']['url'], 'https://github.com/cursor/plugins.git')
        self.assertEqual(plugin['source']['path'], './pstack')
        self.assertRegex(plugin['source']['sha'], r'^[0-9a-f]{40}$')
        self.assertEqual(plugin['policy']['installation'], 'AVAILABLE')
        self.assertEqual(plugin['policy']['authentication'], 'ON_INSTALL')

    def test_ui_builds_before_browser_tests(self):
        result = subprocess.run(['make', '-n', 'test-ui'], cwd=ROOT, capture_output=True,
                                text=True, check=True)
        commands = result.stdout.splitlines()
        build = 'cd frontend && npm run build'
        browser_tests = 'cd frontend && npm run test:e2e'
        self.assertIn(build, commands)
        self.assertIn(browser_tests, commands)
        self.assertLess(commands.index(build), commands.index(browser_tests))

    def test_launcher_scripts(self):
        for name in ('start.command', 'choose-data-folder.command'):
            with self.subTest(script=name):
                script = ROOT / 'scripts' / name
                self.assertTrue(script.stat().st_mode & 0o111, 'Launcher must be executable')
                result = subprocess.run(['zsh', '-n', str(script)], capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('make run', (ROOT / 'scripts/start.command').read_text().splitlines())
        launch = subprocess.run(['make', '-n', 'run'], cwd=ROOT, capture_output=True,
                                text=True, check=True)
        self.assertIn('python3 scripts/storage.py run', launch.stdout.splitlines())


if __name__ == '__main__':
    unittest.main(verbosity=2)
