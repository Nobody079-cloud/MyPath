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
        g2 = self.cmd('goal.save', {'title': '选修课报名', 'month': '2027-01'})['id']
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
                 for title in ['课外学习', '养成阅读习惯']]
        form = {'title': '课外阅读', 'month': '2026-11', 'goalIds': goals}
        reading_id = self.cmd('action.save', {**form, 'targetAmount': 40, 'unit': '页'})['id']
        plain = self.cmd('action.save', {**form, 'title': '模拟考试'})['id']

        def state():
            result = self.request('GET', '/api/state')[1]
            action = next(a for a in result['actions'] if a['id'] == reading_id)
            linked = [g['completed'] for g in result['goals'] if g['id'] in goals]
            entries = [e for e in result['entries'] if e['actionId'] == reading_id]
            return action, linked, entries

        def log(date, amount, **fields):
            return self.cmd('action.log', {'actionId': reading_id, 'date': date, 'amount': amount,
                                           **fields})['id']

        self.cmd('action.complete', {'id': reading_id, 'done': True}, 400)
        self.cmd('action.log', {'actionId': plain, 'date': '2026-11-22', 'amount': 1}, 400)
        for date, amount in [('2026-02-29', 2), ('2026-11-31', 2), ('2026-11-22', 0),
                             ('2026-11-22', -1), ('2026-11-22', 1.5)]:
            self.cmd('action.log', {'actionId': reading_id, 'date': date, 'amount': amount}, 400)
        log('2026-11-21', 12)
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            duplicates = list(pool.map(lambda _: log('2026-11-22', 2, requestKey='once'), range(3)))
        self.assertEqual(len(set(duplicates)), 1)
        self.cmd('action.log', {'actionId': reading_id, 'date': '2026-11-22', 'amount': 3,
                                'requestKey': 'once'}, 409)
        log('2026-11-22', 6)
        # Editing through an older client must preserve the new tracking fields.
        self.cmd('action.save', {**form, 'id': reading_id, 'title': '阅读打卡'})
        action, linked, entries = state()
        self.assertEqual((action['totalAmount'], action['targetAmount'], action['unit'],
                          action['done'], linked), (20, 40, '页', False, [0, 0]))
        self.assertEqual(sum(e['amount'] for e in entries if e['date'] == '2026-11-22'), 8)
        last = log('2026-11-22', 20)
        self.assertEqual(state()[1], [1, 1])
        log('2026-11-22', 30, id=last)
        self.assertEqual(state()[0]['totalAmount'], 50)
        self.assertEqual(state()[1], [1, 1])
        log('2026-11-22', 10, id=last)
        self.assertEqual(state()[1], [0, 0])
        self.cmd('action.log', {'id': last, 'actionId': plain, 'date': '2026-11-22', 'amount': 1}, 404)
        self.cmd('action.save', {**form, 'id': reading_id, 'targetAmount': None, 'unit': ''}, 400)
        self.cmd('action.save', {**form, 'id': reading_id, 'targetAmount': 30})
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
            self.assertEqual(db.execute("PRAGMA user_version").fetchone(), (5,))

    def test_05_nested_weighted_groups(self):
        month = '2026-12'
        goal, other = [self.cmd('goal.save', {'title': name, 'month': month})['id']
                       for name in ['申请', '课程']]
        def group(name, **data):
            return self.cmd('group.save', {'title': name, 'month': month, **data})['id']
        def state():
            return self.request('GET', '/api/state')[1]
        def goal_row(goal_id):
            return next(g for g in state()['goals'] if g['id'] == goal_id)
        def progress(goal_id, completed, total, percent):
            current = goal_row(goal_id)
            self.assertEqual((current['completed'], current['total']), (completed, total))
            self.assertAlmostEqual(current['percent'], percent)
        def finish(action):
            self.cmd('action.complete', {'id': action, 'done': True})

        parent = group('父组', count=1, goalIds=[goal, other, goal], weightPercent=40)
        child = group('子组', parentId=parent, count=0, goalIds=[], weightPercent=50)
        leaf = group('孙组', parentId=child, count=1, goalIds=[], weightPercent=100)
        snapshot = state()
        first = next(a['id'] for a in snapshot['actions'] if a['groupId'] == parent)
        last = next(a['id'] for a in snapshot['actions'] if a['groupId'] == leaf)
        self.assertFalse(any(l['actionId'] in [first, last] for l in snapshot['links']))
        # A direct link inside a weighted group counts once for that goal.
        self.cmd('action.save', {'id': last, 'title': '孙组行动', 'groupId': leaf,
                                 'goalIds': [goal]})
        finish(last)
        progress(goal, 1, 2, 20)
        finish(first)
        progress(goal, 2, 2, 40)
        direct = self.cmd('action.save', {'title': '独立行动', 'month': month, 'goalIds': [goal]})['id']
        progress(goal, 2, 3, 40)
        finish(direct)
        progress(goal, 3, 3, 100)
        progress(other, 2, 2, 40)

        # The nearer subgroup claims its own action for this goal only.
        group('子组', id=child, goalIds=[goal], weightPercent=80)
        self.cmd('action.complete', {'id': first, 'done': False})
        progress(goal, 2, 3, 100 * 80 / 120)
        progress(other, 1, 2, 20)
        group('子组改名', id=child)  # Old clients omit all hierarchy and weight fields.
        child_row = next(g for g in state()['groups'] if g['id'] == child)
        self.assertEqual((child_row['parentId'], child_row['goalIds'], child_row['weightPercent']),
                         (parent, [goal], 80))
        parent_row = next(g for g in state()['groups'] if g['id'] == parent)
        self.assertEqual((parent_row['completed'], parent_row['total']), (1, 2))
        self.assertEqual(parent_row['goalIds'], [goal, other])

        before = state()
        for invalid, status in [({'parentId': leaf}, 400), ({'parentId': parent}, 400),
                                ({'parentId': 999999}, 404), ({'weightPercent': 0}, 400),
                                ({'weightPercent': 101}, 400), ({'goalIds': [999999]}, 404)]:
            self.cmd('group.save', {'id': parent, 'title': '应回滚', 'month': month, **invalid}, status)
            self.assertEqual(state(), before)
        group('子组改名', id=child, parentId=None, goalIds=[], weightPercent=10.5)
        progress(goal, 2, 3, 60)
        progress(other, 0, 1, 0)
        self.assertIn({'actionId': last, 'goalId': goal}, state()['links'])
        saved = state()
        self.stop()
        self.start()
        self.assertEqual(state(), saved)

    def test_06_version_two_group_and_daily_records(self):
        path = pathlib.Path(self.temp.name) / 'version-two.sqlite'
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE groups(id INTEGER PRIMARY KEY,title TEXT,month TEXT);
                CREATE TABLE goals(id INTEGER PRIMARY KEY,title TEXT,purpose TEXT,month TEXT,
                                   expected_minutes INTEGER);
                CREATE TABLE actions(id INTEGER PRIMARY KEY,title TEXT,month TEXT,group_id INTEGER,
                                     done INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE links(action_id INTEGER NOT NULL,goal_id INTEGER NOT NULL,
                                   PRIMARY KEY(action_id,goal_id));
                CREATE TABLE action_targets(action_id INTEGER PRIMARY KEY,target_amount INTEGER,unit TEXT);
                CREATE TABLE progress_entries(id INTEGER PRIMARY KEY,action_id INTEGER,date TEXT,
                                              amount INTEGER,request_key TEXT);
                INSERT INTO groups VALUES(12,'打卡','2026-11');
                INSERT INTO goals VALUES(20,'目标','','2026-11',0);
                INSERT INTO actions VALUES(7,'阅读打卡',NULL,12,0),(8,'考试','2026-12',NULL,0);
                INSERT INTO links VALUES(7,20),(8,20);
                INSERT INTO action_targets VALUES(7,40,'页');
                INSERT INTO progress_entries VALUES(5,7,'2026-11-22',40,'once');
                PRAGMA user_version=2;
            """)
        snapshot = json.loads(subprocess.check_output([str(ROOT / 'build/planner'), str(path), 'state']))
        group = snapshot['groups'][0]
        self.assertEqual((group['parentId'], group['weightPercent'], group['goalIds']), (None, 100, []))
        self.assertEqual((group['total'], group['completed'], snapshot['goals'][0]['percent']), (1, 1, 50))
        self.assertEqual(snapshot['entries'], [{'id': 5, 'actionId': 7, 'date': '2026-11-22', 'amount': 40}])
        self.assertEqual(snapshot['actions'][0]['scheduledMonth'], '2026-11')

    def test_07_dependency_order(self):
        month = '2026-12'
        def group(title, **fields):
            return self.cmd('group.save', {'title': title, 'month': month, 'count': 0, **fields})['id']
        def action(title, **fields):
            return self.cmd('action.save', {'title': title, 'month': month, 'goalIds': [], **fields})['id']
        def edge(source, target, status=200):
            return self.cmd('dependency.save', {'from': source, 'to': target}, status)
        def state():
            return self.request('GET', '/api/state')[1]

        root = group('工作组')
        sub = group('子组', parentId=root)
        start_id = action('前置')
        start = f'action-{start_id}'
        finish_id = action('后置')
        finish = f'action-{finish_id}'
        inside = f'action-{action("子任务", groupId=sub)}'
        root_key = f'group-{root}'
        edge(start, root_key)
        edge(root_key, finish)
        before = state()
        for src, dst, status in [
            (start, root_key, 409), (start, start, 400), (finish, start, 400),
            (inside, start, 400), (root_key, inside, 400), (inside, root_key, 400),
            (finish, f'group-{sub}', 400), (root_key, 'goal-999999', 404),
            ('action-01', root_key, 400), ('task-1', root_key, 400), (root_key, 1, 400)
        ]:
            edge(src, dst, status)
        self.cmd('action.save', {'id': start_id, 'title': '移动', 'month': month,
                                 'goalIds': [], 'groupId': sub}, 400)
        self.assertEqual(state(), before)
        second = group('第二组')
        edge(root_key, f'group-{second}')
        self.cmd('group.save', {'id': second, 'title': '第二组', 'month': month,
                                'parentId': sub}, 400)
        self.assertIsNone(next(g['parentId'] for g in state()['groups'] if g['id'] == second))

        goal = self.cmd('goal.save', {'title': '后续目标', 'month': month})['id']
        condition = self.cmd('condition.save', {'title': '等待', 'month': month,
                             'goalId': goal, 'status': 'waiting'})['id']
        last = {'from': f'condition-{condition}', 'to': f'goal-{goal}'}
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.request('POST', '/api/command',
                         {'op': 'dependency.save', 'data': last})[0], range(2)))
        self.assertEqual(sorted(results), [200, 409])
        self.stop()
        self.start()
        self.assertIn(last, state()['dependencies'])
        cli = [str(ROOT / 'build/planner'), self.database]
        subprocess.run([*cli, 'dependency.remove', json.dumps(last)], check=True, capture_output=True)
        self.assertNotIn(last, state()['dependencies'])
        self.cmd('dependency.remove', last, 404)

    def test_08_version_three_graph_upgrade(self):
        path = pathlib.Path(self.temp.name) / 'version-three.sqlite'
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE groups(id INTEGER PRIMARY KEY,title TEXT,month TEXT);
                CREATE TABLE group_settings(group_id INTEGER PRIMARY KEY,parent_id INTEGER,
                                            weight_percent REAL);
                INSERT INTO groups VALUES(4,'原任务组','2026-12'),(5,'原子组','2026-12');
                INSERT INTO group_settings VALUES(5,4,22.5);
                PRAGMA user_version=3;
            """)
        cli = [str(ROOT / 'build/planner'), str(path)]
        old = json.loads(subprocess.check_output([*cli, 'state']))
        self.assertEqual(old['dependencies'], [])
        self.assertEqual((old['groups'][1]['parentId'], old['groups'][1]['weightPercent']), (4, 22.5))
        with sqlite3.connect(path) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone(), (5,))
        self.assertEqual(json.loads(subprocess.check_output([*cli, 'state'])), old)

    def test_09_create_retries_share_one_committed_result(self):
        month = '2027-02'
        goal = {'title': '重试目标', 'month': month, 'requestKey': 'create-goal'}
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.cmd('goal.save', goal), range(4)))
        self.assertEqual(results, [results[0]] * 4)
        goal_id = results[0]['id']

        group = {'title': '重试任务组', 'month': month, 'count': 2, 'goalIds': [goal_id],
                 'requestKey': 'create-group'}
        self.cmd('group.save', {**group, 'parentId': 999999}, 404)
        group_id = self.cmd('group.save', group)['id']

        action = {'title': '重试行动', 'month': month, 'goalIds': [goal_id],
                  'requestKey': 'create-action'}
        condition = {'title': '重试条件', 'month': month, 'goalId': goal_id, 'status': 'waiting',
                     'requestKey': 'create-condition'}
        action_id = self.cmd('action.save', action)['id']
        condition_id = self.cmd('condition.save', condition)['id']
        state = self.request('GET', '/api/state')[1]

        self.cmd('goal.save', {**goal, 'title': '不同载荷'}, 409)
        self.cmd('goal.save', {**goal, 'id': goal_id}, 400)
        self.cmd('group.save', {**group, 'requestKey': goal['requestKey']}, 409)
        self.stop()
        self.start()
        self.assertEqual(self.cmd('goal.save', goal)['id'], goal_id)
        self.assertEqual(self.cmd('group.save', group)['id'], group_id)
        self.assertEqual(self.cmd('action.save', action)['id'], action_id)
        self.assertEqual(self.cmd('condition.save', condition)['id'], condition_id)
        self.assertEqual(self.request('GET', '/api/state')[1], state)
        self.assertEqual(sum(row['title'] == goal['title'] for row in state['goals']), 1)
        self.assertEqual(sum(row['title'] == group['title'] for row in state['groups']), 1)
        self.assertEqual(sum(row['groupId'] == group_id for row in state['actions']), 2)

    def test_10_version_four_create_retry_upgrade(self):
        path = pathlib.Path(self.temp.name) / 'version-four.sqlite'
        cli = [str(ROOT / 'build/planner'), str(path)]
        earlier = {'title': '已有目标', 'month': '2027-02'}
        earlier_id = json.loads(subprocess.check_output([*cli, 'goal.save', json.dumps(earlier)]))['id']
        with sqlite3.connect(path) as db:
            db.executescript('DROP TABLE creation_requests; PRAGMA user_version=4;')

        retried = {'title': '新建目标', 'month': '2027-02', 'requestKey': 'upgraded-goal'}
        command = [*cli, 'goal.save', json.dumps(retried)]
        result = json.loads(subprocess.check_output(command))
        self.assertEqual(json.loads(subprocess.check_output(command)), result)
        snapshot = json.loads(subprocess.check_output([*cli, 'state']))
        self.assertEqual([(row['id'], row['title']) for row in snapshot['goals']],
                         [(earlier_id, earlier['title']), (result['id'], retried['title'])])
        with sqlite3.connect(path) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone(), (5,))


if __name__ == '__main__':
    unittest.main(verbosity=2)
