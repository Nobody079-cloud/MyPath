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
  const manager = page.getByRole('region', { name: '任务组管理', exact: true });
  const actions = page.getByRole('region', { name: '组内行动', exact: true });
  const details = page.getByRole('region', { name: '任务组详情', exact: true });
  const map = page.getByRole('region', { name: '组内关系图' });
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const manage = async () => {
    await nav.getByRole('button', { name: '任务组', exact: true }).click();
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
    await manager.getByRole('link', { name: title, exact: true }).click();
  };
  const goalProgress = async (expected: string) => {
    await nav.getByRole('button', { name: '目标与准备' }).click();
    const card = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: goal }) });
    await expect(card.getByText(expected, { exact: true })).toBeVisible();
  };

  await page.goto('/');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('button', { name: '目标', exact: true }).click();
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
  await link(child).click();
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
