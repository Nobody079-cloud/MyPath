import { expect, test, type Locator } from '@playwright/test';

async function bounds(element: Locator) {
  const rect = await element.boundingBox();
  if (!rect) throw new Error('Expected a diagram element');
  return rect;
}

test('holding a node beyond a vertical edge pans until release or touch cancellation', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/command', {
    data: {
      op: 'group.save',
      data: { title: '上下越界拖动', month: '2044-04', count: 2, goalIds: [] },
    },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  await page.goto('/#groups/' + id);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const view = diagram.locator('.workflow-scroll');
  const cards = diagram.locator('.workflow-node');
  const card = cards.first();
  const neighbor = cards.nth(1);
  await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const initialHeight = (await bounds(diagram.locator('.workflow-sheet'))).height;
  const neighborInView = async () => (await bounds(neighbor)).y - (await bounds(view)).y;
  const nodeSpacing = async () => (await bounds(card)).y - (await bounds(neighbor)).y;
  const expectStopped = async () => {
    const stopped = await neighborInView();
    const scrollTop = await view.evaluate((el) => el.scrollTop);
    await page.evaluate(async () => {
      for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    });
    expect(await neighborInView()).toBeCloseTo(stopped, 1);
    expect(await view.evaluate((el) => el.scrollTop)).toBe(scrollTop);
  };

  const start = await bounds(card);
  const x = Math.round(start.x + start.width / 2);
  const viewBefore = await bounds(view);
  await page.mouse.move(x, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, viewBefore.y + viewBefore.height + 8, { steps: 4 });
  const atBottom = await neighborInView();
  await expect.poll(neighborInView).toBeLessThan(atBottom - 90);
  await page.mouse.up();
  const dropped = await nodeSpacing();
  expect(dropped).toBeGreaterThan(initialHeight);
  await expectStopped();

  // A second drag uses a real touch cancellation while its pointer is still outside the viewport.
  await card.scrollIntoViewIfNeeded();
  const next = await bounds(card);
  const viewAfter = await bounds(view);
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: next.y + next.height / 2 }],
  });
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y: viewAfter.y - 8 }],
  });
  const atTop = await neighborInView();
  await expect.poll(neighborInView).toBeGreaterThan(atTop + 90);
  await expect.poll(nodeSpacing).toBeLessThan(dropped - 90);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect.poll(nodeSpacing).toBeCloseTo(dropped, 1);
  await expectStopped();
});
