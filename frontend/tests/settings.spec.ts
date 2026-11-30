import { expect, test } from '@playwright/test';

test('settings sits directly below local save on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('.rail-footer');
  const settings = footer.getByRole('button', { name: '设置', exact: true });
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const note = await footer.getByText('本机保存').boundingBox();
    const button = await settings.boundingBox();
    if (!note || !button) throw new Error('Missing sidebar footer');
    expect(button.y).toBeGreaterThanOrEqual(note.y + note.height);
    await expect(settings.locator('[aria-hidden="true"]')).toBeVisible();
    await settings.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
  }
});

test('choose the database folder from Data settings', async ({ page }) => {
  let currentPath = '/Users/test/My Path/planner.sqlite';
  const newPath = '/Users/test/Documents/我的规划/planner.sqlite';
  let choices = 0;
  let continueChoosing = () => {};
  const firstChoice = new Promise<void>((resolve) => {
    continueChoosing = resolve;
  });
  await page.route('**/api/storage', (route) =>
    route.fulfill({ json: { path: currentPath, configurable: true } }),
  );
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, storageRevision: 'first' } });
  });
  await page.route('**/api/command', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ op: 'storage.choose', data: {} });
    expect(route.request().headers()['x-planner-storage-revision']).toBe('first');
    choices++;
    if (choices === 1) {
      await firstChoice;
      return route.fulfill({ json: { path: null } });
    }
    if (choices === 2) {
      return route.fulfill({
        status: 409,
        json: { error: '数据库已更换，请刷新页面后重试。' },
      });
    }
    currentPath = newPath;
    return route.fulfill({ json: { path: newPath } });
  });
  const loaded = page.waitForResponse('**/api/state');
  await page.goto('/');
  await loaded;
  const settings = page.getByRole('button', { name: '设置', exact: true });
  await settings.click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('tab', { name: '语言' }).press('End');
  await expect(panel.getByRole('tab', { name: '数据' })).toBeFocused();
  await expect(panel.getByText(currentPath, { exact: true })).toBeVisible();
  const choose = panel.getByRole('button', { name: '选择文件夹' });
  await choose.click();
  await expect(panel.getByRole('status')).toHaveText('请在系统对话框中选择文件夹。');
  await expect(choose).toBeDisabled();
  continueChoosing();
  await expect(choose).toBeEnabled();
  await expect(panel.getByText(currentPath, { exact: true })).toBeVisible();
  await choose.click();
  await expect(panel.getByRole('alert')).toHaveText('数据库已更换，请刷新页面后重试。');
  const reloadedState = page.waitForResponse('**/api/state');
  await choose.click();
  await reloadedState;
  await settings.click();
  await panel.getByRole('tab', { name: '数据' }).click();
  await expect(panel.getByText(newPath, { exact: true })).toBeVisible();
});

const revisionChanges = [
  ['between managed databases', 'old', 'new'],
  ['from an unmanaged database', undefined, 'new'],
  ['to an unmanaged database', 'old', undefined],
] as const;

for (const [transition, initialRevision, nextRevision] of revisionChanges) {
  test(`refresh discards old drafts after switching ${transition}`, async ({ page }) => {
    let revision: string | undefined = initialRevision;
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch();
      const state = await response.json();
      await route.fulfill({ response, json: { ...state, storageRevision: revision } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page
      .getByRole('group', { name: '新建类型' })
      .getByRole('button', { name: '目标', exact: true })
      .click();
    const form = page.getByRole('dialog');
    await form.getByLabel('名称', { exact: true }).fill('旧数据库草稿');
    revision = nextRevision;
    const navigated = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
    // Invoke the normal refresh handler while the native dialog keeps its button inert.
    await page.getByRole('button', { name: '刷新', includeHidden: true }).dispatchEvent('click');
    await navigated;
    await expect(page.getByRole('status').filter({ hasText: '数据已读取' })).toBeVisible();
    await expect(form).toHaveCount(0);
  });
}

test('language and appearance preview together, recover validation errors and keep legacy themes', async ({
  page,
}) => {
  await page.goto('/');
  const key = 'my-path.appearance.v1';
  await page.evaluate((key) => {
    const palette = { bg: '#EEEEEE', fg: '#252830', accent: '#305099' };
    localStorage.setItem(
      key,
      JSON.stringify({
        mode: 'light',
        selected: '阅读',
        themes: [{ name: '阅读', colors: { light: palette, dark: palette } }],
      }),
    );
  }, key);
  await page.reload();
  const root = page.locator('html');
  const panel = page.getByRole('dialog');
  const settings = page.getByRole('button', { name: '设置', exact: true });
  await expect(root).toHaveCSS('background-color', 'rgb(238, 238, 238)');
  await settings.click();
  await panel.getByRole('radio', { name: 'English' }).check();
  await expect(root).toHaveAttribute('lang', 'en');
  await panel.getByRole('tab', { name: 'Language' }).press('ArrowRight');
  await expect(panel.getByRole('tab', { name: 'Appearance' })).toBeFocused();
  await expect(panel.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('阅读');
  await page.screenshot({ path: '../build/settings-en-desktop.png' });
  await panel.getByLabel('Background HEX').fill('#EEDDEE');
  await panel.getByRole('tab', { name: 'Language' }).click();
  await panel.press('Escape');
  await expect(settings).toBeFocused();
  await expect(root).toHaveAttribute('lang', 'zh-Hans');
  await expect(root).toHaveCSS('background-color', 'rgb(238, 238, 238)');

  await settings.click();
  await panel.getByRole('radio', { name: 'English' }).check();
  await panel.getByRole('tab', { name: 'Appearance' }).click();
  await panel.getByLabel('Background HEX').fill('#EEDDEE');
  await panel.getByRole('button', { name: 'Save as new theme' }).click();
  await panel.getByRole('tab', { name: 'Language' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.getByLabel('Theme name')).toBeFocused();
  await panel.getByLabel('Theme name').fill('New palette');
  await panel.getByRole('tab', { name: 'Language' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(root).toHaveAttribute('lang', 'en');
  await expect(root).toHaveCSS('background-color', 'rgb(238, 221, 238)');
  await page.getByRole('button', { name: 'Settings' }).click();
  await panel.getByRole('tab', { name: 'Appearance' }).click();
  await expect(panel.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue(
    'New palette',
  );
  await expect(panel.getByRole('option', { name: '阅读' })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(root).toHaveAttribute('lang', 'en');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(root).toHaveCSS('background-color', 'rgb(238, 221, 238)');
});

test('correcting an invalid color with its picker or Auto clears the validation message', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('tab', { name: '外观' }).click();
  await panel.getByText('高级设置', { exact: true }).click();
  const hex = panel.getByLabel('卡片 HEX');
  const automatic = await hex.inputValue();
  const alert = panel.getByRole('alert');
  async function enterInvalidColor() {
    await hex.fill('#bad');
    await panel.getByRole('button', { name: '保存', exact: true }).click();
    await expect(alert).toHaveText('请输入 # 和六位十六进制色值');
  }
  await enterInvalidColor();
  await panel.getByLabel('卡片选色器').fill('#123456');
  await expect(hex).toHaveValue('#123456');
  await expect(alert).toHaveCount(0);
  await enterInvalidColor();
  await panel.getByRole('button', { name: '卡片自动' }).click();
  await expect(hex).toHaveValue(automatic);
  await expect(alert).toHaveCount(0);
});

test('an English action can be created, edited and reopened in Chinese', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('radio', { name: 'English' }).check();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Action', exact: true }).click();
  await panel.getByLabel('Name', { exact: true }).fill('阅读 · field notes');
  await panel.getByLabel('Scheduled month').fill('2031-07');
  await panel.getByRole('button', { name: 'Save action' }).click();
  await expect(panel).toHaveCount(0);
  await page.getByLabel('Year', { exact: true }).selectOption('2031');
  await page.getByRole('button', { name: 'View Jul 2031' }).click();
  await page.getByRole('button', { name: 'Edit action 阅读 · field notes' }).click();
  await panel.getByLabel('Name', { exact: true }).fill('阅读 · revised');
  await panel.getByRole('button', { name: 'Save action' }).click();
  await expect(page.getByRole('checkbox', { name: '阅读 · revised' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'My plan' });
  for (const [link, heading] of [
    ['Goals', 'Goals'],
    ['Object Management', 'Object Management'],
    ['Workflow', 'Workflow'],
  ]) {
    await nav.getByRole('button', { name: link }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: /Action 阅读 · revised/ }).first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.screenshot({ path: '../build/settings-en-mobile.png' });
  await panel.getByRole('radio', { name: '简体中文' }).check();
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('button', { name: /行动 阅读 · revised/ }).first()).toBeVisible();
  await page
    .getByRole('navigation', { name: '我的规划' })
    .getByRole('button', { name: '年度时间轴' })
    .click();
  await page.getByLabel('年份', { exact: true }).selectOption('2031');
  await page.getByRole('button', { name: '查看 2031-07' }).click();
  await page.getByRole('button', { name: '编辑行动 阅读 · revised' }).click();
  await expect(panel.getByLabel('名称', { exact: true })).toHaveValue('阅读 · revised');
});

test('a visible server error follows the preview language and unknown errors have a fallback', async ({
  page,
}) => {
  await page.route('**/api/state', (route) =>
    route.fulfill({ status: 409, json: { error: '这条连线已经存在' } }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('这条连线已经存在');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('radio', { name: 'English' }).check();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This link already exists.');
  await page.route('**/api/state', (route) =>
    route.fulfill({ status: 500, json: { error: 'unrecognized' } }),
  );
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toContainText('Request failed.');
  await page.route('**/api/state', (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'unavailable' }),
  );
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toContainText('The server returned invalid planner data.');
  await page.route('**/api/state', (route) =>
    route.fulfill({ status: 503, contentType: 'text/html', body: '<h1>Unavailable</h1>' }),
  );
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toContainText('Request failed.');
  await page.route('**/api/state', (route) => route.abort('connectionrefused'));
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not reach the server.');
});

test('only uncertain creation failures offer a safe retry', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page
    .getByRole('group', { name: '新建类型' })
    .getByRole('button', { name: '目标', exact: true })
    .click();
  const form = page.getByRole('dialog');
  await form.getByLabel('名称', { exact: true }).fill('校验提示');
  await form.getByLabel('安排月份').fill('2030-12');
  await page.route('**/api/command', (route) =>
    route.fulfill({ status: 400, json: { error: '校验失败' } }),
  );
  await form.getByRole('button', { name: '保存目标' }).click();
  await expect(form.getByRole('alert')).toHaveText('校验失败');
  await page.route('**/api/command', (route) => route.abort('connectionrefused'));
  await form.getByRole('button', { name: '保存目标' }).click();
  await expect(form.getByRole('alert')).toContainText('保存结果未确认，可以重试。');
});

test('retry after a lost create response recovers the original goal', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await page
    .getByRole('group', { name: '新建类型' })
    .getByRole('button', { name: '目标', exact: true })
    .click();
  const form = page.getByRole('dialog');
  const title = form.getByLabel('名称', { exact: true });
  const save = form.getByRole('button', { name: '保存目标' });
  await title.fill('丢失回包的目标');
  await form.getByLabel('安排月份').fill('2030-12');
  await page.route(
    '**/api/command',
    async (route) => {
      await expect(await route.fetch()).toBeOK();
      await route.abort('connectionreset');
    },
    { times: 1 },
  );
  await save.click();
  await expect(form.getByRole('alert')).toContainText('保存结果未确认，可以重试。');
  await expect(title).toHaveValue('丢失回包的目标');

  await title.fill('丢失回包的目标修改');
  await save.click();
  await expect(form.getByRole('alert')).toHaveText('此新建请求已保存，请关闭表单并刷新后编辑。');

  await title.fill('丢失回包的目标');
  await save.click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: '目标', exact: true }).click();
  await expect(page.locator('.goal-card').filter({ hasText: '丢失回包的目标' })).toHaveCount(1);
});
