"""Isolated backend for Playwright; never opens the user's database."""
import pathlib
import signal
import subprocess
import sys
import tempfile

root = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='planner-ui-') as directory:
    child = subprocess.Popen([str(root / 'build/server'), str(pathlib.Path(directory) / 'test.sqlite'),
                              sys.argv[1] if len(sys.argv) > 1 else '18765', str(root / 'frontend/dist')])

    def stop(_signal, _frame):
        child.terminate()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    raise SystemExit(child.wait())
