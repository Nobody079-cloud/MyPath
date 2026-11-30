import { expect, test } from '@playwright/test';

test('manage nested groups, complete their actions and recalculate goal weights', async ({
  page,
}) => {
  const goal = '完成材料实验报告';
  const parent = '实验准备';
  const child = '薄膜测量';
  const other = '撰写报告';
  const month = '2036-04';
  const nav = page.getByRole('navigation', { name: '我的规划' });
  const dialog = page.getByRole('dialog');
  const manager = page.getByRole('region', { name: '对象管理', exact: true });
  const actions = page.getByRole('region', { name: '组内行动', exact: true });
  const details = page.getByRole('region', { name: '任务组详情', exact: true });
  const map = page.getByRole('region', { name: '组内关系图' });
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const manage = async () => {
    await nav.getByRole('button', { name: '对象管理', exact: true }).click();
    await expect(page).toHaveURL(/#groups$/);
    await expect(manager).toBeVisible();
  };
  const save = async (name: string) => {
    await dialog.getByRole('button', { name: `保存${name}`, exact: true }).click();
    await expect(dialog).not.toBeVisible();
  };
  const rootGroup = async (title: string, count: number, weight: number) => {
    await manage();
    await manager.getByRole('button', { name: '新建任务组' }).click();
    await dialog.getByLabel('名称', { exact: true }).fill(title);
    await dialog.getByLabel('安排月份').fill(month);
    await dialog.getByLabel('具体行动数量').fill(String(count));
    await dialog.getByLabel('目标占比').fill(String(weight));
    await dialog.getByRole('checkbox', { name: new RegExp(goal) }).check();
    await save('任务组');
    await manager
      .getByRole('listitem')
      .filter({
        has: page.getByRole('button', { name: `查看${title}详情`, exact: true }),
      })
      .getByRole('link', { name: '组内成员' })
      .click();
  };
  const goalProgress = async (expected: string) => {
    await nav.getByRole('button', { name: '目标', exact: true }).click();
    const card = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: goal }) });
    await expect(card.getByText(expected, { exact: true })).toBeVisible();
  };

  await page.goto('/');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page
    .getByRole('group', { name: '新建类型' })
    .getByRole('button', { name: '目标', exact: true })
    .click();
  await dialog.getByLabel('名称', { exact: true }).fill(goal);
  await dialog.getByLabel('安排月份').fill(month);
  await save('目标');

  await rootGroup(parent, 0, 40);
  await expect(page.getByRole('heading', { name: parent, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加子任务组' }).click();
  await expect(dialog.getByLabel('上级任务组').locator('option:checked')).toHaveText(parent);
  await dialog.getByLabel('名称', { exact: true }).fill(child);
  await dialog.getByLabel('具体行动数量').fill('1');
  await save('任务组');
  await expect(map.locator('[data-workflow-node]').filter({ hasText: child })).toBeVisible();
  await page
    .getByRole('region', { name: '子任务组', exact: true })
    .getByRole('listitem')
    .filter({ hasText: child })
    .getByRole('link', { name: '组内成员' })
    .click();
  const childURL = page.url();
  await expect(page).toHaveURL(/#groups\/\d+$/);
  await page.getByRole('button', { name: '添加行动' }).click();
  await expect(dialog.getByLabel('所属任务组').locator('option:checked')).toHaveText(child);
  await dialog.getByLabel('名称', { exact: true }).fill('记录薄膜厚度');
  await save('行动');
  await expect(actions.getByRole('checkbox')).toHaveCount(2);
  await actions.getByRole('checkbox', { name: '记录薄膜厚度' }).check();
  await goalProgress('20%');
  await page.goto(childURL);
  await expect(actions.getByRole('checkbox', { name: '记录薄膜厚度' })).toBeChecked();
  await actions.getByRole('checkbox', { name: `${child} · 1` }).check();
  await link(parent).click();
  // A parent exposes its immediate child in the diagram; grandchildren live in that child's view.
  await expect(map.locator('[data-workflow-node]')).toHaveCount(1);
  await expect(map).not.toContainText('记录薄膜厚度');
  await link('任务组详情').click();
  await expect(page).toHaveURL(/#groups\/\d+\/details$/);
  const parentDetailsURL = page.url();
  await page.reload();
  await expect(details.getByText('2 / 2 项行动', { exact: true })).toBeVisible();
  await expect(details.getByText('40%', { exact: true })).toBeVisible();
  await expect(details.getByText(goal, { exact: true })).toBeVisible();
  await goalProgress('40%');
  await page.getByRole('button', { name: '已完成', exact: true }).click();
  await expect(page.getByRole('heading', { name: goal })).toHaveCount(0);

  await rootGroup(other, 1, 60);
  await page.getByRole('button', { name: '编辑任务组' }).click();
  await expect(dialog.getByLabel('目标占比')).toHaveValue('60');
  await expect(dialog.getByRole('checkbox', { name: new RegExp(goal) })).toBeChecked();
  await dialog.getByLabel('目标占比').fill('80');
  await save('任务组');
  const otherURL = page.url();
  // Only the 40% bucket is complete. Against 120% allocated, it earns 40 / 120.
  await goalProgress('33.33%');
  await page.reload();
  await goalProgress('33.33%');
  await page.goto(otherURL);
  await actions.getByRole('checkbox', { name: `${other} · 1` }).check();
  await goalProgress('100%');
  await page.getByRole('button', { name: '已完成', exact: true }).click();
  await expect(page.getByRole('heading', { name: goal })).toBeVisible();
  await page.goto(parentDetailsURL);
  await expect(details.getByText('40%', { exact: true })).toBeVisible();
  await expect(details.getByText('折算占比 33.33%', { exact: true })).toBeVisible();
});

test('object management lists all four types and opens their details from the title', async ({
  page,
  request,
}) => {
  const month = '2042-08';
  async function create(kind: string, title: string, fields: object = {}) {
    const response = await request.post('/api/command', {
      data: { op: kind + '.save', data: { title, month, ...fields } },
    });
    expect(response.ok()).toBeTruthy();
    return Number((await response.json()).id);
  }
  const goal = await create('goal', '续借实验仪器', { purpose: '预约下一周的量测时间' });
  const group = await create('group', '准备续借材料', { count: 0, goalIds: [goal] });
  await create('action', '上传仪器使用记录', { groupId: group, month: null, goalIds: [goal] });
  await create('condition', '实验室回复', {
    goalId: goal,
    status: 'waiting',
    result: '实验员周五前回复',
  });
  await page.goto('/#groups');
  const manager = page.getByRole('region', { name: '对象管理', exact: true });
  for (const [type, title] of [
    ['目标', '续借实验仪器'],
    ['任务组', '准备续借材料'],
    ['行动', '上传仪器使用记录'],
    ['等待条件', '实验室回复'],
  ]) {
    await expect(
      manager.getByRole('region', { name: type, exact: true }).getByText(title, { exact: true }),
    ).toBeVisible();
  }
  const filter = manager.getByRole('combobox', { name: '对象类型' });
  await filter.selectOption('condition');
  await expect(manager.getByRole('region', { name: '行动', exact: true })).toHaveCount(0);
  await manager.getByText('实验室回复', { exact: true }).dblclick();
  const conditionDetail = page.getByRole('dialog', { name: '实验室回复' });
  await expect(conditionDetail).toContainText('实验员周五前回复');
  await page.keyboard.press('Escape');
  await expect(conditionDetail).not.toBeVisible();
  await filter.selectOption('all');
  const goalButton = manager.getByRole('button', { name: '查看续借实验仪器详情' });
  await goalButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '续借实验仪器' })).toContainText(
    '预约下一周的量测时间',
  );
  await page.keyboard.press('Escape');
  await manager.getByText('上传仪器使用记录', { exact: true }).dblclick();
  await expect(page.getByRole('dialog', { name: '上传仪器使用记录' })).toBeVisible();
  await page.keyboard.press('Escape');
  await manager.getByText('准备续借材料', { exact: true }).dblclick();
  await expect(page).toHaveURL(new RegExp('#groups/' + group + '/details$'));
  await expect(
    page
      .getByRole('region', { name: '任务组详情', exact: true })
      .getByRole('heading', { name: '准备续借材料' }),
  ).toBeVisible();
});

test('object categories share one row and scroll independently on a crowded board', async ({
  page,
  request,
}) => {
  const month = '2049-11';
  const goal = await request.post('/api/command', {
    data: { op: 'goal.save', data: { title: '完成材料复测', month } },
  });
  await expect(goal).toBeOK();
  const goalId = (await goal.json()).id;
  const group = await request.post('/api/command', {
    data: { op: 'group.save', data: { title: '逐片复测', count: 60, month, goalIds: [goalId] } },
  });
  await expect(group).toBeOK();
  const conditionTitle = '等实验员确认复测时段';
  const condition = await request.post('/api/command', {
    data: {
      op: 'condition.save',
      data: { title: conditionTitle, month, goalId, status: 'waiting' },
    },
  });
  await expect(condition).toBeOK();
  await page.goto('/#groups');
  const board = page.locator('.object-board');
  const columns = board.locator('.object-column');
  const actions = board.getByRole('region', { name: '行动', exact: true });
  const conditions = board.getByRole('region', { name: '等待条件', exact: true });
  const list = actions.getByRole('list');
  await expect(list.getByText('逐片复测 · 60', { exact: true })).toHaveCount(1);
  await expect(columns).toHaveCount(4);
  const boxes = await columns.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top } = node.getBoundingClientRect();
      return { left, right, top };
    }),
  );
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].top).toBeCloseTo(boxes[0].top, 0);
    expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right);
  }
  await expect(conditions.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await list.hover();
  const conditionTop = () => conditions.evaluate((el) => el.getBoundingClientRect().top);
  const before = await conditionTop();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await conditionTop()).toBeCloseTo(before, 0);

  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await expect(conditions.getByRole('heading')).not.toBeInViewport();
  await board.hover();
  await page.mouse.wheel(await board.evaluate((el) => el.scrollWidth), 0);
  await expect(conditions.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await conditions.getByRole('button', { name: `查看${conditionTitle}详情` }).click();
  await expect(page.getByRole('dialog', { name: conditionTitle })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('combobox', { name: '对象类型' }).selectOption('condition');
  await expect(columns).toHaveCount(1);
  expect(await conditions.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(
    0.9 * (await board.evaluate((el) => el.clientWidth)),
  );
  expect(await board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
