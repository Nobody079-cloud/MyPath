import { expect, test } from '@playwright/test';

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
  await card(b).click();
  await page.getByRole('button', { name: '移除连线' }).click();
  await expect(edge(a, b)).toHaveCount(0);
});
