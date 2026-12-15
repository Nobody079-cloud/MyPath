import { expect, test } from '@playwright/test';

test.describe('monthly action touch targets', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });
  test('tap the completion area or title independently', async ({ page, request }) => {
    const title = '整理十二月的实验记录';
    const response = await request.post('/api/command', {
      data: { op: 'action.save', data: { title, month: '2053-12', goalIds: [] } },
    });
    await expect(response).toBeOK();
    const { id } = await response.json();
    await page.goto('/#timeline');
    await page.getByLabel('年份', { exact: true }).selectOption('2053');
    await page.getByRole('button', { name: '查看 2053-12', exact: true }).tap();
    const row = page.getByTestId(`action-${id}`);
    const target = row.locator('.action-completion-target');
    await expect(target).toHaveCSS('width', '44px');
    await target.tap({ position: { x: 3, y: 3 } });
    await expect(row.getByRole('checkbox')).toBeChecked();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await row.getByRole('button', { name: title, exact: true }).tap();
    const detail = page.getByRole('dialog', { name: title, exact: true });
    await expect(detail).toContainText('已完成');
    await detail.getByRole('button', { name: '关闭' }).tap();
    await expect(row.getByRole('checkbox')).toBeChecked();
  });
});

test('annual month tiles expand nested groups in place and offer both context actions', async ({
  page,
  request,
}) => {
  const month = '2051-08';
  const createGroup = async (
    title: string,
    parentId: number | null,
    count: number,
    scheduledMonth = month,
  ) => {
    const response = await request.post('/api/command', {
      data: {
        op: 'group.save',
        data: { title, month: scheduledMonth, parentId, count, goalIds: [] },
      },
    });
    await expect(response).toBeOK();
    const { id } = await response.json();
    return Number(id);
  };
  const parent = await createGroup('八月实验安排', null, 0);
  const child = await createGroup('电路预习', parent, 15);
  const other = await createGroup('独立项目', null, 1);
  const later = await createGroup('九月复盘', parent, 1, '2051-09');
  const crossMonth = await request.post('/api/command', {
    data: {
      op: 'action.save',
      data: { title: '十月实验', month: '2051-10', groupId: parent, goalIds: [] },
    },
  });
  await expect(crossMonth).toBeOK();
  await page.goto('/#timeline');
  await page.getByLabel('年份').selectOption('2051');
  const tile = page.locator('article.month-tile').filter({
    has: page.getByRole('button', { name: '查看 2051-08', exact: true }),
  });
  const parentRow = tile.getByTestId(`year-group-${parent}`);
  const toggle = parentRow.getByRole('button', { name: '八月实验安排', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(tile.getByTestId(`year-group-${other}`)).toBeVisible();
  await expect(tile.getByText('电路预习 · 15', { exact: true })).toHaveCount(0);
  const september = page
    .locator('article.month-tile')
    .filter({ has: page.getByRole('button', { name: '查看 2051-09', exact: true }) });
  await expect(september.getByTestId(`year-group-${later}`)).toBeVisible();
  await toggle.click();
  const laterGroup = parentRow.getByTestId(`year-group-${later}`);
  await expect(laterGroup.locator('time')).toHaveText('2051-09');
  await laterGroup.getByRole('button').click();
  await expect(
    laterGroup.locator('p').filter({ hasText: '九月复盘 · 1' }).locator('time'),
  ).toHaveText('2051-09');
  await expect(parentRow.locator('p').filter({ hasText: '十月实验' }).locator('time')).toHaveText(
    '2051-10',
  );
  const nested = tile
    .getByTestId(`year-group-${child}`)
    .getByRole('button', { name: '电路预习', exact: true });
  await nested.click({ button: 'right' });
  const menu = page.getByRole('group', { name: '任务组操作' });
  await menu.getByRole('button', { name: '展开任务组' }).click();
  await expect(tile.getByText('电路预习 · 15', { exact: true })).toBeVisible();
  await nested.click({ button: 'right' });
  await menu.getByRole('button', { name: '收起任务组' }).click();
  await expect(tile.getByText('电路预习 · 15', { exact: true })).toHaveCount(0);
  await nested.dblclick();
  await expect(page).toHaveURL(new RegExp(`#groups/${child}/details$`));
  await page.goBack();
  await toggle.click({ button: 'right' });
  await menu.getByRole('button', { name: '任务组详情' }).click();
  await expect(page).toHaveURL(new RegExp(`#groups/${parent}/details$`));
});

test('annual object titles open the selected record while the month and checkbox keep their own actions', async ({
  page,
  request,
}) => {
  const month = '2052-02';
  async function create(op: string, data: object) {
    const result = await request.post('/api/command', { data: { op, data } });
    await expect(result).toBeOK();
    return Number((await result.json()).id);
  }
  const goal = await create('goal.save', {
    title: '提交测量报告',
    month,
    purpose: '复核图中每个读数',
  });
  const action = await create('action.save', { title: '核对原始记录', month, goalIds: [goal] });
  await create('condition.save', {
    title: '收到批注',
    month,
    goalId: goal,
    status: 'met',
    result: '图例已确认',
  });
  await page.goto('/#timeline');
  await page.getByLabel('年份', { exact: true }).selectOption('2052');
  const openMonth = page.getByRole('button', { name: '查看 2052-02', exact: true });
  const tile = page.locator('.month-tile').filter({ has: openMonth });
  for (const title of ['提交测量报告', '核对原始记录', '收到批注']) {
    await tile.getByRole('button', { name: title, exact: true }).click();
    const detail = page.getByRole('dialog', { name: title, exact: true });
    await expect(detail).toBeVisible();
    await detail.getByRole('button', { name: '关闭' }).click();
    await expect(openMonth).toBeVisible();
  }
  await openMonth.click();
  const row = page.getByTestId(`action-${action}`);
  await row.getByRole('button', { name: '核对原始记录', exact: true }).dblclick();
  const detail = page.getByRole('dialog', { name: '核对原始记录', exact: true });
  await expect(detail).toContainText('提交测量报告');
  await detail.getByRole('button', { name: '编辑', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑行动' });
  await editor.getByLabel('名称', { exact: true }).fill('核对签名后的原始记录');
  await editor.getByRole('button', { name: '保存行动' }).click();
  const updated = page.getByRole('dialog', { name: '核对签名后的原始记录' });
  await expect(updated.getByRole('button', { name: '编辑', exact: true })).toBeFocused();
  await updated.getByRole('button', { name: '关闭' }).click();
  await expect(
    row.getByRole('button', { name: '核对签名后的原始记录', exact: true }),
  ).toBeFocused();
  await expect(row.getByRole('checkbox', { name: '核对签名后的原始记录' })).not.toBeChecked();
  await row.getByRole('checkbox').check();
  await expect(row.getByRole('checkbox')).toBeChecked();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
