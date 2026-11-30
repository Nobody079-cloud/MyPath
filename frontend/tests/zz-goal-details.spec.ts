import { expect, test } from '@playwright/test';

test('goal cards open details while their disclosure, related objects and edit controls stay independent', async ({
  page,
  request,
}) => {
  const month = '2050-03';
  async function create(op: string, data: object): Promise<number> {
    const response = await request.post('/api/command', { data: { op, data } });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).id;
  }
  const goalName = '整理三月份探针测量';
  const groupName = '三月份的测量记录';
  const actionName = '核对探针编号';
  const conditionName = '导师回复复测日期';
  const goal = await create('goal.save', {
    title: goalName,
    month,
    purpose: '组会前和导师核对复测安排',
  });
  const group = await create('group.save', {
    title: groupName,
    month,
    count: 0,
    weightPercent: 100,
    goalIds: [goal],
  });
  await create('action.save', { title: actionName, groupId: group, goalIds: [] });
  await create('condition.save', {
    title: conditionName,
    month,
    goalId: goal,
    status: 'met',
    result: '导师确认周四上午可以使用探针台',
  });
  const card = page.getByTestId(`goal-${goal}`);
  const dialog = page.getByRole('dialog');
  await page.goto('/#timeline');
  // The padding belongs to the card's detail target as well as its title.
  await card.click({ position: { x: 5, y: 5 } });
  await expect(dialog).toHaveAccessibleName(goalName);
  await expect(dialog).toContainText('组会前和导师核对复测安排');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();

  await page
    .getByRole('navigation', { name: '我的规划' })
    .getByRole('button', { name: '目标', exact: true })
    .click();
  await expect(page.getByRole('group', { name: '目标状态' })).toBeVisible();
  const goalTitle = card.getByRole('button', { name: goalName, exact: true });
  await goalTitle.press('Enter');
  await expect(dialog).toHaveAccessibleName(goalName);
  await dialog.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '编辑目标' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: '编辑', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(goalTitle).toBeFocused();
  await card.locator('summary').click();
  await expect(card.locator('summary')).toContainText('↙');
  await expect(dialog).toHaveCount(0);
  await card.getByRole('button', { name: actionName, exact: true }).dblclick();
  await expect(dialog).toHaveAccessibleName(actionName);
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: conditionName, exact: true }).dblclick();
  await expect(dialog).toHaveAccessibleName(conditionName);
  await expect(dialog).toContainText('导师确认周四上午可以使用探针台');
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: `编辑条件 ${conditionName}` }).click();
  await expect(dialog.getByLabel('实际条件状态')).toHaveValue('met');
  await page.keyboard.press('Escape');

  await card.getByRole('link', { name: groupName, exact: true }).dblclick();
  await expect(page.getByRole('region', { name: '任务组详情', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: groupName, exact: true })).toBeVisible();
});
