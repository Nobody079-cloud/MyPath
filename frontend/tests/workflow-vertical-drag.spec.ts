import { expect, test, type Locator, type Page } from '@playwright/test';

async function bounds(element: Locator) {
  const rect = await element.boundingBox();
  if (!rect) throw new Error('Expected a diagram element');
  return rect;
}

async function paintedMarkers(
  page: Page,
  samples: { x: number; y: number; width: number; height: number }[],
) {
  const screenshot = await page.screenshot({ scale: 'css' });
  return page.evaluate(
    async ({ png, samples }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error('Could not read the screenshot');
      return samples.map(({ x, y, width, height }) => {
        ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 200 && data[i + 1] < 40 && data[i + 2] > 200) return true;
        }
        return false;
      });
    },
    { png: screenshot.toString('base64'), samples },
  );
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
  await view.evaluate(async (el) => {
    el.scrollIntoView({ block: 'center' });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  const viewport = await bounds(view);
  const outerScroller = page.locator('.folder-pane');
  const getOuterScroll = () => outerScroller.evaluate((el) => el.scrollTop);
  const setOuterScroll = (y: number) => outerScroller.evaluate((el, top) => el.scrollTo(0, top), y);
  const initialScroll = await getOuterScroll();
  const start = await bounds(card);
  const x = Math.round(start.x + start.width * 0.3);
  const y = Math.round(start.y + start.height * 0.65);
  const offset = { x: x - start.x, y: y - start.y };
  // A DOM rectangle includes clipped portions. Mark the actual grab point and sample the paint.
  await page.addStyleTag({
    content: `.workflow-node::after {
      content: ''; position: absolute; left: 30%; top: 65%; width: 6px; height: 6px;
      translate: -50% -50%; background: rgb(255, 0, 255); pointer-events: none;
    }`,
  });
  const grabPointPainted = async (y: number) =>
    (await paintedMarkers(page, [{ x, y, width: 1, height: 1 }]))[0];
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
  expect(await grabPointPainted(lowerEdge - 3)).toBe(true);
  const bottom = await moveAndMeasure(lowerEdge + 22);
  const paintedBelow = await grabPointPainted(lowerEdge + 22);
  const above = Math.round(viewport.y - 24);
  const neighbor = diagram.locator('.workflow-node').nth(1);
  for (const target of [above, lowerEdge + 22, above, lowerEdge + 22]) {
    const direction = target === above ? -1 : 1;
    const before = await bounds(neighbor);
    expect(await moveAndMeasure(target)).toBeLessThan(2);
    await expect
      .poll(async () => direction * (before.y - (await bounds(neighbor)).y))
      .toBeGreaterThan(200);
    expect(await grabPointPainted(target)).toBe(true);
  }
  const centerY = Math.round(viewport.y + viewport.height / 2);
  const middle = await moveAndMeasure(centerY);
  const innerBefore = await view.evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(innerBefore + 90);
  const innerScroll = await measureGrabError(centerY);
  const outerTarget = initialScroll >= 44 ? initialScroll - 44 : initialScroll + 44;
  await setOuterScroll(outerTarget);
  await expect.poll(getOuterScroll).toBe(outerTarget);
  const outerScroll = await measureGrabError(centerY);
  await setOuterScroll(initialScroll);
  await expect.poll(getOuterScroll).toBe(initialScroll);
  const top = await moveAndMeasure(above);
  const paintedAbove = await grabPointPainted(above);
  const pageScroll = await getOuterScroll();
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
  expect(await grabPointPainted(above)).toBe(false);
  expect(await canStartSelection()).toBe(true);
  await page.mouse.up();
  const errors = { inside, bottom, middle, innerScroll, outerScroll, top };
  expect({ paintedBelow, paintedAbove }).toEqual({ paintedBelow: true, paintedAbove: true });
  expect(Math.max(...Object.values(errors)), JSON.stringify(errors)).toBeLessThan(2);
  expect(pageScroll).toBe(initialScroll);
  expect(selection).toBe('');
  expect(selectableDuringDrag).toBe(false);
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
});

test('drop and re-grab a node at either edge without jumping, and cancel a touch drag', async ({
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

  const grabVisibleCard = async () => {
    await expect(card).toHaveCSS('position', 'absolute');
    const rect = await bounds(card);
    const x = Math.round(rect.x + rect.width * 0.3);
    const y = Math.round(rect.y + rect.height * 0.65);
    // A real mouse press cannot reach the part of a dropped node hidden by the scrollport.
    expect(
      await card.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y }),
    ).toBe(true);
    const scrollTop = await view.evaluate((el) => el.scrollTop);
    const pageY = await page.evaluate(() => window.scrollY);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    expect(await view.evaluate((el) => el.scrollTop)).toBe(scrollTop);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
    expect(await bounds(card)).toEqual(rect);
    return x;
  };
  const x = await grabVisibleCard();
  const viewBefore = await bounds(view);
  const below = Math.round(viewBefore.y + viewBefore.height + 32);
  await page.mouse.move(x, below, { steps: 4 });
  const atBottom = await neighborInView();
  await expect.poll(neighborInView).toBeLessThan(atBottom - 90);
  await page.mouse.up();
  const dropped = await nodeSpacing();
  expect(dropped).toBeGreaterThan(initialHeight);
  const lowerDrop = await bounds(card);
  expect(Math.abs(lowerDrop.y + lowerDrop.height * 0.65 - below)).toBeLessThan(2);
  await expectStopped();

  await grabVisibleCard();
  const above = Math.round(viewBefore.y - 32);
  await page.mouse.move(x, above, { steps: 6 });
  const reversing = await neighborInView();
  await expect.poll(neighborInView).toBeGreaterThan(reversing + 90);
  await page.mouse.up();
  const raised = await nodeSpacing();
  expect(raised).toBeLessThan(dropped - 90);
  const upperDrop = await bounds(card);
  expect(Math.abs(upperDrop.y + upperDrop.height * 0.65 - above)).toBeLessThan(2);
  await expectStopped();
  await grabVisibleCard();
  await page.mouse.up();

  // A third drag uses a real touch cancellation while its pointer is still outside the viewport.
  const touch = await page.context().newCDPSession(page);
  // Measure after switching pointer types: the action controls above the canvas resize for touch.
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const next = await bounds(card);
  const viewAfter = await bounds(view);
  const touchX = Math.round(next.x + next.width * 0.3);
  const touchStartY = Math.round(next.y + next.height * 0.8);
  const touchTargetY = Math.round(viewAfter.y - 48);
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: touchX, y: touchStartY }],
  });
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: touchX, y: touchTargetY }],
  });
  const atTop = await neighborInView();
  await expect.poll(neighborInView).toBeGreaterThan(atTop + 90);
  await expect.poll(nodeSpacing).toBeLessThan(raised - 90);
  await expect
    .poll(async () => Math.abs((await bounds(card)).y + (touchStartY - next.y) - touchTargetY))
    .toBeLessThan(2);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect.poll(nodeSpacing).toBeCloseTo(raised, 1);
  await expectStopped();
});

test('keep both condition wires attached across the edges and release at the last in-bounds position', async ({
  page,
  request,
}) => {
  const month = '2098-08';
  async function create(op: string, data: object) {
    const response = await request.post('/api/command', { data: { op, data } });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  }
  const preparationGoalId = await create('goal.save', { title: '材料准备', month });
  const goalId = await create('goal.save', { title: '提交报告', month });
  const id = await create('condition.save', {
    title: '阶段条件',
    month,
    goalId,
    preparationGoalId,
    status: 'waiting',
  });
  const key = 'condition-' + id;
  await page.goto('/#workflow');
  const view = page.locator('.workflow-scroll');
  const card = page.locator(`[data-workflow-node="${key}"]`);
  await card.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.addStyleTag({
    content: `.workflow-lines [data-from="${key}"] .workflow-edge,
              .workflow-lines [data-to="${key}"] .workflow-edge {
                stroke: magenta; stroke-dasharray: none; stroke-width: 3px;
              }
              .workflow-lines .arrow-head.condition { fill: magenta; }`,
  });
  const checkPorts = async () => {
    const gap = await card.evaluate(async (el, key) => {
      const path = (attr: string) => {
        const edge = document.querySelector(`[data-${attr}="${key}"] .workflow-edge`);
        if (!(edge instanceof SVGPathElement)) throw new Error('Expected a condition wire');
        return edge;
      };
      const incoming = path('to');
      const outgoing = path('from');
      let worst = 0;
      for (let frame = 0; frame < 8; frame++) {
        await new Promise(requestAnimationFrame);
        const rect = el.getBoundingClientRect();
        const y = rect.y + rect.height / 2;
        const incomingMatrix = incoming.getScreenCTM();
        const outgoingMatrix = outgoing.getScreenCTM();
        if (!incomingMatrix || !outgoingMatrix) throw new Error('Expected visible connectors');
        const end = incoming
          .getPointAtLength(incoming.getTotalLength())
          .matrixTransform(incomingMatrix);
        const start = outgoing.getPointAtLength(0).matrixTransform(outgoingMatrix);
        worst = Math.max(
          worst,
          Math.hypot(end.x - rect.left, end.y - y),
          Math.hypot(start.x - rect.right, start.y - y),
        );
      }
      return worst;
    }, key);
    expect(gap).toBeLessThan(2);
    const rect = await bounds(card);
    const y = Math.round(rect.y + rect.height / 2) - 3;
    expect(
      await paintedMarkers(page, [
        { x: Math.floor(rect.x) - 8, y, width: 7, height: 7 },
        { x: Math.ceil(rect.x + rect.width) + 1, y, width: 7, height: 7 },
      ]),
    ).toEqual([true, true]);
  };
  await checkPorts();
  const viewport = await bounds(view);
  for (const direction of [1, -1]) {
    const edge = direction === 1 ? viewport.y + viewport.height : viewport.y;
    const start = await bounds(card);
    const x = Math.round(start.x + start.width * 0.35);
    const y = Math.round(start.y + start.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, Math.round(edge + 20 * direction), { steps: 10 });
    await checkPorts();
    const dropY = Math.round(edge - 15 * direction);
    await page.mouse.move(x, dropY, { steps: 4 });
    await checkPorts();
    await page.mouse.up();
    await checkPorts();
    const released = await bounds(card);
    expect(Math.abs(released.y + (y - start.y) - dropY)).toBeLessThan(2);
    expect(Math.abs(released.x - start.x)).toBeLessThan(2);
  }
});

test('scroll the native viewport throughout a long drag and release in the middle without moving the diagram', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/command', {
    data: {
      op: 'group.save',
      data: { title: '持续边缘滚动', month: '2044-06', count: 2, goalIds: [] },
    },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  await page.goto('/#groups/' + id);
  const view = page.locator('.workflow-scroll');
  const card = view.locator('.workflow-node').first();
  await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const viewport = await bounds(view);
  const middle = Math.round(viewport.y + viewport.height / 2);
  const sample = () =>
    view.evaluate((box) => {
      const [held, neighbor] = box.querySelectorAll('.workflow-node');
      const point = (node: Element) => {
        const { x, y } = node.getBoundingClientRect();
        return { x, y };
      };
      return {
        card: point(held),
        neighbor: point(neighbor),
        scrollTop: box.scrollTop,
        extent: box.scrollHeight,
        diagramHeight: box.querySelector('.workflow-sheet')!.getBoundingClientRect().height,
      };
    });
  async function grab() {
    const rect = await bounds(card);
    const x = Math.round(rect.x + rect.width * 0.32);
    const y = Math.round(rect.y + rect.height * 0.6);
    expect(
      await card.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y }),
    ).toBe(true);
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { x, offsetY: y - rect.y };
  }
  for (const direction of [1, -1]) {
    const { x, offsetY } = await grab();
    const start = await sample();
    const edge = direction === 1 ? viewport.y + viewport.height + 12 : viewport.y - 12;
    await page.mouse.move(x, Math.round(edge), { steps: 12 });
    await expect
      .poll(async () => direction * (start.neighbor.y - (await sample()).neighbor.y), {
        intervals: [32],
      })
      .toBeGreaterThan(direction === 1 ? 1450 : 1050);
    const atEdge = await sample();
    if (direction === 1) {
      // As the card heads into new rows, the scrollbar must show both the travel and the new extent.
      expect.soft(atEdge.scrollTop - start.scrollTop).toBeGreaterThan(600);
      expect.soft(atEdge.extent - start.extent).toBeGreaterThan(300);
    } else {
      // The same card defined the old bottom. Pulling it back up must shrink the sheet before release.
      expect.soft(start.diagramHeight - atEdge.diagramHeight).toBeGreaterThan(700);
    }
    await page.mouse.move(x, middle, { steps: 8 });
    await expect
      .poll(async () => Math.abs((await sample()).card.y + offsetY - middle))
      .toBeLessThan(2);
    const before = await sample();
    await page.mouse.up();
    // Include the first painted frames after the drag has returned to the native scrollport.
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const after = await sample();
      expect
        .soft(Math.hypot(after.card.x - before.card.x, after.card.y - before.card.y))
        .toBeLessThan(2);
      expect
        .soft(
          Math.hypot(after.neighbor.x - before.neighbor.x, after.neighbor.y - before.neighbor.y),
        )
        .toBeLessThan(2);
      expect.soft(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThan(2);
      expect.soft(Math.abs(after.extent - before.extent)).toBeLessThan(2);
      expect.soft(Math.abs(after.diagramHeight - before.diagramHeight)).toBeLessThan(2);
    }
  }
  await grab();
  await page.mouse.up();
});

test('carry a card around all four corners, preserve the drop through reversals and fit a saved negative layout', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/command', {
    data: {
      op: 'group.save',
      data: { title: '四向画布', month: '2046-02', count: 2, goalIds: [] },
    },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  await page.goto('/#groups/' + id);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const view = diagram.locator('.workflow-scroll');
  const nodes = view.locator('.workflow-node');
  const card = nodes.first();
  const witness = nodes.nth(1);
  const tick = diagram.locator('.workflow-ruler-tick');
  await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const viewport = await bounds(view);
  const center = {
    x: Math.round(viewport.x + viewport.width / 2),
    y: Math.round(viewport.y + viewport.height / 2),
  };
  const nativeWitness = await bounds(witness);
  const monthOffset = nativeWitness.x + nativeWitness.width / 2 - (await bounds(tick)).x;
  const spacing = () =>
    nodes.evaluateAll(([held, other]) => {
      const a = held.getBoundingClientRect(),
        b = other.getBoundingClientRect();
      return { x: a.left - b.left, y: a.top - b.top };
    });
  await page.addStyleTag({
    content: `.workflow-node:first-of-type::after {
    content: ''; position: absolute; top: 65%; left: 30%; translate: -50% -50%; width: 6px; height: 6px;
    background: magenta; pointer-events: none;
  }`,
  });

  // End above and left of the original layout after crossing both axes in both directions.
  for (const [dx, dy, travel] of [
    [-1, -1, 850],
    [1, 1, 1150],
    [-1, 1, 400],
    [1, -1, 400],
    [-1, -1, 1450],
  ]) {
    const start = await bounds(card);
    const x = Math.round(start.x + start.width * 0.3),
      y = Math.round(start.y + start.height * 0.65);
    const offset = { x: x - start.x, y: y - start.y };
    const target = {
      x: Math.round(dx < 0 ? viewport.x - 14 : viewport.x + viewport.width + 14),
      y: Math.round(dy < 0 ? viewport.y - 14 : viewport.y + viewport.height + 14),
    };
    expect(
      await card.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y }),
    ).toBe(true);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    const motion = await nodes.evaluateAll(
      async ([held, other], { dx, dy, travel, target, offset }) => {
        const initial = other.getBoundingClientRect();
        let previous = initial,
          progress = 0,
          grabError = 0,
          largestStep = 0;
        const deadline = performance.now() + 5000;
        while (performance.now() < deadline && progress <= travel) {
          await new Promise(requestAnimationFrame);
          const r = held.getBoundingClientRect(),
            w = other.getBoundingClientRect();
          grabError = Math.max(
            grabError,
            Math.hypot(r.x + offset.x - target.x, r.y + offset.y - target.y),
          );
          largestStep = Math.max(largestStep, Math.hypot(w.x - previous.x, w.y - previous.y));
          progress = Math.min(dx * (initial.x - w.x), dy * (initial.y - w.y));
          previous = w;
        }
        return { progress, grabError, largestStep };
      },
      { dx, dy, travel, target, offset },
    );
    expect(motion.progress).toBeGreaterThan(travel);
    expect(motion.grabError).toBeLessThan(2);
    expect(motion.largestStep).toBeLessThan(start.width);
    expect(await paintedMarkers(page, [{ ...target, width: 1, height: 1 }])).toEqual([true]);
    await page.mouse.move(center.x, center.y, { steps: 8 });
    await expect
      .poll(async () => {
        const rect = await bounds(card);
        return Math.hypot(rect.x + offset.x - center.x, rect.y + offset.y - center.y);
      })
      .toBeLessThan(2);
    const neighborBefore = await bounds(witness);
    await page.mouse.up();
    const error = await nodes.evaluateAll(
      async ([held, other], { center, offset, neighborBefore }) => {
        let worst = 0;
        for (let frame = 0; frame < 4; frame++) {
          await new Promise(requestAnimationFrame);
          const r = held.getBoundingClientRect(),
            w = other.getBoundingClientRect();
          worst = Math.max(
            worst,
            Math.hypot(r.x + offset.x - center.x, r.y + offset.y - center.y),
            Math.hypot(w.x - neighborBefore.x, w.y - neighborBefore.y),
          );
        }
        return worst;
      },
      { center, offset, neighborBefore },
    );
    expect(error).toBeLessThan(2);
    if (dx === dy) {
      const p = await spacing();
      expect(dx * p.x).toBeGreaterThan(100);
      expect(dy * p.y).toBeGreaterThan(100);
    }
  }

  const saved = await spacing();
  await diagram.getByRole('button', { name: '修改', exact: true }).click();
  await page.reload();
  await expect(nodes).toHaveCount(2);
  await expect
    .poll(spacing)
    .toEqual({ x: expect.closeTo(saved.x, 1), y: expect.closeTo(saved.y, 1) });
  await diagram.getByRole('button', { name: '适合全图' }).click();
  const fitted = await bounds(view);
  for (const node of [card, witness]) {
    const r = await bounds(node);
    expect(r.x).toBeGreaterThanOrEqual(fitted.x);
    expect(r.y).toBeGreaterThanOrEqual(fitted.y);
    expect(r.x + r.width).toBeLessThanOrEqual(fitted.x + fitted.width);
    expect(r.y + r.height).toBeLessThanOrEqual(fitted.y + fitted.height);
  }
  // The month's original column stays aligned with its unmoved node after leftward growth and fitting.
  const scale = (await spacing()).x / saved.x;
  const reference = await bounds(witness);
  await expect
    .poll(async () =>
      Math.abs((await bounds(tick)).x + monthOffset * scale - (reference.x + reference.width / 2)),
    )
    .toBeLessThan(2);
});
