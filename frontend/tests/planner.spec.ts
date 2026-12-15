import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

async function createFromMenu(page: Page, kind: '目标' | '任务组' | '行动' | '等待条件') {
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page
    .getByRole('group', { name: '新建类型' })
    .getByRole('button', { name: kind, exact: true })
    .click();
}

async function sendCommand(request: APIRequestContext, op: string, data: object): Promise<number> {
  const response = await request.post('/api/command', { data: { op, data } });
  await expect(response).toBeOK();
  const { id } = await response.json();
  expect(typeof id).toBe('number');
  return id;
}

async function visibleBox(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover({ trial: true });
  const box = await locator.boundingBox();
  if (!box) throw new Error('Expected a visible canvas control');
  return box;
}

// Measure in canvas coordinates so scrolling the view cannot look like moving a card.
function canvasPosition(locator: Locator) {
  return locator.evaluate((card) => {
    const map = card.closest<HTMLElement>('.workflow-map');
    if (!map) throw new Error('Expected a card inside the diagram');
    const bounds = card.getBoundingClientRect();
    const origin = map.getBoundingClientRect();
    const scale = origin.width / map.offsetWidth;
    return {
      x: (bounds.left - origin.left) / scale,
      y: (bounds.top - origin.top) / scale,
    };
  });
}

test('MVP: timeline, 31 actions, multiple goals, editing, conditions, reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const nav = page.getByRole('navigation', { name: '我的规划' });
  await page.goto('/#goals');
  await expect(page.getByRole('button', { name: '创建第一个目标' })).toBeEnabled();
  await expect(page.getByText('尚未设置行动')).toHaveCount(0);
  const newButton = page.getByRole('button', { name: '新建', exact: true });
  await newButton.click();
  await expect(page.getByRole('button', { name: '等待条件', exact: true })).toBeDisabled();
  await newButton.press('Escape');
  await expect(newButton).toHaveAttribute('aria-expanded', 'false');
  const dialog = page.getByRole('dialog');
  async function goal(title: string, month: string) {
    await createFromMenu(page, '目标');
    await dialog.getByLabel('名称', { exact: true }).fill(title);
    await dialog.getByLabel('安排月份').fill(month);
    await dialog.getByLabel('目标目的').fill('把当前行动连接到未来选择');
    await dialog.getByLabel('预计投入（分钟）').fill('120');
    await dialog.getByRole('button', { name: '保存目标', exact: true }).click();
    await expect(dialog).not.toBeVisible();
  }
  await goal('课程准备', '2026-10');
  await goal('未来申请', '2027-01');
  await expect(page.getByTestId('goal-2')).toContainText('尚未设置行动');
  await createFromMenu(page, '任务组');
  await dialog.getByLabel('名称', { exact: true }).fill('挑战题');
  await dialog.getByLabel('安排月份').fill('2026-10');
  await dialog.getByLabel('具体行动数量').fill('30');
  await dialog.getByLabel('课程准备').check();
  await dialog.getByLabel('未来申请').check();
  await dialog.getByRole('button', { name: '保存任务组', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await createFromMenu(page, '行动');
  await dialog.getByLabel('名称', { exact: true }).fill('模拟考试');
  await dialog.getByLabel('安排月份').fill('2026-11');
  await dialog.getByLabel('课程准备').check();
  await dialog.getByRole('button', { name: '保存行动', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await nav.getByRole('button', { name: /时间轴/ }).click();
  await expect(page.locator('.month-grid')).toBeVisible();
  await page.getByLabel('年份').selectOption('2026');
  await expect(
    page
      .locator('.month-tile')
      .filter({ has: page.getByRole('button', { name: '查看 2026-11', exact: true }) })
      .getByRole('button', { name: '模拟考试', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '查看 2026-10', exact: true }).click();
  const group = page.getByTestId('group-1');
  await group.getByRole('button', { name: '挑战题', exact: true }).click();
  const first = page.getByTestId('action-1');
  await first.getByRole('checkbox').check();
  await expect(group).toContainText('1 / 30');

  await nav.getByRole('button', { name: /档案库/ }).click();
  await expect(page.getByTestId('goal-1')).toContainText('1 / 31');
  await expect(page.getByTestId('goal-1')).toContainText('3.33%');
  await expect(page.getByTestId('goal-2')).toContainText('1 / 30');
  await page.getByTestId('goal-2').locator('summary').click();
  await page.getByTestId('goal-2').getByRole('button', { name: '＋ 添加等待条件' }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('等待 GPA 公布');
  await dialog.getByLabel('关联当前准备').selectOption('1');
  await dialog.getByRole('button', { name: '保存等待条件', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await nav.getByRole('button', { name: /时间轴/ }).click();
  await expect(page.locator('.month-grid')).toBeVisible();
  await page.getByLabel('年份').selectOption('2026');
  await page.getByRole('button', { name: '查看 2026-10', exact: true }).click();
  await group.getByRole('button', { name: '挑战题', exact: true }).click();
  await first.getByRole('checkbox').uncheck();
  await expect(group).toContainText('0 / 30');
  for (let i = 1; i <= 30; i++) {
    await page.getByTestId(`action-${i}`).getByRole('checkbox').check();
  }
  await expect(group).toContainText('100%');
  await first.getByRole('button', { name: '编辑行动 挑战题 · 1' }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('第一道挑战题');
  await dialog.getByRole('button', { name: '保存行动', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await group.getByRole('button', { name: '编辑任务组', exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('挑战题集');
  await dialog.getByRole('button', { name: '保存任务组', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await nav.getByRole('button', { name: /档案库/ }).click();
  await expect(page.getByTestId('goal-1')).toContainText('30 / 31');
  await page.getByTestId('goal-2').locator('summary').click();
  await expect(page.getByTestId('condition-1')).toContainText('待确认');
  await expect(page.getByTestId('condition-1')).toContainText('当前准备：课程准备');
  await page.getByRole('button', { name: '编辑目标 课程准备', exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('课程准备修订');
  await dialog.getByLabel('预计投入（分钟）').fill('240');
  await dialog.getByRole('button', { name: '保存目标', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('goal-1')).toContainText('预计投入 240 分钟');
  await page
    .getByTestId('condition-1')
    .getByRole('button', { name: '编辑条件 等待 GPA 公布' })
    .click();
  await dialog.getByLabel('实际条件状态').selectOption('met');
  await dialog.getByLabel('实际结果', { exact: true }).fill('已手动核对成绩');
  await dialog.getByRole('button', { name: '保存等待条件', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await page.reload();
  await expect(page.getByTestId('goal-1')).toContainText('30 / 31');
  await nav.getByRole('button', { name: /时间轴/ }).click();
  await expect(page.locator('.month-grid')).toBeVisible();
  await page.getByLabel('年份').selectOption('2027');
  await page.getByRole('button', { name: '查看 2027-01', exact: true }).click();
  await expect(page.locator('.month-detail')).toContainText('未来申请');
  await expect(page.locator('.month-detail')).toContainText('条件已满足');
  await expect(page.locator('.month-detail')).toContainText('已手动核对成绩');
  expect(errors).toEqual([]);
  await page.getByRole('button', { name: '年度', exact: true }).click();
  await page.getByLabel('年份').selectOption('2026');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: '../build/mvp-desktop.png', fullPage: true });
});

test('mobile layout and error recovery', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/state', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"读取失败"}' }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('读取失败');
  await page.unroute('**/api/state');
  await page.getByRole('button', { name: '重新读取', exact: true }).click();
  await expect(page.getByRole('alert')).not.toBeVisible();
  await expect(page.getByRole('button', { name: '新建', exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
  await createFromMenu(page, '目标');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称', { exact: true }).fill('失败后可重试');
  await dialog.getByLabel('安排月份').fill('2026-10');
  await page.route('**/api/command', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"校验失败"}' }),
  );
  await dialog.getByRole('button', { name: '保存目标', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('校验失败');
  await expect(dialog.getByLabel('名称', { exact: true })).toHaveValue('失败后可重试');
  await page.unroute('**/api/command');
  await dialog.getByRole('button', { name: '保存目标', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const nav = page.getByRole('navigation', { name: '我的规划' });
  await nav.getByRole('button', { name: /档案库/ }).click();
  await expect(page.locator('.goal-card').filter({ hasText: '失败后可重试' })).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: '../build/mvp-mobile.png', fullPage: true });
  for (const name of ['因果流', '关系图', '时间轴', '档案库', '规划账本']) {
    const entry = nav.getByRole('button', { name: new RegExp(name) });
    await entry.click();
    await expect(entry).toHaveAttribute('aria-current', 'page');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
});

test('month navigation crosses years and preserves the selected month in the year picker', async ({
  page,
}) => {
  await page.goto('/#timeline');
  await expect(page.getByText('MP', { exact: true })).toBeVisible();
  await expect(page.locator('.desk-brand')).toContainText('My Path');

  const yearPicker = page.getByLabel('年份', { exact: true });
  const year = Number(await yearPicker.inputValue());
  await page.getByRole('button', { name: '下一年', exact: true }).click();
  await expect(yearPicker).toHaveValue(String(year + 1));
  await page.getByRole('button', { name: '下一年', exact: true }).click();
  const december = page.getByRole('button', { name: `查看 ${year + 2}-12`, exact: true });
  await expect(december.getByText('无', { exact: true })).toBeVisible();
  await december.click();
  const monthPicker = page.getByLabel('月份', { exact: true });
  await expect(page.locator('.month-detail').getByText('无', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '下个月' }).click();
  await expect(yearPicker).toHaveValue(String(year + 3));
  await expect(monthPicker).toHaveValue('01');
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(yearPicker).toHaveValue(String(year + 2));
  await expect(monthPicker).toHaveValue('12');
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(monthPicker).toHaveValue('11');
  await yearPicker.selectOption(String(year));
  await expect(monthPicker).toHaveValue('11');
  await yearPicker.selectOption(String(year - 1));
  await expect(monthPicker).toHaveValue('11');
});

test('goal filters and workflow reflect saved action links and preparation conditions', async ({
  page,
  request,
}) => {
  const save = (op: string, data: object) => sendCommand(request, op, data);
  const prep = await save('goal.save', { title: '实验预备', month: '2041-03' });
  const target = await save('goal.save', { title: '项目答辩', month: '2042-01' });
  const emptyGoal = await save('goal.save', { title: '暑期计划', month: '2042-07' });
  // The initial group action stays unlinked. Only the additional action should connect to prep.
  const group = await save('group.save', {
    title: '准备材料',
    month: '2041-01',
    count: 1,
    goalIds: [],
  });
  const grouped = await save('action.save', {
    title: '整理实验记录',
    groupId: group,
    goalIds: [prep],
  });
  const action = await save('action.save', {
    title: '复核实验数据',
    month: '2041-02',
    goalIds: [prep],
  });
  const isolated = await save('action.save', {
    title: '独立阅读',
    month: '2041-02',
    goalIds: [],
  });
  const noPrep = await save('condition.save', {
    title: '报名条件',
    goalId: target,
    month: '2041-12',
    status: 'met',
  });
  await save('action.complete', { id: grouped, done: true });
  await save('action.complete', { id: action, done: true });

  await page.goto('/');
  await createFromMenu(page, '等待条件');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称', { exact: true }).fill('导师确认');
  await dialog.getByLabel('安排月份').fill('2041-12');
  await dialog.getByLabel('用于目标').selectOption(String(target));
  await dialog.getByLabel('关联当前准备').selectOption(String(prep));
  await dialog.getByRole('button', { name: '保存等待条件' }).click();
  await expect(dialog).not.toBeVisible();
  const nav = page.getByRole('navigation', { name: '我的规划' });
  const goTo = (name: string) => page.getByRole('button', { name, exact: true });
  const archiveTab = nav.getByRole('button', { name: /档案库/ });
  await archiveTab.click();
  await expect(archiveTab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('时间轴视图')).toHaveCount(0);
  const prepCard = page.getByTestId(`goal-${prep}`);
  const targetCard = page.getByTestId(`goal-${target}`);
  const emptyCard = page.getByTestId(`goal-${emptyGoal}`);
  await expect(prepCard).toBeVisible();
  await expect(targetCard).toBeVisible();
  await goTo('已完成').click();
  await expect(prepCard).toBeVisible();
  await expect(targetCard).toHaveCount(0);
  await expect(emptyCard).toHaveCount(0);
  await goTo('未完成').click();
  await expect(prepCard).toHaveCount(0);
  await expect(targetCard).toBeVisible();
  await expect(emptyCard).toBeVisible();
  await goTo('全部').click();
  await page.getByLabel('目标年份').selectOption('2042');
  await expect(prepCard).toHaveCount(0);
  await expect(targetCard).toBeVisible();
  await expect(emptyCard).toBeVisible();
  // A condition-only goal moves to completed when its actual result is confirmed.
  await targetCard.locator('summary').click();
  await targetCard.getByRole('button', { name: '编辑条件 导师确认' }).click();
  await dialog.getByLabel('实际条件状态').selectOption('met');
  await dialog.getByRole('button', { name: '保存等待条件' }).click();
  await expect(dialog).not.toBeVisible();
  await goTo('已完成').click();
  await expect(targetCard).toBeVisible();
  await expect(prepCard).toHaveCount(0);
  await expect(emptyCard).toHaveCount(0);
  await page.getByLabel('目标年份').selectOption('all');
  await expect(prepCard).toBeVisible();

  const diagramTab = nav.getByRole('button', { name: /关系图/ });
  await diagramTab.click();
  await expect(diagramTab).toHaveAttribute('aria-current', 'page');
  const flow = page.getByRole('region', { name: '规划工作流' });
  const prepNode = `goal-${prep}`;
  const targetNode = `goal-${target}`;
  const groupNode = `group-${group}`;
  const groupedNode = `action-${grouped}`;
  const actionNode = `action-${action}`;
  const node = (key: string) => flow.locator(`[data-workflow-node="${key}"]`);
  const edge = (from: string, to: string) =>
    flow.locator(`[role="img"][data-from="${from}"][data-to="${to}"]`);
  await expect(node(groupNode)).toContainText('准备材料');
  await expect(node(groupedNode)).toHaveCount(0);
  await expect(node(`action-${isolated}`)).toContainText('独立阅读');
  await expect(node(`goal-${emptyGoal}`)).toContainText('暑期计划');
  await expect(edge(groupNode, groupedNode)).toHaveCount(0);
  await expect(flow.locator(`[role="img"][data-from="${groupNode}"]`)).toHaveCount(1);
  await expect(edge(groupedNode, prepNode)).toHaveCount(0);
  await expect(edge(groupNode, prepNode)).toHaveAccessibleName(/组内 1 项行动计入目标进度/);
  await expect(edge(actionNode, prepNode)).toHaveCount(1);
  const condition = flow
    .locator('[data-workflow-node^="condition-"]')
    .filter({ hasText: '导师确认' });
  await expect(condition).toHaveCount(1);
  const conditionKey = await condition.getAttribute('data-workflow-node');
  if (!conditionKey) throw new Error('等待条件缺少图示节点');
  await expect(edge(prepNode, conditionKey)).toHaveCount(1);
  await expect(edge(conditionKey, targetNode)).toHaveCount(1);
  await expect(node(`condition-${noPrep}`)).toContainText('报名条件');
  await expect(edge(`condition-${noPrep}`, targetNode)).toHaveCount(1);
  await expect(flow.locator(`[role="img"][data-to="condition-${noPrep}"]`)).toHaveCount(0);
  await expect(edge(actionNode, targetNode)).toHaveCount(0);
  const horizontalPositions: number[] = [];
  for (const key of [groupNode, actionNode, prepNode, conditionKey, targetNode]) {
    horizontalPositions.push(await node(key).evaluate((el) => el.getBoundingClientRect().left));
  }
  expect([...horizontalPositions].sort((a, b) => a - b)).toEqual(horizontalPositions);
  expect(new Set(horizontalPositions).size).toBe(horizontalPositions.length);
  await condition.click();
  const details = flow.getByRole('region', { name: '选中节点详情' });
  await expect(details).toContainText('导师确认');
  await expect(details).toContainText('条件已满足');
});

test('overview folds 15 nested actions into one group and distinguishes click and double-click', async ({
  page,
  request,
}) => {
  const month = '2046-05';
  const firstGoal = await sendCommand(request, 'goal.save', { title: '研究准备', month });
  const childGoal = await sendCommand(request, 'goal.save', { title: '子组汇报', month });
  const groupId = await sendCommand(request, 'group.save', {
    title: '十五项研究计划',
    month,
    count: 14,
    weightPercent: 100,
    goalIds: [firstGoal],
  });
  const childId = await sendCommand(request, 'group.save', {
    title: '论文核查',
    parentId: groupId,
    month: '2046-06',
    count: 1,
    goalIds: [firstGoal, childGoal],
  });
  const empty = await sendCommand(request, 'group.save', {
    title: '等待分配行动',
    month,
    count: 0,
    weightPercent: 10,
    goalIds: [childGoal],
  });
  await page.goto('/#workflow');
  const graph = page.getByRole('region', { name: '规划工作流' });
  const group = graph.locator(`[data-workflow-node="group-${groupId}"]`);
  const childSelector = `[data-workflow-node="group-${childId}"]`;
  await expect(group).toHaveCount(1);
  await expect(graph.locator(childSelector)).toHaveCount(0);
  await expect(
    graph.locator('[data-workflow-node^="action-"]').filter({ hasText: /十五项研究计划|论文核查/ }),
  ).toHaveCount(0);
  const contribution = (goalId: number) =>
    graph.locator(`[data-from="group-${groupId}"][data-to="goal-${goalId}"]`);
  await expect(contribution(firstGoal)).toHaveAccessibleName(/组内 15 项行动计入目标进度/);
  await expect(contribution(childGoal)).toHaveAccessibleName(/组内 1 项行动计入目标进度/);
  await expect(
    graph.locator(`[data-from="group-${empty}"][data-to="goal-${childGoal}"]`),
  ).toHaveAccessibleName(/已关联目标/);
  const beforeDrag = await canvasPosition(group);
  const box = await visibleBox(group);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 28, { steps: 4 });
  await page.mouse.up();
  expect((await canvasPosition(group)).y).toBeGreaterThan(beforeDrag.y);
  await expect(page).toHaveURL(/#workflow$/);
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(page).toHaveURL(/#workflow$/);
  await expect(
    graph.locator('[data-workflow-node^="action-"]').filter({ hasText: /十五项研究计划 · \d/ }),
  ).toHaveCount(14);
  await graph.locator(childSelector).click({ button: 'right' });
  await graph.getByRole('button', { name: '展开任务组', exact: true }).click();
  await expect(
    graph.locator('[data-workflow-node^="action-"]').filter({ hasText: '论文核查 · 1' }),
  ).toHaveCount(1);
  await group.click();
  await expect(graph.locator(childSelector)).toHaveCount(0);
  await group.dblclick();
  await expect(page).toHaveURL(new RegExp(`#groups/${groupId}/details$`));
});

test('move a card across months, follow its edge, resize, reload and reset the canvas', async ({
  page,
  request,
}) => {
  const goal = await sendCommand(request, 'goal.save', { title: '拖动测试目标', month: '1900-02' });
  const action = await sendCommand(request, 'action.save', {
    title: '拖动测试行动',
    month: '1900-01',
    goalIds: [goal],
  });
  await page.goto('/#workflow');
  const graph = page.getByRole('region', { name: '规划工作流' });
  const card = graph.locator(`[data-workflow-node="action-${action}"]`);
  const target = graph.locator(`[data-workflow-node="goal-${goal}"]`);
  const path = graph.locator(`[data-from="action-${action}"][data-to="goal-${goal}"] path`);
  const frame = graph.locator('.workflow-frame');
  const reset = graph.getByRole('button', { name: '恢复', exact: true });
  await expect(card).toContainText('1900-01');
  const origin = await canvasPosition(card);
  const february = await canvasPosition(target);
  expect(february.x).toBeGreaterThan(origin.x);
  const originalPath = await path.getAttribute('d');
  const baseSize = await visibleBox(frame);
  const cardBox = await visibleBox(card);
  const start = { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + february.x - origin.x + 10, start.y + 75, { steps: 12 });
  await expect.poll(() => path.getAttribute('d')).not.toBe(originalPath);
  await page.mouse.up();
  const moved = await canvasPosition(card);
  expect(moved.x).toBeGreaterThanOrEqual(february.x);
  expect(moved.y).toBeGreaterThan(origin.y);
  await expect(card).toContainText('1900-01');
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  const handle = await visibleBox(graph.getByRole('button', { name: '调整画布大小' }));
  const corner = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x - 100, corner.y - 50, { steps: 6 });
  await page.mouse.up();
  const resized = await visibleBox(frame);
  expect(resized.width).toBeLessThan(baseSize.width);
  expect(resized.height).toBeLessThan(baseSize.height);

  await page.reload();
  await expect(card).toBeVisible();
  expect(await canvasPosition(card)).toEqual(origin);
  const restoredSize = await visibleBox(frame);
  expect(restoredSize.width).toBeCloseTo(resized.width);
  expect(restoredSize.height).toBeCloseTo(resized.height);
  const state = await request.get('/api/state');
  await expect(state).toBeOK();
  expect(await state.json()).toMatchObject({
    actions: expect.arrayContaining([
      expect.objectContaining({ id: action, scheduledMonth: '1900-01' }),
    ]),
    links: expect.arrayContaining([{ actionId: action, goalId: goal }]),
  });
  await card.press('ArrowDown');
  await reset.click();
  await expect.poll(() => canvasPosition(card)).toEqual(origin);
  await expect(path).toHaveAttribute('d', originalPath ?? '');
  expect((await visibleBox(frame)).width).toBeCloseTo(resized.width);
  await graph.getByRole('button', { name: '默认尺寸' }).click();
  const defaultSize = await visibleBox(frame);
  expect(defaultSize.width).toBeCloseTo(baseSize.width);
  expect(defaultSize.height).toBeCloseTo(baseSize.height);
});

test.describe('narrow touch canvas', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a finger can move an isolated action without stretching the page', async ({
    page,
    request,
  }) => {
    const id = await sendCommand(request, 'action.save', {
      title: '触屏可移动的行动',
      month: '1900-01',
      goalIds: [],
    });
    await page.goto('/#workflow');
    const card = page.locator(`[data-workflow-node="action-${id}"]`);
    const start = await canvasPosition(card);
    const box = await visibleBox(card);
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const offset of [10, 30, 50]) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + offset, y: y + offset }],
      });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    const moved = await canvasPosition(card);
    expect(moved.x).toBeGreaterThan(start.x + 25);
    expect(moved.y).toBeGreaterThan(start.y + 25);
    await card.tap();
    await expect(page.getByRole('region', { name: '选中节点详情' })).toContainText(
      '触屏可移动的行动',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
});

test.describe('homepage actions', () => {
  test.use({ timezoneId: 'Asia/Hong_Kong' });

  test('check an inherited monthly action and record daily progress across local midnight', async ({
    page,
    request,
  }) => {
    const month = '2034-04';
    const save = (op: string, data: object) => sendCommand(request, op, data);
    const prep = await save('goal.save', { title: '四月校园计划', month });
    const second = await save('goal.save', { title: '养成阅读习惯', month });
    const group = await save('group.save', { title: '校园任务', month, count: 1, goalIds: [prep] });
    const regular = await save('action.save', {
      title: '完成四月测验',
      groupId: group,
      goalIds: [prep],
    });
    const next = await save('action.save', { title: '下月测验', month: '2034-05', goalIds: [] });
    // 23:50 on April 11 in Hong Kong, ten minutes before the day's counter resets.
    await page.clock.setFixedTime(new Date('2034-04-11T15:50:00Z'));
    await page.goto('/#timeline');
    const focus = page.getByRole('region', { name: '本月行动' });
    const ordinary = focus.getByTestId(`focus-action-${regular}`);
    await expect(ordinary).toHaveCount(0);
    await focus.getByRole('button', { name: '校园任务', exact: true }).click();
    await expect(ordinary.getByRole('checkbox')).toBeVisible();
    await expect(focus.getByTestId(`focus-action-${next}`)).toHaveCount(0);
    await ordinary.getByRole('checkbox').check();
    const checkGoal = async (id: number, text: string) => {
      const response = await request.get('/api/state');
      const data = await response.json();
      const found = data.goals.find((g: { id: number }) => g.id === id);
      expect(`${found.completed} / ${found.total}`).toBe(text);
    };
    await checkGoal(prep, '1 / 2');

    await focus.getByRole('button', { name: '添加本月行动' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('安排月份')).toHaveValue(month);
    await dialog.getByLabel('名称', { exact: true }).fill('课外阅读');
    await dialog.getByLabel('记录方式').selectOption('cumulative');
    await dialog.getByLabel('累计目标').fill('40');
    await dialog.getByLabel('单位').fill('页');
    await dialog.getByLabel('四月校园计划').check();
    await dialog.getByLabel('养成阅读习惯').check();
    await dialog.getByRole('button', { name: '保存行动', exact: true }).click();
    await expect(dialog).not.toBeVisible();

    const reading = focus.locator('[data-testid^="focus-action-"]').filter({ hasText: '课外阅读' });
    const add = async (amount: number) => {
      await reading.getByRole('button', { name: '记进度', exact: true }).click();
      await reading.getByLabel('本次新增量').fill(String(amount));
      await reading.getByRole('button', { name: '保存记录', exact: true }).click();
    };
    await add(12);
    await expect(reading).toContainText('今日 +12 页');
    await expect(reading).toContainText('累计 12/40 页');

    // 00:05 on April 12, but the UTC date is still April 11.
    await page.clock.setFixedTime(new Date('2034-04-11T16:05:00Z'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(reading).toContainText('今日 +0 页');
    await expect(reading).toContainText('累计 12/40 页');
    // Simulate a lost response after the real server has already stored the entry.
    await page.route(
      '**/api/command',
      async (route) => {
        await expect(await route.fetch()).toBeOK();
        await route.abort('connectionreset');
      },
      { times: 1 },
    );
    await add(2);
    await expect(reading.getByRole('alert')).toBeVisible();
    await expect(reading.getByLabel('本次新增量')).toHaveValue('2');
    await reading.getByRole('button', { name: '保存记录', exact: true }).click();
    await expect(reading).toContainText('今日 +2 页');
    await add(6);
    await expect(reading).toContainText('今日 +8 页');
    await expect(reading).toContainText('累计 20/40 页');
    await checkGoal(prep, '1 / 3');
    await checkGoal(second, '0 / 1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    await add(21);
    await checkGoal(prep, '2 / 3');
    await checkGoal(second, '1 / 1');
    await page.reload();
    await focus.locator('summary').filter({ hasText: '已完成' }).click();
    await focus
      .locator('.focus-completed')
      .getByRole('button', { name: '校园任务', exact: true })
      .click();
    await expect(ordinary.getByRole('checkbox')).toBeChecked();
    await expect(reading).toContainText('累计 41/40 页');
    await expect(reading).toContainText('今日 +29 页');
    await reading.locator('summary').filter({ hasText: '今日记录' }).click();
    const records = reading.getByRole('listitem');
    await expect(records).toHaveCount(3);
    await records.filter({ hasText: '+21 页' }).getByRole('button', { name: '修改' }).click();
    await reading.getByLabel('本次新增量').fill('1');
    await reading.getByRole('button', { name: '保存记录', exact: true }).click();
    await expect(reading.getByRole('button', { name: '记进度', exact: true })).toBeVisible();
    await expect(reading).toContainText('今日 +9 页');
    await expect(reading).toContainText('累计 21/40 页');
    await checkGoal(second, '0 / 1');
    await checkGoal(prep, '1 / 3');
  });
});
