"""Select the local database before starting the server."""
import argparse
from contextlib import closing
import fcntl
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile

PROJECT = Path(__file__).resolve().parents[1]
PORT = 8765
DATABASE = 'planner.sqlite'
SELECTION = 'database-folder'
FOLDER_PICKER = '''
try
    set folderPath to choose folder with prompt "选择规划数据库文件夹。已有数据库将直接打开，否则会复制当前规划。"
    return POSIX path of folderPath
on error number -128
    return ""
end try
'''


def database_path(settings: Path, project: Path) -> Path:
    selection = settings / SELECTION
    if selection.exists():
        folder = Path(os.fsdecode(selection.read_bytes()))
        database = folder / DATABASE
        if not folder.is_absolute() or not database.is_file():
            raise ValueError(f'所选数据库无法访问：{database}。请重新连接文件夹，或运行 make data-folder。')
        return database
    default = settings / DATABASE
    legacy = project / 'data' / DATABASE
    return legacy if not default.exists() and legacy.exists() else default


def select_folder(settings: Path, project: Path, folder: Path) -> Path:
    folder = folder.resolve(strict=True)
    if not folder.is_dir():
        raise ValueError(f'请选择文件夹：{folder}')
    target = folder / DATABASE
    if folder == project or project in folder.parents or project in target.resolve().parents:
        raise ValueError('请在代码仓库之外选择数据库文件夹。')
    if target.exists():
        with closing(sqlite3.connect(target.as_uri() + '?mode=ro', uri=True)) as existing:
            existing.execute('PRAGMA schema_version').fetchone()
    else:
        source = database_path(settings, project)
        source_uri = source.as_uri() + '?mode=ro' if source.exists() else ':memory:'
        with tempfile.TemporaryDirectory(prefix='.planner-', dir=folder) as temporary:
            copy = Path(temporary) / DATABASE
            with closing(sqlite3.connect(source_uri, uri=True)) as original:
                with closing(sqlite3.connect(copy)) as backup:
                    original.backup(backup)
                    backup.execute('PRAGMA journal_mode = DELETE').fetchone()
            copy.chmod(0o600)
            os.link(copy, target)

    with tempfile.TemporaryDirectory(prefix='.selection-', dir=settings) as temporary:
        pending = Path(temporary) / SELECTION
        pending.write_bytes(os.fsencode(folder))
        pending.replace(settings / SELECTION)
    return target


def require_stopped() -> None:
    try:
        with socket.create_connection(('127.0.0.1', PORT), timeout=1):
            raise ValueError('请先停止正在运行的程序，再更换数据库文件夹。')
    except ConnectionRefusedError:
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('run')
    choose = commands.add_parser('choose')
    choose.add_argument('folder', nargs='?', type=Path)
    args = parser.parse_args()

    try:
        if args.command == 'choose' and args.folder is None:
            selected = subprocess.check_output(['/usr/bin/osascript', '-e', FOLDER_PICKER])
            path = os.fsdecode(selected[:-1] if selected.endswith(b'\n') else selected)
            if not path:
                return 0
            args.folder = Path(path)

        settings = Path.home() / 'Library' / 'Application Support' / 'My Path'
        settings.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (settings / 'launcher.lock').open('a') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError('请先停止正在运行的程序，或等待当前文件夹设置完成。') from None
            if args.command == 'choose':
                require_stopped()
                print(f'数据库：{select_folder(settings, PROJECT, args.folder)}')
            else:
                database = database_path(settings, PROJECT)
                server = PROJECT / 'build' / 'server'
                # Keep the launcher lock until the server exits.
                os.set_inheritable(lock.fileno(), True)
                os.execv(server, [str(server), str(database), str(PORT), str(PROJECT / 'frontend' / 'dist')])
    except (OSError, ValueError, sqlite3.Error, subprocess.CalledProcessError) as error:
        print(f'数据库设置失败：{error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
