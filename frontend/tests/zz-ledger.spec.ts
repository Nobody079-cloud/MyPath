import { expect, test, type APIRequestContext } from '@playwright/test';

async function save(request: APIRequestContext, op: string, data: object): Promise<number> {
  const response = await request.post('/api/command', { data: { op, data } });
  expect(response.ok()).toBeTruthy();
  return Number((await response.json()).id);
}

test('archival folder tabs deliver ledger, causal flow, workflow, timeline, archive, dark mode, and mobile', async ({
  page,
  request,
}) => {
  const month = '2039-04';
  const prepGoal = await save(request, 'goal.save', { title: '科研基础准备', month });
  const futureGoal = await save(request, 'goal.save', { title: '秋季交流申请', month: '2039-09' });
  const habitGoal = await save(request, 'goal.save', { title: '每日文献精读', month });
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
  const readingAction = await save(request, 'action.save', {
    title: '文献精读页数',
    month,
    goalIds: [habitGoal],
    targetAmount: 60,
    unit: '页',
  });
  await save(request, 'action.log', {
    actionId: readingAction,
    date: '2039-04-08',
    amount: 36,
    requestKey: 'ledger-seed-reading-1',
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
  await save(request, 'action.complete', { id: sharedAction, done: true });

  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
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
  await page.screenshot({ path: '../build/dossier-ledger-preview.png', fullPage: true });
  await page.mouse.up();
  await expect(delta).toHaveCount(0);
  await expect(checkbox).not.toBeChecked();

  // Quick click commits completion
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(ledger.getByTestId(`ledger-condition-${condition}`)).toContainText('待确认');
  await page.screenshot({ path: '../build/dossier-ledger-light.png', fullPage: true });

  // Switch to Tab 02: Causal Flow
  const nav = page.getByRole('navigation', { name: '我的规划' });
  await nav.getByRole('button', { name: /因果流/ }).click();
  const flow = page.getByRole('region', { name: '因果流' });
  await expect(flow).toBeVisible();
  await expect(flow.locator('svg.causal-svg path.causal-edge').first()).toBeVisible();
  await page.screenshot({ path: '../build/dossier-flow-light.png', fullPage: true });

  // Quick Dark Mode toggle right on desk chrome
  await page.getByRole('button', { name: '切换深色' }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.screenshot({ path: '../build/dossier-flow-dark.png', fullPage: true });

  await nav.getByRole('button', { name: /规划账本/ }).click();
  await expect(ledger).toBeVisible();
  await page.screenshot({ path: '../build/dossier-ledger-dark.png', fullPage: true });

  // Same-ID jump to Workflow (Tab 03) and back to Ledger
  await directRow.getByRole('button', { name: '在图示中查看整理实验数据' }).click({ force: true });
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.getByRole('region', { name: '选中节点详情' })).toContainText('整理实验数据');
  await page.screenshot({ path: '../build/dossier-workflow-dark.png', fullPage: true });
  await page.getByRole('button', { name: '切换浅色' }).click();
  await page.screenshot({ path: '../build/dossier-workflow-light.png', fullPage: true });
  await page.getByRole('button', { name: /返回账本/ }).click();
  await expect(page).toHaveURL(/#ledger$/);

  // Switch to Tab 04: Timeline & Tab 05: Archive
  await nav.getByRole('button', { name: /时间轴/ }).click();
  await expect(page.locator('.month-grid')).toBeVisible();
  await page.screenshot({ path: '../build/dossier-timeline-light.png', fullPage: true });

  await nav.getByRole('button', { name: /档案库/ }).click();
  await expect(page.getByRole('group', { name: '目标状态' })).toBeVisible();
  await page.screenshot({ path: '../build/dossier-archive-light.png', fullPage: true });

  // Mobile 390px verification
  await nav.getByRole('button', { name: /规划账本/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: '../build/dossier-mobile-light.png', fullPage: true });
  await page.getByRole('button', { name: '切换深色' }).click();
  await page.screenshot({ path: '../build/dossier-mobile-dark.png', fullPage: true });

  // Widescreen proportion & container-query verification (1780px MacBook Pro & 2560px monitor)
  await page.getByRole('button', { name: '切换浅色' }).click();
  await page.setViewportSize({ width: 1780, height: 1100 });
  const sheet = page.locator('.folder-sheet');
  const sheet1780 = await sheet.boundingBox();
  if (!sheet1780) throw new Error('Missing folder sheet');
  expect(sheet1780.width / 1780).toBeGreaterThan(0.89);

  // Switching across all 5 archival tabs must keep the main sheet frame size and position invariant
  for (const label of ['因果流', '关系图', '时间轴', '档案库', '规划账本']) {
    await nav.getByRole('button', { name: new RegExp(label) }).click();
    const current = await sheet.boundingBox();
    if (!current) throw new Error(`Missing sheet on tab ${label}`);
    expect(current.x).toBeCloseTo(sheet1780.x, 1);
    expect(current.y).toBeCloseTo(sheet1780.y, 1);
    expect(current.width).toBeCloseTo(sheet1780.width, 1);
    expect(current.height).toBeCloseTo(sheet1780.height, 1);
  }
  await page.screenshot({ path: '../build/dossier-1780-filled-light.png' });

  // Verify compact centered empty month state at 1780x1100 (no giant blank void)
  await ledger
    .getByRole('group', { name: '月份筛选尺' })
    .getByRole('button', { name: /2039-12/ })
    .click();
  await expect(ledger.locator('.ledger-empty-stage')).toBeVisible();
  await expect(ledger.getByRole('button', { name: '查看全年', exact: true })).toBeVisible();
  await page.screenshot({ path: '../build/dossier-1780-empty-light.png' });

  // Switch back to populated month for 1780 dark & 2560 ultrawide check
  await ledger
    .getByRole('group', { name: '月份筛选尺' })
    .getByRole('button', { name: /2039-04/ })
    .click();
  await page.getByRole('button', { name: '切换深色' }).click();
  await page.screenshot({ path: '../build/dossier-1780-filled-dark.png' });

  await page.setViewportSize({ width: 2560, height: 1440 });
  const sheet2560 = await page.locator('.folder-sheet').boundingBox();
  expect((sheet2560?.width ?? 0) / 2560).toBeGreaterThan(0.89);
  await page.screenshot({ path: '../build/dossier-2560-filled-dark.png' });
});
