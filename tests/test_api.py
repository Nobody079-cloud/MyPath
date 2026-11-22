"""HTTP/CLI regression tests, always using a temporary database."""
import concurrent.futures
import json
import pathlib
import socket
import sqlite3
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='planner-api-')
        cls.database = str(pathlib.Path(cls.temp.name) / 'test.sqlite')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            cls.port = sock.getsockname()[1]
        cls.url = f'http://127.0.0.1:{cls.port}'
        cls.start()

    @classmethod
    def start(cls):
        cls.process = subprocess.Popen(
            [str(ROOT / 'build/server'), cls.database, str(cls.port), str(ROOT / 'frontend')],
            stdout=subprocess.DEVNULL,
        )
        for _ in range(100):
            try:
                cls.request('GET', '/api/state')
                return
            except (OSError, urllib.error.URLError):
                if cls.process.poll() is not None:
                    raise RuntimeError('server exited during startup')
                time.sleep(0.05)
        raise RuntimeError('server startup timed out')

    @classmethod
    def stop(cls):
        cls.process.terminate()
        cls.process.wait(timeout=10)

    @classmethod
    def tearDownClass(cls):
        cls.stop()
        cls.temp.cleanup()

    @classmethod
    def request(cls, method, path, data=None, headers=None, raw=None):
        payload = raw if raw is not None else json.dumps(data, ensure_ascii=False).encode() if data is not None else None
        request = urllib.request.Request(cls.url + path, data=payload, method=method,
                                         headers=headers or {'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=8) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def cmd(self, op, data, status=200):
        code, body = self.request('POST', '/api/command', {'op': op, 'data': data})
        self.assertEqual(code, status, body)
        return body

    def test_01_end_to_end_and_restart(self):
        g1 = self.cmd('goal.save', {'title': '课程准备', 'purpose': '31 项计数', 'month': '2026-10', 'expectedMinutes': 120})['id']
        g2 = self.cmd('goal.save', {'title': '申请第二专业', 'month': '2027-01'})['id']
        group = self.cmd('group.save', {'title': '挑战题', 'month': '2026-10', 'count': 30, 'goalIds': [g1, g1, g2]})['id']
        exam = self.cmd('action.save', {'title': '模拟考试', 'month': '2026-11', 'goalIds': [g1]})['id']
        condition = self.cmd('condition.save', {'title': 'GPA 公布', 'goalId': g2, 'preparationGoalId': g1, 'month': '2027-01', 'status': 'waiting'})['id']
        self.cmd('action.complete', {'id': 1, 'done': True})
        state = self.request('GET', '/api/state')[1]
        goals = {g['id']: g for g in state['goals']}
        self.assertEqual(goals[g1]['total'], 31)
        self.assertAlmostEqual(goals[g1]['percent'], 100 / 31)
        self.assertEqual(goals[g2]['completed'], 1)
        self.assertEqual(state['groups'][0]['completed'], 1)
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            replies = list(pool.map(lambda i: self.cmd('action.complete', {'id': i % 30 + 1, 'done': True}), range(60)))
        self.assertEqual(len(replies), 60)
        state = self.request('GET', '/api/state')[1]
        self.assertEqual(state['groups'][0]['percent'], 100)
        self.assertEqual(state['conditions'][0]['status'], 'waiting')
        self.cmd('action.complete', {'id': 1, 'done': False})
        state = self.request('GET', '/api/state')[1]
        self.assertEqual(state['goals'][0]['completed'], 29)
        self.assertEqual(state['goals'][1]['completed'], 29)
        before = state
        self.cmd('action.save', {'id': exam, 'title': '不得保存', 'month': '2026-11', 'goalIds': [g1, 99999]}, 404)
        self.assertEqual(self.request('GET', '/api/state')[1], before)
        self.cmd('goal.save', {'id': g2, 'title': '未来申请', 'month': '2027-02', 'purpose': '编辑后保留', 'expectedMinutes': 90})
        self.cmd('group.save', {'id': group, 'title': '挑战题更新', 'month': '2026-12'})
        self.cmd('action.save', {'id': exam, 'title': '期末模拟', 'month': '2026-12', 'groupId': group, 'goalIds': [g1, g2]})
        self.cmd('condition.save', {'id': condition, 'title': '成绩条件', 'month': '2027-02', 'goalId': g2, 'preparationGoalId': g1, 'status': 'unmet', 'result': '真实结果另行判断'})
        before = self.request('GET', '/api/state')[1]
        self.stop()
        self.start()
        self.assertEqual(self.request('GET', '/api/state')[1], before)
        cli = subprocess.run([str(ROOT / 'build/planner'), self.database, 'state'], capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(cli.stdout), before)
        subprocess.run([str(ROOT / 'build/planner'), self.database, 'action.complete', json.dumps({'id': exam, 'done': True})], capture_output=True, check=True)
        self.assertTrue(next(a for a in self.request('GET', '/api/state')[1]['actions'] if a['id'] == exam)['done'])

    def test_02_protocol_and_invalid_inputs(self):
        cases = [
            ('GET', '/api/missing', None, 404),
            ('POST', '/api/state', {}, 405),
            ('GET', '/api/command', None, 405),
            ('POST', '/api/command', {'op': 'goal.save', 'data': {'title': ' ', 'month': '2026-10'}}, 400),
            ('POST', '/api/command', {'op': 'goal.save', 'data': {'title': 'x', 'month': '2026-00'}}, 400),
            ('POST', '/api/command', {'op': 'action.complete', 'data': {'id': 1, 'done': 'true'}}, 400),
        ]
        before = self.request('GET', '/api/state')[1]
        for method, path, data, status in cases:
            with self.subTest(path=path, data=data):
                self.assertEqual(self.request(method, path, data)[0], status)
        for raw in [b'{', b'{} trailing', b'{"op":"goal.save","data":{"title":"x\\u0000y","month":"2026-10"}}', b'{"op":"goal.save","data":{"title":"x","title":"y","month":"2026-10"}}', b'{}\x00{}']:
            self.assertEqual(self.request('POST', '/api/command', raw=raw)[0], 400)
        self.assertEqual(self.request('POST', '/api/command', raw=b'x' * 65537)[0], 413)
        self.assertEqual(self.request('POST', '/api/command', {}, headers={'Content-Type': 'text/plain'})[0], 415)
        self.assertEqual(self.request('POST', '/api/command', {}, headers={'Content-Type': 'application/json', 'Origin': 'https://example.com'})[0], 403)
        self.assertEqual(self.request('GET', '/api/state', headers={'Host': 'evil.example'})[0], 403)
        self.assertEqual(self.request('GET', '/api/state')[1], before)

    def test_03_accumulated_progress(self):
        goals = [self.cmd('goal.save', {'title': title, 'month': '2026-11'})['id']
                 for title in ['运动', '环保']]
        form = {'title': 'Walk for Green', 'month': '2026-11', 'goalIds': goals}
        walk = self.cmd('action.save', {**form, 'targetAmount': 40, 'unit': '分'})['id']
        plain = self.cmd('action.save', {**form, 'title': '模拟考试'})['id']

        def state():
            result = self.request('GET', '/api/state')[1]
            action = next(a for a in result['actions'] if a['id'] == walk)
            linked = [g['completed'] for g in result['goals'] if g['id'] in goals]
            entries = [e for e in result['entries'] if e['actionId'] == walk]
            return action, linked, entries

        def log(date, amount, **fields):
            return self.cmd('action.log', {'actionId': walk, 'date': date, 'amount': amount,
                                           **fields})['id']

        self.cmd('action.complete', {'id': walk, 'done': True}, 400)
        self.cmd('action.log', {'actionId': plain, 'date': '2026-11-22', 'amount': 1}, 400)
        for date, amount in [('2026-02-29', 2), ('2026-11-31', 2), ('2026-11-22', 0),
                             ('2026-11-22', -1), ('2026-11-22', 1.5)]:
            self.cmd('action.log', {'actionId': walk, 'date': date, 'amount': amount}, 400)
        log('2026-11-21', 12)
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            duplicates = list(pool.map(lambda _: log('2026-11-22', 2, requestKey='once'), range(3)))
        self.assertEqual(len(set(duplicates)), 1)
        self.cmd('action.log', {'actionId': walk, 'date': '2026-11-22', 'amount': 3,
                                'requestKey': 'once'}, 409)
        log('2026-11-22', 6)
        # Editing through an older client must preserve the new tracking fields.
        self.cmd('action.save', {**form, 'id': walk, 'title': '步行'})
        action, linked, entries = state()
        self.assertEqual((action['totalAmount'], action['targetAmount'], action['unit'],
                          action['done'], linked), (20, 40, '分', False, [0, 0]))
        self.assertEqual(sum(e['amount'] for e in entries if e['date'] == '2026-11-22'), 8)
        last = log('2026-11-22', 20)
        self.assertEqual(state()[1], [1, 1])
        log('2026-11-22', 30, id=last)
        self.assertEqual(state()[0]['totalAmount'], 50)
        self.assertEqual(state()[1], [1, 1])
        log('2026-11-22', 10, id=last)
        self.assertEqual(state()[1], [0, 0])
        self.cmd('action.log', {'id': last, 'actionId': plain, 'date': '2026-11-22', 'amount': 1}, 404)
        self.cmd('action.save', {**form, 'id': walk, 'targetAmount': None, 'unit': ''}, 400)
        self.cmd('action.save', {**form, 'id': walk, 'targetAmount': 30})
        before = state()
        self.assertEqual(before[1], [1, 1])
        self.stop()
        self.start()
        self.assertEqual(state(), before)

    def test_04_existing_version_one_database(self):
        path = pathlib.Path(self.temp.name) / 'legacy.sqlite'
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE goals(id INTEGER PRIMARY KEY,title TEXT,purpose TEXT,month TEXT,
                                   expected_minutes INTEGER);
                CREATE TABLE actions(id INTEGER PRIMARY KEY,title TEXT,month TEXT,group_id INTEGER,
                                     done INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE links(action_id INTEGER NOT NULL,goal_id INTEGER NOT NULL,
                                   PRIMARY KEY(action_id,goal_id));
                INSERT INTO goals VALUES(42,'旧目标','','2026-10',0);
                INSERT INTO actions VALUES(17,'旧行动','2026-10',NULL,1);
                INSERT INTO links VALUES(17,42);
                PRAGMA user_version=1;
            """)
        cli = [str(ROOT / 'build/planner'), str(path), 'state']
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            snapshots = list(pool.map(lambda _: json.loads(subprocess.check_output(cli)), range(3)))
        for snapshot in snapshots:
            self.assertEqual(snapshot['goals'][0]['completed'], 1)
            self.assertEqual(snapshot['entries'], [])
            self.assertEqual(snapshot['links'], [{'actionId': 17, 'goalId': 42}])
            self.assertIsNone(snapshot['actions'][0]['targetAmount'])
            self.assertIs(snapshot['actions'][0]['done'], True)
        with sqlite3.connect(path) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone(), (2,))


if __name__ == '__main__':
    unittest.main(verbosity=2)
