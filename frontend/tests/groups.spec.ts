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
    await nav.getByRole('button', { name: /档案库/ }).click();
    await page.getByRole('link', { name: '对象管理', exact: true }).click();
    await expect(page).toHaveURL(/#groups$/);
    await manager
      .getByRole('navigation', { name: '对象类型' })
      .getByRole('link', { name: '任务组', exact: true })
      .click();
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
    await nav.getByRole('button', { name: /档案库/ }).click();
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
  await expect(dialog.getByLabel('安排月份')).toHaveValue(month);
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
  await expect(dialog.getByLabel('安排月份')).toHaveValue('');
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

test('category pages show one object type and conditions open their owning goal', async ({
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
  const preparation = await create('goal', '查清仪器使用时段');
  const group = await create('group', '准备续借材料', { count: 0, goalIds: [goal] });
  await create('action', '上传仪器使用记录', {
    groupId: group,
    month: null,
    goalIds: [preparation],
  });
  await create('condition', '实验室回复', {
    goalId: goal,
    preparationGoalId: preparation,
    status: 'waiting',
    result: '实验员周五前回复',
  });
  await page.goto('/#groups');
  const manager = page.getByRole('region', { name: '对象管理', exact: true });
  const categories = manager.getByRole('navigation', { name: '对象类型' });
  const category = (name: string) => categories.getByRole('link', { name, exact: true });
  await expect(categories.getByRole('link')).toHaveCount(4);
  await expect(category('目标')).toHaveAttribute('aria-current', 'page');
  for (const [type, title] of [
    ['目标', '续借实验仪器'],
    ['任务组', '准备续借材料'],
    ['行动', '上传仪器使用记录'],
    ['等待条件', '实验室回复'],
  ]) {
    await category(type).click();
    await expect(category(type)).toHaveAttribute('aria-current', 'page');
    await expect(manager.getByRole('region')).toHaveCount(1);
    await expect(
      manager.getByRole('region', { name: type, exact: true }).getByText(title, { exact: true }),
    ).toBeVisible();
  }
  const conditionRow = manager.getByRole('listitem').filter({ hasText: '实验室回复' });
  await expect(conditionRow.getByText('对应目标：续借实验仪器', { exact: true })).toBeVisible();
  await expect(conditionRow).not.toContainText('查清仪器使用时段');
  await conditionRow.getByText('实验室回复', { exact: true }).dblclick();
  const ownerDetail = page.getByRole('dialog', { name: '续借实验仪器', exact: true });
  await expect(ownerDetail).toContainText('预约下一周的量测时间');
  await ownerDetail.press('Escape');
  await expect(category('等待条件')).toHaveAttribute('aria-current', 'page');
  await conditionRow.getByRole('button', { name: /条件详情/ }).click();
  const conditionDetail = page.getByRole('dialog', { name: '实验室回复' });
  await expect(conditionDetail).toContainText('实验员周五前回复');
  await conditionDetail.getByRole('button', { name: '编辑', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑等待条件', exact: true });
  await expect(editor.getByLabel('实际结果')).toHaveValue('实验员周五前回复');
  await expect(editor.getByLabel('用于目标')).toHaveValue(String(goal));
  await expect(editor.getByLabel('关联当前准备')).toHaveValue(String(preparation));
  await editor.press('Escape');
  await conditionDetail.press('Escape');
  await expect(conditionDetail).not.toBeVisible();
  await category('目标').click();
  const goalButton = manager.getByRole('button', { name: '查看续借实验仪器详情' });
  await goalButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '续借实验仪器' })).toContainText(
    '预约下一周的量测时间',
  );
  await page.keyboard.press('Escape');
  await category('行动').click();
  await manager.getByText('上传仪器使用记录', { exact: true }).dblclick();
  const actionDetail = page.getByRole('dialog', { name: '上传仪器使用记录' });
  await actionDetail.getByRole('button', { name: '编辑', exact: true }).click();
  const actionEditor = page.getByRole('dialog', { name: '编辑行动' });
  await expect(actionEditor.getByLabel('安排月份')).toHaveValue('');
  await expect(actionEditor.getByLabel('所属任务组')).toHaveValue(String(group));
  await expect(actionEditor.getByRole('checkbox', { name: /查清仪器使用时段/ })).toBeChecked();
  await expect(actionEditor.getByRole('checkbox', { name: /续借实验仪器/ })).not.toBeChecked();
  await actionEditor.press('Escape');
  await expect(actionDetail.getByRole('button', { name: '编辑', exact: true })).toBeFocused();
  await actionDetail.press('Escape');
  await category('任务组').click();
  await manager.getByText('准备续借材料', { exact: true }).dblclick();
  await expect(page).toHaveURL(new RegExp('#groups/' + group + '/details$'));
  await expect(
    page
      .getByRole('region', { name: '任务组详情', exact: true })
      .getByRole('heading', { name: '准备续借材料' }),
  ).toBeVisible();
});

test('category navigation supports deep links, narrow screens and browser history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#groups/condition');
  const manager = page.getByRole('region', { name: '对象管理', exact: true });
  const types = manager.getByRole('navigation', { name: '对象类型' });
  const waiting = types.getByRole('link', { name: '等待条件', exact: true });
  await expect(waiting).toHaveAttribute('aria-current', 'page');
  const tops = await types
    .getByRole('link')
    .evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().top));
  expect(tops).toHaveLength(4);
  for (const top of tops) expect(top).toBeCloseTo(tops[0], 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  const action = types.getByRole('link', { name: '行动', exact: true });
  await action.press('Enter');
  await expect(page).toHaveURL(/#groups\/action$/);
  await page.reload();
  await expect(action).toHaveAttribute('aria-current', 'page');
  await expect(manager.getByRole('button', { name: '新建行动', exact: true })).toBeVisible();
  await expect(manager.getByRole('region', { name: '等待条件', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(waiting).toHaveAttribute('aria-current', 'page');
  await expect(manager.getByRole('region', { name: '等待条件', exact: true })).toBeVisible();
});

test('English category links fit a 320px screen and explain the first waiting condition', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json: {
        goals: [],
        groups: [],
        actions: [],
        conditions: [],
        entries: [],
        links: [],
        dependencies: [],
      },
    }),
  );
  await page.goto('/#groups/condition');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('radio', { name: 'English' }).check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  const links = page.getByRole('navigation', { name: 'Object type' }).getByRole('link');
  await expect(links).toHaveCount(4);
  for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(
    page.getByRole('button', { name: 'New waiting condition', exact: true }),
  ).toBeDisabled();
  await expect(
    page
      .getByRole('region', { name: 'Waiting condition', exact: true })
      .getByText('Create a goal before adding a waiting condition.'),
  ).toBeVisible();
});
