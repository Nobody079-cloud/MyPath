import { expect, test } from '@playwright/test';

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
  await page.goto('/');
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
  const nested = tile.getByTestId(`year-group-${child}`).getByRole('button', { name: '电路预习' });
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
