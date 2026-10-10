import { expect, test } from '@playwright/test';

test('MVP: timeline, 31 actions, multiple goals, editing, conditions, reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: '创建第一个目标' })).toBeEnabled();
  await expect(page.getByText('尚未设置行动')).toHaveCount(0);
  const dialog = page.getByRole('dialog');
  async function goal(title: string, month: string) {
    await page.getByRole('button', { name: '＋ 新建目标', exact: true }).click();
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
  await page.getByRole('button', { name: '＋ 添加任务组' }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('挑战题');
  await dialog.getByLabel('安排月份').fill('2026-10');
  await dialog.getByLabel('具体行动数量').fill('30');
  await dialog.getByLabel('课程准备').check();
  await dialog.getByLabel('未来申请').check();
  await dialog.getByRole('button', { name: '保存任务组', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: '添加行动', exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('模拟考试');
  await dialog.getByLabel('安排月份').fill('2026-11');
  await dialog.getByLabel('课程准备').check();
  await dialog.getByRole('button', { name: '保存行动', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByLabel('年份').selectOption('2026');
  await expect(page.getByRole('button', { name: '查看 2026-11', exact: true })).toContainText(
    '模拟考试',
  );
  await page.getByRole('button', { name: '查看 2026-10', exact: true }).click();
  const group = page.getByTestId('group-1');
  await group.locator('summary').first().click();
  const first = page.getByTestId('action-1');
  await first.getByRole('checkbox').check();
  await expect(group).toContainText('1 / 30');
  await expect(page.getByTestId('goal-1')).toContainText('1 / 31');
  await expect(page.getByTestId('goal-1')).toContainText('3.23%');
  await expect(page.getByTestId('goal-2')).toContainText('1 / 30');
  await first.getByRole('checkbox').uncheck();
  await expect(page.getByTestId('goal-1')).toContainText('0 / 31');
  await expect(page.getByTestId('goal-2')).toContainText('0 / 30');
  await page.getByTestId('goal-2').locator('summary').click();
  await page.getByTestId('goal-2').getByRole('button', { name: '＋ 添加等待条件' }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('等待 GPA 公布');
  await dialog.getByLabel('关联当前准备').selectOption('1');
  await dialog.getByRole('button', { name: '保存等待条件', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  for (let i = 1; i <= 30; i++) {
    await page.getByTestId(`action-${i}`).getByRole('checkbox').check();
    await expect(page.getByTestId('goal-1')).toContainText(`${i} / 31`);
  }
  await expect(group).toContainText('100%');
  await expect(page.getByTestId('condition-1')).toContainText('等待结果');
  await expect(page.getByTestId('condition-1')).toContainText('当前准备：课程准备');
  await page.getByRole('button', { name: '编辑目标 课程准备', exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('课程准备修订');
  await dialog.getByLabel('预计投入（分钟）').fill('240');
  await dialog.getByRole('button', { name: '保存目标', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('goal-1')).toContainText('预计投入 240 分钟');
  await first.getByRole('button', { name: '编辑行动 挑战题 · 1' }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('第一道挑战题');
  await dialog.getByRole('button', { name: '保存行动', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await group.getByRole('button', { name: '编辑任务组', exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('挑战题集');
  await dialog.getByRole('button', { name: '保存任务组', exact: true }).click();
  await expect(dialog).not.toBeVisible();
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
  await expect(page.getByRole('button', { name: '＋ 新建目标' })).toBeEnabled();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
  await page.getByRole('button', { name: '＋ 新建目标' }).click();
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
  await expect(page.locator('.goal-card').filter({ hasText: '失败后可重试' })).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: '../build/mvp-mobile.png', fullPage: true });
});
