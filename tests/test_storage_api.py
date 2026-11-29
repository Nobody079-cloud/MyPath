"""Exercise settings-driven database changes against an isolated server."""
from contextlib import closing
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


class StorageApiTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='planner-storage-api-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.database = self.root / 'current.sqlite'
        self.settings = self.folder('Settings')
        self.selection = self.settings / 'database-folder'
        self.picker = self.root / 'picker.json'
        helper = self.root / 'picker.py'
        helper.write_text(
            'from pathlib import Path\n'
            'import subprocess, sys\n'
            'if sys.argv[1] == "pick":\n'
            '    print(Path(__file__).with_name("picker.json").read_text(encoding="utf-8"))\n'
            'else:\n'
            f'    raise SystemExit(subprocess.call([sys.executable, {str(ROOT / "scripts/storage.py")!r}, '
            '*sys.argv[1:]]))\n',
            encoding='utf-8',
        )
        self.pick(None)
        self.seed(self.database, '原有规划')
        with socket.socket() as endpoint:
            endpoint.bind(('127.0.0.1', 0))
            port = endpoint.getsockname()[1]
        self.origin = f'http://127.0.0.1:{port}'
        process = subprocess.Popen(
            [str(ROOT / 'build/server'), str(self.database), str(port), str(ROOT / 'frontend'),
             sys.executable, str(helper), str(self.settings)],
            stdout=subprocess.DEVNULL,
        )

        def stop():
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=10)

        self.addCleanup(stop)
        for _ in range(100):
            try:
                code, body = self.request('GET', '/api/state')
            except urllib.error.URLError:
                if process.poll() is not None:
                    raise RuntimeError('server exited during startup')
                time.sleep(0.05)
            else:
                self.assertEqual(code, 200, body)
                return
        raise RuntimeError('server startup timed out')

    def folder(self, name):
        folder = self.root / name
        folder.mkdir()
        return folder

    def pick(self, folder):
        self.picker.write_text(json.dumps({'path': str(folder) if folder is not None else None}),
                               encoding='utf-8')

    def request(self, method, path, data=None, origin=None, revision=None):
        headers = {'Origin': self.origin if origin is None else origin}
        if revision is not None:
            headers['X-Planner-Storage-Revision'] = revision
        payload = None
        if data is not None:
            headers['Content-Type'] = 'application/json'
            payload = json.dumps(data, ensure_ascii=False).encode()
        request = urllib.request.Request(self.origin + path, data=payload, method=method,
                                         headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=8) as reply:
                return reply.status, json.load(reply)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def command(self, op, data, **options):
        return self.request('POST', '/api/command', {'op': op, 'data': data}, **options)

    def choose(self, folder, **options):
        self.pick(folder)
        return self.command('storage.choose', {}, **options)

    def state(self):
        code, body = self.request('GET', '/api/state')
        self.assertEqual(code, 200, body)
        self.assertIsInstance(body['storageRevision'], str)
        self.assertTrue(body['storageRevision'])
        return body

    def storage_path(self):
        code, body = self.request('GET', '/api/storage')
        self.assertEqual(code, 200, body)
        self.assertIs(body['configurable'], True)
        return Path(body['path'])

    def seed(self, path, title):
        operation = json.dumps({'title': title, 'month': '2026-11'}, ensure_ascii=False)
        subprocess.run([ROOT / 'build/planner', path, 'goal.save', operation],
                       check=True, stdout=subprocess.DEVNULL)

    def titles(self, path):
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as database:
            return [title for title, in database.execute('SELECT title FROM goals ORDER BY id')]

    def test_cancel_keeps_database_and_revision(self):
        before = self.state()
        self.assertEqual(self.storage_path(), self.database)
        code, body = self.choose(None)
        self.assertEqual(code, 200, body)
        self.assertIsNone(body['path'])
        self.assertEqual(self.state(), before)
        self.assertEqual(self.storage_path(), self.database)
        self.assertFalse(self.selection.exists())

    def test_empty_folder_receives_a_copy_and_new_writes(self):
        folder = self.folder('我的 规划')
        target = folder / 'planner.sqlite'
        code, body = self.choose(folder)
        self.assertEqual(code, 200, body)
        self.assertEqual(body['path'], str(target))
        self.assertEqual(self.selection.read_bytes(), os.fsencode(folder))
        self.assertEqual(self.storage_path(), target)
        self.assertEqual(self.titles(target), ['原有规划'])
        current = self.state()
        code, body = self.command('goal.save', {'title': '之后的记录', 'month': '2026-11'},
                                  revision=current['storageRevision'])
        self.assertEqual(code, 200, body)
        self.assertEqual(self.titles(target), ['原有规划', '之后的记录'])
        self.assertEqual(self.titles(self.database), ['原有规划'])

    def test_opening_another_plan_rejects_an_edit_from_the_old_plan(self):
        stale = self.state()
        folder = self.folder('另一个计划')
        target = folder / 'planner.sqlite'
        self.seed(target, '另一个已有目标')
        code, body = self.choose(folder)
        self.assertEqual(code, 200, body)
        self.assertEqual(self.storage_path(), target)
        current = self.state()
        self.assertNotEqual(current['storageRevision'], stale['storageRevision'])
        self.assertEqual(stale['goals'][0]['id'], current['goals'][0]['id'])
        edit = {'id': stale['goals'][0]['id'], 'title': '旧标签页修改', 'month': '2026-11'}
        for revision in (None, stale['storageRevision']):
            with self.subTest(revision=revision):
                code, body = self.command('goal.save', edit, revision=revision)
                self.assertEqual(code, 409, body)
        self.assertEqual(self.titles(target), ['另一个已有目标'])
        self.assertEqual(self.titles(self.database), ['原有规划'])
        edit['title'] = '新库修改'
        code, body = self.command('goal.save', edit, revision=current['storageRevision'])
        self.assertEqual(code, 200, body)
        self.assertEqual(self.titles(target), ['新库修改'])
        self.assertEqual(self.titles(self.database), ['原有规划'])

    def test_unsupported_target_keeps_the_active_database_and_saved_selection(self):
        first = self.folder('可用规划')
        code, body = self.choose(first)
        self.assertEqual(code, 200, body)
        before = self.state()
        folder = self.folder('不兼容版本')
        target = folder / 'planner.sqlite'
        self.seed(target, '将来版本')
        with closing(sqlite3.connect(target)) as database, database:
            database.execute('PRAGMA user_version = 999')
        code, body = self.choose(folder)
        self.assertGreaterEqual(code, 400, body)
        self.assertEqual(self.state(), before)
        self.assertEqual(self.storage_path(), first / 'planner.sqlite')
        self.assertEqual(self.selection.read_bytes(), os.fsencode(first))
        self.assertEqual(self.titles(target), ['将来版本'])

    def test_cross_origin_request_cannot_select_storage(self):
        folder = self.folder('Cross origin')
        code, body = self.choose(folder, origin='https://example.test')
        self.assertEqual(code, 403, body)
        self.assertEqual(self.storage_path(), self.database)
        self.assertFalse(self.selection.exists())
        self.assertEqual(list(folder.iterdir()), [])

    def test_missing_active_database_does_not_create_an_empty_plan(self):
        revision = self.state()['storageRevision']
        moved = self.database.with_name('moved.sqlite')
        self.database.rename(moved)
        self.assertEqual(self.request('GET', '/api/state')[0], 500)
        code, body = self.command('goal.save', {'title': '不能写入', 'month': '2026-11'},
                                  revision=revision)
        self.assertEqual(code, 500, body)
        self.assertFalse(self.database.exists())
        self.assertEqual(self.titles(moved), ['原有规划'])

    def test_failed_selection_write_does_not_leave_a_stale_copy_for_retry(self):
        folder = self.folder('Retry target')
        target = folder / 'planner.sqlite'
        revision = self.state()['storageRevision']
        self.selection.mkdir()
        code, body = self.choose(folder)
        self.assertEqual(code, 500, body)
        self.assertFalse(target.exists())
        self.assertEqual(self.storage_path(), self.database)
        code, body = self.command('goal.save', {'title': '重试前写入', 'month': '2026-11'},
                                  revision=revision)
        self.assertEqual(code, 200, body)
        self.selection.rmdir()
        code, body = self.choose(folder)
        self.assertEqual(code, 200, body)
        self.assertEqual(self.titles(target), ['原有规划', '重试前写入'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
