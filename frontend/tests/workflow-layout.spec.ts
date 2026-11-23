import { expect, test, type Locator } from '@playwright/test';

function position(node: Locator) {
  return node.evaluate((el) => {
    if (!(el instanceof HTMLButtonElement)) throw new Error('Expected a workflow card');
    return { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  });
}

async function expectPorts(edge: Locator, source: Locator, destination: Locator) {
  const [a, b, wire] = await Promise.all([
    position(source),
    position(destination),
    edge.evaluate((el) => {
      if (!(el instanceof SVGPathElement)) throw new Error('Expected a connector');
      const length = el.getTotalLength();
      const at = (distance: number) => {
        const { x, y } = el.getPointAtLength(distance);
        return { x, y };
      };
      return { start: at(0), outgoing: at(0.5), incoming: at(length - 0.5), end: at(length) };
    }),
  ]);
  expect(wire.start.x).toBeCloseTo(a.x + a.width, 1);
  expect(wire.start.y).toBeCloseTo(a.y + a.height / 2, 1);
  expect(wire.outgoing.x).toBeGreaterThan(wire.start.x);
  expect(wire.end.x).toBeCloseTo(b.x, 1);
  expect(wire.end.y).toBeCloseTo(b.y + b.height / 2, 1);
  expect(wire.incoming.x).toBeLessThan(wire.end.x);
}

test('keep right-to-left ports and restore the last chosen baseline across reloads', async ({
  page,
  request,
}) => {
  const goal = await request.post('/api/command', {
    data: { op: 'goal.save', data: { title: '布局基准目标', month: '2029-10' } },
  });
  await expect(goal).toBeOK();
  const goalId: number = (await goal.json()).id;
  const action = await request.post('/api/command', {
    data: {
      op: 'action.save',
      data: { title: '布局基准行动', month: '2029-09', goalIds: [goalId] },
    },
  });
  await expect(action).toBeOK();
  const actionId: number = (await action.json()).id;
  const from = `action-${actionId}`,
    to = `goal-${goalId}`;
  // Start with an actual v1 payload. A first restore should return to this custom arrangement.
  await page.goto('/');
  await page.evaluate(
    ({ from, to }) => {
      localStorage.setItem(
        'mypath.workflow.layout.v1',
        JSON.stringify({
          nodes: { [from]: { x: 66, y: 240 }, [to]: { x: 300, y: 240 } },
          size: null,
        }),
      );
    },
    { from, to },
  );
  await page.goto('/#workflow');
  const source = page.locator(`[data-workflow-node="${from}"]`);
  const destination = page.locator(`[data-workflow-node="${to}"]`);
  const edge = page.locator(`[data-from="${from}"][data-to="${to}"] .workflow-edge`);
  await expect(source).toBeVisible();
  await expectPorts(edge, source, destination);
  const original = await position(source);
  const restore = page.getByRole('button', { name: '恢复', exact: true });
  await source.press('ArrowDown');
  await restore.click();
  expect(await position(source)).toEqual(original);
  for (let i = 0; i < 7; i++) await source.press('Shift+ArrowRight');
  const baseline = await position(source);
  expect(baseline.x).toBeGreaterThan((await position(destination)).x);
  await expectPorts(edge, source, destination);
  await page.getByRole('button', { name: '修改', exact: true }).click();
  await expect(restore).toBeDisabled();
  await source.press('Shift+ArrowDown');
  await expectPorts(edge, source, destination);
  expect(await position(source)).not.toEqual(baseline);
  await page.reload();
  await expect(source).toBeVisible();
  expect(await position(source)).toEqual(baseline);
  await page.getByRole('button', { name: '恢复原生排列' }).click();
  const native = await position(source);
  expect(native).not.toEqual(baseline);
  await page.reload();
  await expect(source).toBeVisible();
  expect(await position(source)).toEqual(baseline);
  await page.getByRole('button', { name: '恢复原生排列' }).click();
  await restore.click();
  expect(await position(source)).toEqual(baseline);
  await expectPorts(edge, source, destination);
  await page.reload();
  await expect(source).toBeVisible();
  expect(await position(source)).toEqual(baseline);

  await destination.press('ArrowDown');
  const otherWorking = await position(destination);
  await source.press('ArrowDown');
  const oneNodeBaseline = await position(source);
  const toggle = page.getByRole('button', { name: '布局基准行动节点选项', exact: true });
  const options = page.getByRole('group', { name: '布局基准行动的操作', exact: true });
  await toggle.click();
  await options.getByRole('button', { name: '修改', exact: true }).click();
  await source.press('Shift+ArrowRight');
  await toggle.click();
  await options.getByRole('button', { name: '恢复', exact: true }).click();
  expect(await position(source)).toEqual(oneNodeBaseline);
  expect(await position(destination)).toEqual(otherWorking);
  await page.reload();
  await expect(source).toBeVisible();
  expect(await position(source)).toEqual(oneNodeBaseline);
  expect(await position(destination)).not.toEqual(otherWorking);
  await page.getByRole('button', { name: '恢复原生排列' }).click();
  await page.getByRole('button', { name: '修改', exact: true }).click();
  await page.reload();
  await expect(source).toBeVisible();
  expect(await position(source)).toEqual(native);
  await expect(restore).toBeDisabled();
});
