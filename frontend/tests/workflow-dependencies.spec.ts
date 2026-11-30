import { expect, test } from '@playwright/test';

test('open objects from the overview and member diagram without replacing single-click selection', async ({
  page,
  request,
}) => {
  const month = '2048-09';
  async function save(op: string, title: string, fields: object = {}) {
    const response = await request.post('/api/command', {
      data: { op, data: { title, month, ...fields } },
    });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  }
  const goal = await save('goal.save', '提交实习资料');
  const preparation = await save('goal.save', '整理实习简历');
  const condition = await save('condition.save', '等导师确认推荐信', {
    goalId: goal,
    preparationGoalId: preparation,
    status: 'waiting',
  });
  const group = await save('group.save', '申请材料归档', { count: 0, goalIds: [] });
  const action = await save('action.save', '保存推荐信', { groupId: group, goalIds: [goal] });
  const node = (key: string) => page.locator(`[data-workflow-node="${key}"]`);
  async function closeDetails(title: string) {
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await expect(dialog).toBeVisible();
    await dialog.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  await page.goto('/#workflow');
  for (const [key, title] of [
    [`goal-${goal}`, '提交实习资料'],
    [`goal-${preparation}`, '整理实习简历'],
    [`condition-${condition}`, '等导师确认推荐信'],
  ]) {
    await node(key).dblclick();
    await closeDetails(title);
  }
  await page.getByRole('button', { name: '查看等导师确认推荐信详情' }).press('Enter');
  await closeDetails('等导师确认推荐信');
  const groupNode = node(`group-${group}`);
  await groupNode.click();
  await groupNode.press('Enter');
  await expect(groupNode).toHaveAttribute('aria-expanded', 'true');
  await expect(page).toHaveURL(/#workflow$/);
  await groupNode.press('Enter');
  await expect(groupNode).toHaveAttribute('aria-expanded', 'false');
  await node(`group-${group}`).dblclick();
  await expect(page).toHaveURL(new RegExp(`#groups/${group}/details$`));
  await page.goto('/#groups/' + group);
  await node(`action-${action}`).click();
  await expect(page.getByRole('region', { name: '选中节点详情' })).toContainText('保存推荐信');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await node(`action-${action}`).click();
  await expect(node(`action-${action}`)).toHaveAttribute('aria-pressed', 'false');
  await node(`action-${action}`).dblclick();
  await closeDetails('保存推荐信');
  await node(`action-${action}`).click({ button: 'right' });
  await page
    .getByRole('group', { name: '保存推荐信的操作' })
    .getByRole('button', { name: '详情', exact: true })
    .click();
  await closeDetails('保存推荐信');
});

test('a running v3 server still shows the existing plan until restart', async ({ page }) => {
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json: {
        goals: [],
        groups: [],
        links: [],
        entries: [],
        conditions: [],
        actions: [
          {
            id: 1,
            title: '旧规划行动',
            scheduledMonth: '2042-11',
            month: '2042-11',
            groupId: null,
            done: false,
            targetAmount: null,
            totalAmount: 0,
            unit: '',
          },
        ],
      },
    }),
  );
  await page.goto('/#workflow');
  await expect(page.locator('[data-workflow-node="action-1"]')).toContainText('旧规划行动');
});

test('draw arrows in either direction and expand the group between its prerequisites and goal', async ({
  page,
  request,
}) => {
  const month = '2051-05';
  async function create(op: string, data: object) {
    const response = await request.post('/api/command', { data: { op, data } });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  }
  const goal = 'goal-' + (await create('goal.save', { title: '交实验报告', month }));
  const before =
    'action-' + (await create('action.save', { title: '领取仪器', month, goalIds: [] }));
  const groupId = await create('group.save', {
    title: '材料测试',
    weightPercent: 100,
    month,
    count: 0,
    goalIds: [Number(goal.slice(5))],
  });
  const group = 'group-' + groupId;
  const members: string[] = [];
  for (const title of ['校准仪器', '记录读数', '核对耗材']) {
    members.push('action-' + (await create('action.save', { title, month, groupId, goalIds: [] })));
  }
  const [a, b, single] = members;
  const card = (key: string) => page.locator(`[data-workflow-node="${key}"]`);
  const edge = (from: string, to: string) => page.locator(`[data-from="${from}"][data-to="${to}"]`);
  async function connect(title: string, reverse: boolean, target: string) {
    await page.getByRole('button', { name: title + '节点选项', exact: true }).click();
    await page.getByRole('button', { name: '连线', exact: true }).click();
    await page
      .getByRole('button', { name: reverse ? '逆向（来自前置）' : '正向（指向后置）' })
      .click();
    await card(target).click();
    await expect(page.getByRole('button', { name: '取消连线' })).toHaveCount(0);
  }
  await page.goto('/#groups/' + groupId);
  await connect('记录读数', true, a);
  await expect(edge(a, b)).toHaveCount(1);
  await page.reload();
  await expect(edge(a, b)).toHaveCount(1);
  await page.goto('/#workflow');
  await connect('领取仪器', false, group);
  await expect(edge(before, group)).toHaveCount(1);
  await card(group).click();
  for (const [from, to] of [
    [before, a],
    [before, single],
    [a, b],
    [b, goal],
    [single, goal],
  ]) {
    await expect(edge(from, to)).toHaveCount(1);
  }
  for (const [from, to] of [
    [before, b],
    [a, goal],
    [group, goal],
    [before, group],
  ]) {
    await expect(edge(from, to)).toHaveCount(0);
  }
  await card(group).click({ button: 'right' });
  await page.getByRole('button', { name: '任务组详情', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('#groups/' + groupId + '/details$'));
  await page.goto('/#groups/' + groupId);
  await page.getByRole('button', { name: '记录读数节点选项' }).click();
  await page.getByRole('button', { name: '取消指向' }).click();
  await edge(a, b).press('Enter');
  const confirm = page.getByRole('dialog', { name: '确认取消指向' });
  await expect(confirm).toContainText('校准仪器 → 记录读数');
  await confirm.getByRole('button', { name: '确认取消指向' }).click();
  await expect(edge(a, b)).toHaveCount(0);
});

test('select and confirm one underlying dependency on a folded arrow, or leave without changes', async ({
  page,
  request,
}) => {
  const month = '2060-07';
  async function create(op: string, data: object) {
    const response = await request.post('/api/command', { data: { op, data } });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  }
  const goal = await create('goal.save', { title: '归档验收', month });
  const group = await create('group.save', {
    title: '封装检查',
    month,
    count: 0,
    weightPercent: 100,
    goalIds: [goal],
  });
  const input =
    'action-' + (await create('action.save', { title: '备好样品', month, goalIds: [] }));
  const first =
    'action-' + (await create('action.save', { title: '检查外观', groupId: group, goalIds: [] }));
  const second =
    'action-' + (await create('action.save', { title: '复核读数', groupId: group, goalIds: [] }));
  const outputGroup = await create('group.save', {
    title: '提交验收',
    month,
    count: 0,
    goalIds: [],
  });
  const out = 'group-' + outputGroup;
  const target =
    'action-' +
    (await create('action.save', { title: '签收报告', groupId: outputGroup, goalIds: [] }));
  const grp = 'group-' + group;
  await create('dependency.save', { from: input, to: first });
  await create('dependency.save', { from: input, to: second });
  await create('dependency.save', { from: grp, to: out });
  await create('dependency.save', { from: first, to: target });
  await page.goto('/#workflow');
  const menu = (name: string) => page.getByRole('button', { name: name + '节点选项', exact: true });
  const remove = page.getByRole('button', { name: '取消指向', exact: true });
  const incoming = page.locator(`[data-from="${input}"][data-to="${grp}"]`);
  const chosen = page.getByRole('dialog', { name: '确认取消指向' });
  const confirm = chosen.getByRole('button', { name: '确认取消指向' });
  const derived = page.locator(`[data-from="${grp}"][data-to="goal-${goal}"]`);
  await expect(derived).toHaveCount(1);
  await menu('归档验收').click();
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAttribute('title', '此节点没有手动连线');
  await menu('封装检查').click();
  await remove.click();
  await expect(page.locator('[data-unlink-target]')).toHaveCount(2);
  await expect(derived).not.toHaveAttribute('data-unlink-target', '');
  const blank = await page.locator('.workflow-scroll').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    for (let y = rect.top + 8; y < Math.min(rect.bottom, innerHeight) - 8; y += 20) {
      for (let x = rect.left + 8; x < Math.min(rect.right, innerWidth) - 8; x += 20) {
        const hit = document.elementFromPoint(x, y);
        if (hit?.matches('.workflow-scroll,.workflow-world,.workflow-sheet,.workflow-map')) {
          return { x, y };
        }
      }
    }
    throw new Error('Expected a blank portion of canvas');
  });
  await page.mouse.click(blank.x, blank.y);
  await expect(page.locator('[data-unlink-target]')).toHaveCount(0);
  const zoomOut = page.getByRole('button', { name: '缩小', exact: true });
  for (let i = 0; i < 3; i++) await zoomOut.click();
  await expect(page.getByRole('group', { name: '画布缩放' })).toContainText('51.2%');
  await menu('封装检查').click();
  await remove.click();
  const hit = incoming.locator('.unlink-hit');
  await hit.scrollIntoViewIfNeeded();
  const point = await hit.evaluate((el) => {
    if (!(el instanceof SVGPathElement)) throw new Error('Expected interactive path');
    const matrix = el.getScreenCTM();
    if (!matrix) throw new Error('Missing path transform');
    for (let i = 1; i < 20; i++) {
      const p = el.getPointAtLength((el.getTotalLength() * i) / 20).matrixTransform(matrix);
      // Hit several screen pixels beside the visible stroke at half scale.
      for (const [dx, dy] of [
        [0, 6],
        [6, 0],
      ]) {
        if (document.elementFromPoint(p.x + dx, p.y + dy) === el)
          return { x: p.x + dx, y: p.y + dy };
      }
    }
    throw new Error('Expected clickable part of projected arrow');
  });
  await page.mouse.click(point.x, point.y);
  await expect(confirm).toBeDisabled();
  await chosen.getByRole('radio', { name: '备好样品 → 检查外观' }).check();
  await chosen.getByRole('button', { name: '取消', exact: true }).click();
  await expect(incoming).toHaveAttribute('role', 'button');
  await incoming.press('Enter');
  await chosen.getByRole('radio', { name: '备好样品 → 复核读数' }).check();
  await page.route(
    '**/api/command',
    (route) => route.fulfill({ status: 503, json: { error: '请求失败' } }),
    { times: 1 },
  );
  await confirm.click();
  await expect(chosen.getByRole('alert')).toContainText('取消指向失败');
  let resumeRetry!: () => void;
  const retry = new Promise<void>((resolve) => (resumeRetry = resolve));
  await page.route(
    '**/api/command',
    async (route) => {
      await retry;
      await route.continue();
    },
    { times: 1 },
  );
  await confirm.click();
  try {
    await expect(confirm).toBeDisabled();
    await expect(chosen.getByRole('alert')).toHaveCount(0);
  } finally {
    resumeRetry();
  }
  await expect(chosen).toHaveCount(0);
  await expect(incoming).toHaveAttribute('role', 'img');
  const state = await (await request.get('/api/state')).json();
  expect(state.dependencies).toEqual(
    expect.arrayContaining([
      { from: input, to: first },
      { from: grp, to: out },
    ]),
  );
  expect(state.dependencies).not.toContainEqual({ from: input, to: second });
  await page.reload();
  await expect(incoming).toHaveCount(1);
  await expect(page.locator(`[data-from="${grp}"][data-to="goal-${goal}"]`)).toHaveCount(1);

  // An expanded group-to-group dependency and a direct member dependency can share one arrow.
  await page.locator(`[data-workflow-node="${grp}"]`).press('Enter');
  await page.locator(`[data-workflow-node="${out}"]`).press('Enter');
  const shared = page.locator(`[data-from="${first}"][data-to="${target}"]`);
  const otherProjection = page.locator(`[data-from="${second}"][data-to="${target}"]`);
  await expect(otherProjection).toHaveCount(1);
  await menu('检查外观').click();
  await remove.click();
  await shared.press('Enter');
  await expect(chosen.getByRole('radio', { name: '检查外观 → 签收报告' })).toBeVisible();
  await chosen.getByRole('radio', { name: '封装检查 → 提交验收' }).check();
  await confirm.click();
  await expect(chosen).toHaveCount(0);
  await expect(otherProjection).toHaveCount(0);
  await expect(shared).toHaveCount(1);
  const after = await (await request.get('/api/state')).json();
  expect(after.dependencies).toEqual(
    state.dependencies.filter((d: { from: string; to: string }) => d.from !== grp || d.to !== out),
  );
});
