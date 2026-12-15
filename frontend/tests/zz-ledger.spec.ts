import { expect, test, type APIRequestContext } from '@playwright/test';

async function save(request: APIRequestContext, op: string, data: object): Promise<number> {
  const response = await request.post('/api/command', { data: { op, data } });
  expect(response.ok()).toBeTruthy();
  return Number((await response.json()).id);
}

test('ledger mode enforces single-row objects, press-hold delta preview, and workflow round-trip', async ({
  page,
  request,
}) => {
  const month = '2039-04';
  const prepGoal = await save(request, 'goal.save', { title: '科研基础准备', month });
  const futureGoal = await save(request, 'goal.save', { title: '秋季交流申请', month: '2039-09' });
  const group = await save(request, 'group.save', {
    title: '实验阶段任务',
    month,
    count: 0,
    weightPercent: 60,
    goalIds: [prepGoal],
  });
  const sharedAction = await save(request, 'action.save', {
    title: '完成核心综述',
    groupId: group,
    goalIds: [prepGoal, futureGoal],
  });
  const directAction = await save(request, 'action.save', {
    title: '整理实验数据',
    month,
    goalIds: [prepGoal],
  });
  const unlinkedAction = await save(request, 'action.save', {
    title: '归档个人笔记',
    month,
    goalIds: [],
  });
  const condition = await save(request, 'condition.save', {
    title: '外方导师复核',
    month,
    goalId: futureGoal,
    preparationGoalId: prepGoal,
    status: 'waiting',
  });
  // Complete grouped action so directAction will push prepGoal from 60% to 100%
  await save(request, 'action.complete', { id: sharedAction, done: true });

  await page.goto('/#ledger');
  const ledger = page.getByRole('region', { name: '规划账本' });
  await expect(ledger).toBeVisible();

  await ledger.getByLabel('年份', { exact: true }).selectOption('2039');
  await ledger
    .getByRole('group', { name: '月份筛选尺' })
    .getByRole('button', { name: /2039-04/ })
    .click();

  // Single-row rule: unlinked action stays visible, group & condition appear once
  await expect(ledger.getByTestId(`ledger-group-${group}`)).toHaveCount(1);
  await expect(ledger.getByTestId(`ledger-action-${directAction}`)).toHaveCount(1);
  await expect(ledger.getByTestId(`ledger-action-${unlinkedAction}`)).toHaveCount(1);
  await expect(ledger.getByTestId(`ledger-condition-${condition}`)).toContainText('待确认');

  // Expanding group reveals multi-goal action once
  await ledger
    .getByTestId(`ledger-group-${group}`)
    .getByRole('button', { name: '展开任务组' })
    .click();
  await expect(ledger.getByTestId(`ledger-action-${sharedAction}`)).toHaveCount(1);

  // Press-and-hold checkbox shows exact 60% -> 100% delta preview while condition stays locked
  const directRow = ledger.getByTestId(`ledger-action-${directAction}`);
  const checkbox = directRow.getByRole('checkbox', { name: '整理实验数据' });
  const box = await checkbox.boundingBox();
  if (!box) throw new Error('Missing ledger checkbox');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(260);
  const delta = directRow.locator('.ledger-delta');
  await expect(delta).toBeVisible();
  await expect(delta).toContainText('60% → 100%');
  await expect(delta).toContainText('外方导师复核 · 待确认');
  await page.mouse.up();
  // Release after hold must cancel preview without toggling completion
  await expect(delta).toHaveCount(0);
  await expect(checkbox).not.toBeChecked();

  // Quick click commits completion
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(ledger.getByTestId(`ledger-condition-${condition}`)).toContainText('待确认');

  // Same-ID jump to Workflow and back to Ledger
  await directRow.getByRole('button', { name: '在图示中查看整理实验数据' }).click({ force: true });
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.getByRole('region', { name: '选中节点详情' })).toContainText('整理实验数据');
  await page.getByRole('button', { name: /返回账本/ }).click();
  await expect(page).toHaveURL(/#ledger$/);
  await expect(ledger.getByTestId(`ledger-action-${directAction}`)).toBeVisible();

  await page.screenshot({ path: '../build/ledger-desktop.png', fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.screenshot({ path: '../build/ledger-dark.png', fullPage: true });
  await page.getByRole('button', { name: '图示', exact: true }).click();
  await expect(page.getByRole('region', { name: '规划工作流' })).toBeVisible();
  await page.screenshot({ path: '../build/workflow-dark.png', fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await page.screenshot({ path: '../build/workflow-desktop.png', fullPage: true });
  await page.getByRole('button', { name: '规划账本', exact: true }).click();
  await expect(ledger).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: '../build/ledger-mobile.png', fullPage: true });
});
