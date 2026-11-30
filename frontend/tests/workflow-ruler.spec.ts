import { expect, test, type Locator } from '@playwright/test';

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('Expected a visible ruler or diagram');
  return rect;
}

test('diagram ruler stays at the top, follows month columns, and keeps years legible at fit', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 900, height: 840 });
  const save = async (op: string, data: object) => {
    const response = await request.post('/api/command', { data: { op, data } });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  };
  const group = await save('group.save', {
    title: '跨年安排',
    month: '2040-01',
    count: 0,
    goalIds: [],
  });
  const jan = await save('action.save', {
    title: '一月行动',
    month: '2040-01',
    groupId: group,
    goalIds: [],
  });
  let previous = jan;
  for (let i = 0; i < 3; i++) {
    const next = await save('action.save', {
      title: '一月后续 ' + i,
      month: '2040-01',
      groupId: group,
      goalIds: [],
    });
    await save('dependency.save', { from: 'action-' + previous, to: 'action-' + next });
    previous = next;
  }
  for (let i = 1; i < 30; i++) {
    const month = 2040 + Math.floor(i / 12) + '-' + String(1 + (i % 12)).padStart(2, '0');
    await save('action.save', { title: month, month, groupId: group, goalIds: [] });
  }
  const child = await save('group.save', {
    title: '未来任务',
    month: '2042-06',
    parentId: group,
    count: 0,
    goalIds: [],
  });
  await save('action.save', { title: '新的年份', month: '2045-06', groupId: child, goalIds: [] });
  await page.goto('/#groups/' + group);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const view = diagram.locator('.workflow-scroll');
  const ruler = diagram.getByRole('group', { name: '图示时间尺' });
  const january = ruler.locator('[data-workflow-month="2040-01"]');
  await expect(january).toBeVisible();
  await view.scrollIntoViewIfNeeded();
  const origin = await box(january);
  const card = diagram.locator('[data-workflow-node="action-' + jan + '"]');
  expect(Math.abs(origin.x - (await box(card)).x)).toBeLessThan(2);
  await view.evaluate((el) => el.scrollBy(21, 240));
  await expect.poll(async () => (await box(january)).x).toBeCloseTo(origin.x - 21, 0);
  expect((await box(january)).y).toBeCloseTo(origin.y, 1);
  expect(Math.abs((await box(january)).x - (await box(card)).x)).toBeLessThan(2);
  await view.evaluate((el) => el.scrollBy(-21, -240));
  await expect.poll(async () => (await box(january)).x).toBeCloseTo(origin.x, 0);

  // Leave 36px of January visible at the right edge. Neither caption may slide into December.
  const nextJanuary = diagram.locator('.workflow-node').filter({
    has: page.locator('time[datetime="2041-01"]'),
  });
  const right = await view.evaluate((el) => el.getBoundingClientRect().left + el.clientWidth);
  const dx = (await box(nextJanuary)).x - (right - 36);
  await view.evaluate((el, delta) => el.scrollBy(delta, 0), dx);
  await expect.poll(async () => (await box(nextJanuary)).x).toBeCloseTo(right - 36, 0);
  const column = (await box(nextJanuary)).x;
  for (const date of ['2041', '2041-01']) {
    const label = ruler.locator('time[datetime="' + date + '"]');
    await expect(label).toBeVisible();
    expect(Math.abs((await box(label)).x - column)).toBeLessThan(2);
  }
  await view.evaluate((el, delta) => el.scrollBy(-delta, 0), dx);

  const zoom = diagram.getByRole('group', { name: '画布缩放' });
  for (let i = 0; i < 4; i++) await zoom.getByRole('button', { name: '缩小' }).click();
  await expect.poll(() => ruler.locator('.workflow-ruler-month').count()).toBeGreaterThan(1);
  expect(await ruler.locator('.workflow-ruler-month').count()).toBeLessThan(
    await ruler.locator('.workflow-ruler-tick').count(),
  );
  const lefts = await ruler
    .locator('.workflow-ruler-month')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  for (let i = 1; i < lefts.length; i++) expect(lefts[i] - lefts[i - 1]).toBeGreaterThanOrEqual(75);
  await page.setViewportSize({ width: 700, height: 840 });
  await zoom.getByRole('button', { name: '适合全图' }).click();
  await expect(ruler.locator('.workflow-ruler-year')).toHaveText(['2040', '2041', '2042']);
  await expect(ruler.locator('.workflow-ruler-month')).toHaveCount(0);
  await expect(card).toHaveAttribute('data-detail', 'square');
  await expect(ruler.locator('.workflow-ruler-year').first()).toHaveCSS('font-size', '12px');
  const zoomOut = zoom.getByRole('button', { name: '缩小' });
  expect(parseFloat(await zoom.locator('output').innerText())).toBeLessThan(10);
  await expect(zoomOut).toBeDisabled();
  await page.setViewportSize({ width: 420, height: 840 });
  await expect(zoomOut).toBeEnabled();
  await zoom.getByRole('button', { name: '适合全图' }).click();
  await expect(zoomOut).toBeDisabled();
  await page.setViewportSize({ width: 900, height: 840 });

  await diagram.locator('[data-workflow-node="group-' + child + '"]').press('Enter');
  await zoom.getByRole('button', { name: '适合全图' }).click();
  await expect(ruler.locator('.workflow-ruler-year')).toHaveText(['2040', '2041', '2042', '2045']);
  await view.evaluate((el) => el.scrollTo(0, 0));
  await expect(ruler.locator('.workflow-ruler-offscreen')).toHaveText('2040');
});
