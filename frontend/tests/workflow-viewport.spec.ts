import { expect, test, type Locator } from '@playwright/test';

async function bounds(node: Locator) {
  const box = await node.boundingBox();
  if (!box) throw new Error('Expected a visible diagram element');
  return box;
}

test('fit, pan and zoom a group diagram without editing positions; drag at the current scale', async ({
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
    title: '视图手势',
    month: '2041-02',
    count: 0,
    goalIds: [],
  });
  for (const month of ['2041-02', '2041-03', '2041-04', '2041-05'])
    await save('action.save', { title: month, month, groupId: group, goalIds: [] });
  await page.goto('/#groups/' + group);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const view = diagram.locator('.workflow-scroll');
  const sheet = diagram.locator('.workflow-sheet');
  const card = diagram.locator('.workflow-node').first();
  const zoom = diagram.getByRole('group', { name: '画布缩放' });
  const readout = zoom.locator('output');
  await zoom.getByRole('button', { name: '放大' }).click();
  await expect(readout).toHaveText('125%');
  await zoom.getByRole('button', { name: '缩小' }).click();
  await expect(readout).toHaveText('100%');
  await zoom.getByRole('button', { name: '适合全图' }).click();
  const fitZoom = await readout.innerText();
  expect(parseFloat(fitZoom)).toBeLessThan(100);
  const viewport = await bounds(view);
  const fitted = await bounds(sheet);
  expect(fitted.x).toBeGreaterThanOrEqual(viewport.x);
  expect(fitted.y).toBeGreaterThanOrEqual(viewport.y);
  expect(fitted.x + fitted.width).toBeLessThanOrEqual(viewport.x + viewport.width);
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(viewport.y + viewport.height);

  const before = await bounds(card);
  const anchor = { x: before.x + before.width * 0.7, y: before.y + before.height * 0.5 };
  await page.mouse.move(anchor.x, anchor.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -30);
  await page.keyboard.up('Control');
  await expect(readout).not.toHaveText(fitZoom);
  const enlarged = await bounds(card);
  const ratio = enlarged.width / before.width;
  expect(ratio).toBeGreaterThan(1.25);
  expect(Math.abs(enlarged.x + 0.7 * enlarged.width - anchor.x)).toBeLessThan(2);
  expect(Math.abs(enlarged.y + 0.5 * enlarged.height - anchor.y)).toBeLessThan(2);
  const scale = await readout.innerText();
  await page.mouse.wheel(38, 16);
  await expect.poll(async () => (await bounds(card)).x).toBeLessThan(enlarged.x - 30);
  await expect(readout).toHaveText(scale);
  const scrolled = await bounds(card);
  expect(Math.abs(scrolled.y - enlarged.y + 16)).toBeLessThan(2);

  const blank = { x: viewport.x + 35, y: viewport.y + 32 };
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x + 65, blank.y + 40, { steps: 5 });
  await page.mouse.up();
  const panned = await bounds(card);
  expect(Math.abs(panned.x - scrolled.x - 65)).toBeLessThan(2);
  expect(Math.abs(panned.y - scrolled.y - 40)).toBeLessThan(2);
  await expect(diagram.getByRole('button', { name: '恢复', exact: true })).toBeDisabled();

  const start = { x: panned.x + panned.width * 0.7, y: panned.y + panned.height / 2 };
  const end = { x: viewport.x + viewport.width - 8, y: start.y + 15 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  const atEdge = await bounds(card);
  expect(Math.abs(atEdge.x - panned.x - (end.x - start.x))).toBeLessThan(2);
  expect(Math.abs(atEdge.y - panned.y - 15)).toBeLessThan(2);
  const scrollAtEdge = await view.evaluate((el) => el.scrollLeft);
  // Hold at the boundary over multiple animation frames to catch continuous edge scrolling.
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
  });
  expect(await view.evaluate((el) => el.scrollLeft)).toBe(scrollAtEdge);
  await page.mouse.up();
  const restore = diagram.getByRole('button', { name: '恢复', exact: true });
  await expect(restore).toBeEnabled();
  await restore.click();
  await zoom.getByRole('button', { name: '适合全图' }).click();
  const first = await bounds(card);
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2 - 70, first.y + first.height / 2 - 70, {
    steps: 4,
  });
  await page.mouse.up();
  // Persisted coordinates and keyboard moves share the existing logical top-left boundary.
  await expect(card).toHaveCSS('left', '0px');
  await expect(card).toHaveCSS('top', '0px');
});

test('preserve fractional positions after saving a 125% drag and disable zoom at its bounds', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/command', {
    data: {
      op: 'group.save',
      data: { title: '小数坐标', month: '2044-03', count: 1, goalIds: [] },
    },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  await page.goto('/#groups/' + id);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const card = diagram.locator('.workflow-node').first();
  const zoom = diagram.getByRole('group', { name: '画布缩放' });
  const zoomIn = zoom.getByRole('button', { name: '放大' });
  const zoomOut = zoom.getByRole('button', { name: '缩小' });
  const position = () =>
    card.evaluate((el) => {
      const style = getComputedStyle(el);
      return { x: parseFloat(style.left), y: parseFloat(style.top) };
    });
  await zoomIn.click();
  await card.scrollIntoViewIfNeeded();
  const initial = await position(),
    rect = await bounds(card);
  const x = Math.round(rect.x + rect.width / 2),
    y = Math.round(rect.y + rect.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 31, y + 17, { steps: 4 });
  await page.mouse.up();
  const moved = await position();
  expect(moved.x - initial.x).toBeCloseTo(31 / 1.25, 1);
  expect(moved.y - initial.y).toBeCloseTo(17 / 1.25, 1);
  await diagram.getByRole('button', { name: '修改', exact: true }).click();
  await page.reload();
  await expect.poll(position).toEqual(moved);
  for (let i = 0; i < 7; i++) await zoomIn.click();
  await expect(zoom.locator('output')).toHaveText('400%');
  await expect(zoomIn).toBeDisabled();
  await zoomOut.click();
  await expect(zoomIn).toBeEnabled();
  await zoom.getByRole('button', { name: '适合全图' }).click();
  for (let i = 0; i < 11; i++) await zoomOut.click();
  await expect(zoom.locator('output')).toHaveText('10%');
  await expect(zoomOut).toBeDisabled();
  await zoomIn.click();
  await expect(zoomOut).toBeEnabled();
});
