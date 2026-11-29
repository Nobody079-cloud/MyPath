"""Exercise database folder selection with temporary SQLite databases."""
from contextlib import closing, redirect_stdout
import importlib.util
from io import StringIO
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('storage', ROOT / 'scripts/storage.py')
storage = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(storage)


class StorageTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='planner-storage-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.settings = self.folder('App settings')
        self.project = self.folder('Project')
        (self.project / 'data').mkdir()
        self.legacy = self.project / 'data/planner.sqlite'
        self.default = self.settings / 'planner.sqlite'
        self.selection = self.settings / 'database-folder'

    def folder(self, name):
        path = self.root / name
        path.mkdir()
        return path

    def seed(self, path, title):
        with closing(sqlite3.connect(path)) as database, database:
            database.execute('CREATE TABLE goals(id INTEGER PRIMARY KEY, title TEXT, month TEXT)')
            database.execute('INSERT INTO goals VALUES (1, ?, ?)', (title, '2026-11'))
            database.execute('PRAGMA user_version = 4')

    def titles(self, path):
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as database:
            return database.execute('SELECT title FROM goals ORDER BY id').fetchall()

    def helper(self, *args):
        output = StringIO()
        with mock.patch.object(storage, 'PROJECT', self.project):
            with mock.patch.object(sys, 'argv', ['storage.py', *map(str, args)]):
                with redirect_stdout(output):
                    self.assertEqual(storage.main(), 0)
        return json.loads(output.getvalue())

    def test_picker_returns_selected_path_or_cancellation(self):
        selected = self.folder('使用者的 Planning')
        with mock.patch.object(storage.subprocess, 'check_output', return_value=os.fsencode(selected) + b'/\n') as picker:
            self.assertEqual(self.helper('pick'), {'path': str(selected)})
            picker.assert_called_once_with(['/usr/bin/osascript', '-e', storage.FOLDER_PICKER])
        with mock.patch.object(storage.subprocess, 'check_output', return_value=b'\n'):
            self.assertEqual(self.helper('pick'), {'path': None})

    def test_prepare_copies_the_explicit_source_without_committing_the_selection(self):
        self.seed(self.legacy, '旧规划')
        configured = storage.select_folder(self.settings, self.project, self.folder('已选目录'))
        active = self.folder('当前规划') / 'planner.sqlite'
        self.seed(active, '当前规划')
        target = self.folder('新目录') / 'planner.sqlite'
        self.assertEqual(self.helper('prepare', active, target.parent),
                         {'path': str(target), 'created': True})
        self.assertEqual(self.helper('prepare', active, target.parent),
                         {'path': str(target), 'created': False})
        self.assertEqual(self.titles(target), [('当前规划',)])
        self.assertEqual(self.titles(active), [('当前规划',)])
        self.assertEqual(storage.database_path(self.settings, self.project), configured)

    def test_existing_default_takes_precedence_over_legacy(self):
        self.assertEqual(storage.database_path(self.settings, self.project), self.default)
        self.seed(self.legacy, '旧规划')
        self.assertEqual(storage.database_path(self.settings, self.project), self.legacy)
        self.seed(self.default, '默认规划')
        self.assertEqual(storage.database_path(self.settings, self.project), self.default)

    def test_copies_current_planning_data_to_each_new_selection(self):
        self.seed(self.legacy, '课程准备')
        first = storage.select_folder(self.settings, self.project, self.folder('我的 规划'))
        self.assertEqual(storage.database_path(self.settings, self.project), first)
        self.assertEqual(self.titles(first), [('课程准备',)])
        with closing(sqlite3.connect(first)) as database, database:
            self.assertEqual(database.execute('PRAGMA user_version').fetchone(), (4,))
            database.execute('INSERT INTO goals VALUES (2, ?, ?)', ('复习进度', '2026-12'))
        second = storage.select_folder(self.settings, self.project, self.folder('第二个 目录'))
        self.assertEqual(storage.database_path(self.settings, self.project), second)
        self.assertEqual(self.titles(second), [('课程准备',), ('复习进度',)])
        self.assertEqual(self.titles(first), [('课程准备',), ('复习进度',)])
        self.assertEqual(self.titles(self.legacy), [('课程准备',)])

    def test_selects_existing_database_without_overwriting_either_plan(self):
        self.seed(self.legacy, '原规划')
        folder = self.folder('Another workspace')
        existing = folder / 'planner.sqlite'
        self.seed(existing, '另一个规划')
        self.assertEqual(storage.select_folder(self.settings, self.project, folder), existing)
        self.assertEqual(storage.database_path(self.settings, self.project), existing)
        self.assertEqual(self.titles(existing), [('另一个规划',)])
        self.assertEqual(self.titles(self.legacy), [('原规划',)])

    def test_new_install_can_select_a_folder_before_first_launch(self):
        folder = self.folder('空文件夹')
        selected = storage.select_folder(self.settings, self.project, folder)
        self.assertEqual(selected, folder / 'planner.sqlite')
        self.assertEqual(storage.database_path(self.settings, self.project), selected)
        with closing(sqlite3.connect(selected.as_uri() + '?mode=ro', uri=True)) as database:
            self.assertEqual(database.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        self.assertFalse(self.default.exists())
        self.assertFalse(self.legacy.exists())

    def test_database_cannot_be_selected_inside_the_code_repository(self):
        self.seed(self.legacy, '旧规划')
        public = self.project / 'frontend/public'
        public.mkdir(parents=True)
        link = self.root / 'Public alias'
        link.symlink_to(public, target_is_directory=True)
        outside = self.folder('Database alias')
        (outside / 'planner.sqlite').symlink_to(self.legacy)
        for folder in (self.project, public, link, outside):
            with self.subTest(folder=folder):
                with self.assertRaisesRegex(ValueError, '代码仓库之外'):
                    storage.select_folder(self.settings, self.project, folder)
        self.assertFalse(self.selection.exists())
        self.assertFalse((public / 'planner.sqlite').exists())
        self.assertEqual(self.titles(self.legacy), [('旧规划',)])

    def test_missing_configured_database_does_not_fall_back_to_legacy(self):
        self.seed(self.legacy, '旧规划')
        selected = storage.select_folder(self.settings, self.project, self.folder('外置资料'))
        selected.parent.rename(self.root / '已卸载的资料')
        with self.assertRaises((OSError, ValueError)):
            storage.database_path(self.settings, self.project)
        self.assertTrue(self.selection.exists())
        self.assertFalse(selected.exists())
        self.assertFalse(self.default.exists())
        self.assertEqual(self.titles(self.legacy), [('旧规划',)])

    def test_backup_failure_preserves_the_selected_path_and_target(self):
        selected = storage.select_folder(self.settings, self.project, self.folder('当前资料'))
        selected.write_bytes(b'not a SQLite database')
        destination = self.folder('新目录')
        saved_selection = self.selection.read_bytes()
        with self.assertRaises((OSError, ValueError, sqlite3.DatabaseError)):
            storage.select_folder(self.settings, self.project, destination)
        self.assertEqual(self.selection.read_bytes(), saved_selection)
        self.assertEqual(selected.read_bytes(), b'not a SQLite database')
        self.assertEqual(list(destination.iterdir()), [])

    def test_backup_preserves_committed_data_in_the_write_ahead_log(self):
        self.seed(self.legacy, '主数据库记录')
        with closing(sqlite3.connect(self.legacy)) as database:
            self.assertEqual(database.execute('PRAGMA journal_mode = WAL').fetchone(), ('wal',))
            database.execute('PRAGMA wal_autocheckpoint = 0')
            with database:
                database.execute('INSERT INTO goals VALUES (2, ?, ?)', ('日志记录', '2026-12'))
            self.assertTrue(self.legacy.with_name('planner.sqlite-wal').exists())
            selected = storage.select_folder(self.settings, self.project, self.folder('WAL copy'))
        self.assertEqual(self.titles(selected), [('主数据库记录',), ('日志记录',)])


if __name__ == '__main__':
    unittest.main(verbosity=2)
