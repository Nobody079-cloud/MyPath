import { expect, test } from '@playwright/test';

test('preview, save both palettes, restore and switch named themes across views', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#timeline');
  const open = page.getByRole('button', { name: '设置', exact: true });
  const panel = page.getByRole('dialog', { name: '设置' });
  const root = page.locator('html');
  const save = panel.getByRole('button', { name: '保存', exact: true });
  await expect(root).toHaveCSS('background-color', 'rgb(241, 242, 245)');
  await page.getByLabel('年份').selectOption('2026');
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByLabel('背景 HEX').fill('#f3eaff');
  await expect(root).toHaveCSS('background-color', 'rgb(243, 234, 255)');
  await panel.press('Escape');
  await expect(open).toBeFocused();
  await expect(root).toHaveCSS('background-color', 'rgb(241, 242, 245)');
  await expect(page.getByLabel('年份')).toHaveValue('2026');
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByLabel('强调色 HEX').fill('#813269');
  await panel.getByText('高级设置').click();
  await panel.getByLabel('卡片 HEX').fill('#f4eafa');
  await panel.getByLabel('背景 HEX').fill('#252830');
  await expect(panel.getByText('前景与背景对比度偏低')).toBeVisible();
  await panel.getByLabel('背景 HEX').fill('#F3F4F6');
  await expect(page.locator('.month-tile:not(.current)').first()).toHaveCSS(
    'background-color',
    'rgb(244, 234, 250)',
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(panel.getByLabel('强调色 HEX')).toHaveValue('#F2F4F8');
  await panel.getByLabel('强调色 HEX').fill('#BBCCDD');
  await panel.getByLabel('主题名称').fill('工作配色');
  await save.click();
  await page.reload();
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('.desk-actions .primary')).toHaveCSS(
    'background-color',
    'rgb(187, 204, 221)',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  for (const label of ['因果流', '关系图', '时间轴', '档案库', '规划账本']) {
    const nav = page.getByRole('navigation', { name: '我的规划' }).getByRole('button', {
      name: new RegExp(label),
    });
    await nav.click();
    await expect(nav).toHaveCSS('color', 'rgb(129, 50, 105)');
    await expect(page.locator('.folder-sheet')).toHaveCSS('background-color', 'rgb(244, 234, 250)');
  }
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByText('高级设置').click();
  await panel.getByRole('button', { name: '卡片自动' }).click();
  await expect(panel.getByLabel('卡片 HEX')).not.toHaveValue('#F4EAFA');
  await save.click();
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByRole('button', { name: '另存为新主题' }).click();
  await panel.getByLabel('主题名称').fill('工作配色');
  await save.click();
  await expect(panel.getByRole('alert')).toContainText('未使用');
  await panel.getByLabel('主题名称').fill('副本');
  await save.click();
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByRole('button', { name: '恢复默认' }).click();
  await expect(panel.getByRole('combobox')).toHaveValue('桌面工作台');
  await panel.getByRole('button', { name: '取消' }).click();
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await expect(panel.getByRole('combobox')).toHaveValue('副本');
  await panel.getByRole('button', { name: '恢复默认' }).click();
  await save.click();
  await open.click();
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByRole('combobox').selectOption('工作配色');
  await expect(panel.getByLabel('强调色 HEX')).toHaveValue('#813269');
  await save.click();
});

test('appearance layouts preserve preview and expose keyboard and mobile controls', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('tab', { name: '外观' }).click();
  await expect(panel).toHaveCSS('background-color', 'rgb(250, 251, 252)');
  const desktop = await panel.boundingBox();
  expect(desktop?.width).toBe(420);
  expect(desktop?.x).toBe(1020);
  await page.screenshot({ path: '../build/appearance-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByText('深色', { exact: true }).click();
  await expect(panel).toHaveCSS('background-color', 'rgb(34, 36, 42)');
  const mobile = await panel.boundingBox();
  expect(mobile?.width).toBe(390);
  expect(mobile?.y).toBeGreaterThan(150);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(panel.getByRole('radio', { name: '深色' })).toBeChecked();
  await page.screenshot({ path: '../build/appearance-mobile.png' });
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

test('damaged preferences recover and storage errors leave the draft open', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('my-path.appearance.v1', '{broken'));
  await page.reload();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('tab', { name: '外观' }).click();
  await expect(panel.getByRole('combobox')).toHaveValue('桌面工作台');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      Storage.prototype.setItem = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('无法保存');
  await panel.getByRole('tab', { name: '语言' }).click();
  await panel.getByRole('radio', { name: 'English' }).check();
  await expect(panel.getByRole('alert')).toContainText('Settings could not be saved');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel).not.toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
