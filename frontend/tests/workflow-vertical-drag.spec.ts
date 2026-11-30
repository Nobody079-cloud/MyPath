import { expect, test, type Locator } from '@playwright/test';

async function bounds(element: Locator) {
  const rect = await element.boundingBox();
  if (!rect) throw new Error('Expected a diagram element');
  return rect;
}

test('keep the grab point under the pointer when a drag reverses across both edges', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/command', {
    data: {
      op: 'group.save',
      data: { title: '越界反向拖动', month: '2044-05', count: 2, goalIds: [] },
    },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  await page.goto('/#groups/' + id);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const view = diagram.locator('.workflow-scroll');
  const card = diagram.locator('.workflow-node').first();
  await diagram.getByRole('button', { name: '放大' }).click();
  await card.scrollIntoViewIfNeeded();
  await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const viewport = await bounds(view);
  const initialScroll = await page.evaluate(() => window.scrollY);
  const start = await bounds(card);
  const x = Math.round(start.x + start.width * 0.3);
  const y = Math.round(start.y + start.height * 0.65);
  const offset = { x: x - start.x, y: y - start.y };
  const originalTop = await card.evaluate((el) => getComputedStyle(el).top);
  const mouse = await page.evaluateHandle(() => {
    const pointer = { id: -1 };
    window.addEventListener(
      'pointerdown',
      (e) => {
        pointer.id = e.pointerId;
      },
      { once: true },
    );
    return pointer;
  });

  await page.mouse.move(x, y);
  await page.mouse.down();
  const measureGrabError = (targetY: number) =>
    card.evaluate(
      async (el, { x, targetY, offset }) => {
        let worst = 0;
        for (let frame = 0; frame < 10; frame++) {
          // Check each animation frame so a card that catches up one frame later still fails.
          await new Promise(requestAnimationFrame);
          const rect = el.getBoundingClientRect();
          worst = Math.max(
            worst,
            Math.abs(rect.x + offset.x - x),
            Math.abs(rect.y + offset.y - targetY),
          );
        }
        return worst;
      },
      { x, targetY, offset },
    );
  const moveAndMeasure = async (targetY: number) => {
    await page.mouse.move(x, targetY, { steps: 6 });
    return measureGrabError(targetY);
  };
  const lowerEdge = Math.round(viewport.y + viewport.height);
  const inside = await moveAndMeasure(lowerEdge - 3);
  const bottom = await moveAndMeasure(lowerEdge + 22);
  const centerY = Math.round(viewport.y + viewport.height / 2);
  const middle = await moveAndMeasure(centerY);
  const innerBefore = await view.evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(innerBefore + 90);
  const innerScroll = await measureGrabError(centerY);
  const outerTarget = initialScroll >= 44 ? initialScroll - 44 : initialScroll + 44;
  await page.evaluate((y) => window.scrollTo(0, y), outerTarget);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(outerTarget);
  const outerScroll = await measureGrabError(centerY);
  await page.evaluate((y) => window.scrollTo(0, y), initialScroll);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialScroll);
  const top = await moveAndMeasure(Math.round(viewport.y - 24));
  const pageScroll = await page.evaluate(() => window.scrollY);
  const selection = await page.evaluate(() => getSelection()?.toString());
  const heading = page.getByRole('heading', { name: '越界反向拖动', exact: true });
  // A trackpad can initiate native text selection on content above the canvas.
  const canStartSelection = () =>
    heading.evaluate((el) => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (getComputedStyle(node).userSelect === 'none') return false;
      }
      return el.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }));
    });
  const selectableDuringDrag = await canStartSelection();
  const pointerId = await mouse.evaluate((p) => p.id);
  const hasCapture = () => card.evaluate((el, id) => el.hasPointerCapture(id), pointerId);
  expect(await hasCapture()).toBe(true);
  // Losing focus cancels a drag even if the mouse button is still held.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await hasCapture()).toBe(false);
  await expect(card).toHaveCSS('top', originalTop);
  expect(await canStartSelection()).toBe(true);
  await page.mouse.up();
  const errors = { inside, bottom, middle, innerScroll, outerScroll, top };
  expect(Math.max(...Object.values(errors)), JSON.stringify(errors)).toBeLessThan(2);
  expect(pageScroll).toBe(initialScroll);
  expect(selection).toBe('');
  expect(selectableDuringDrag).toBe(false);
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
});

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
  const touchStartY = Math.round(next.y + next.height * 0.3);
  const touchTargetY = Math.round(viewAfter.y - 8);
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: touchStartY }],
  });
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y: touchTargetY }],
  });
  const atTop = await neighborInView();
  await expect.poll(neighborInView).toBeGreaterThan(atTop + 90);
  await expect.poll(nodeSpacing).toBeLessThan(dropped - 90);
  await expect
    .poll(async () => Math.abs((await bounds(card)).y + (touchStartY - next.y) - touchTargetY))
    .toBeLessThan(2);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect.poll(nodeSpacing).toBeCloseTo(dropped, 1);
  await expectStopped();
});
