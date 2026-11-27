import { expect, test } from '@playwright/test';

test('reduce cards to actionable markers, keep arrows attached, and restore details on zoom in', async ({
  page,
  request,
}) => {
  async function save(op: string, data: object) {
    const response = await request.post('/api/command', { data: { op, data } });
    await expect(response).toBeOK();
    return Number((await response.json()).id);
  }
  const month = '2049-02';
  const groupId = await save('group.save', { title: '缩放检查组', month, count: 0, goalIds: [] });
  const member = async (title: string) =>
    'action-' + (await save('action.save', { title, month, groupId, goalIds: [] }));
  const a = await member('校对样品');
  const b = await member('签收样品');
  await save('dependency.save', { from: a, to: b });
  await page.goto('/#groups/' + groupId);
  const diagram = page.getByRole('region', { name: '组内关系图' });
  const source = diagram.locator(`[data-workflow-node="${a}"]`);
  const target = diagram.locator(`[data-workflow-node="${b}"]`);
  const connection = diagram.locator(`[data-from="${a}"][data-to="${b}"]`);
  const zoomOut = diagram.getByRole('button', { name: '缩小', exact: true });
  const zoomIn = diagram.getByRole('button', { name: '放大', exact: true });
  const checkPorts = async () => {
    const endPoints = await connection.locator('.workflow-edge').evaluate((path) => {
      if (!(path instanceof SVGPathElement)) throw new Error('Missing wire');
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('Missing transform');
      const start = path.getPointAtLength(0).matrixTransform(matrix);
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
      return { sx: start.x, sy: start.y, ex: end.x, ey: end.y };
    });
    const [from, to] = await Promise.all([source.boundingBox(), target.boundingBox()]);
    if (!from || !to) throw new Error('Missing markers');
    expect(Math.abs(endPoints.sx - (from.x + from.width))).toBeLessThan(1.5);
    expect(Math.abs(endPoints.sy - (from.y + from.height / 2))).toBeLessThan(1.5);
    expect(Math.abs(endPoints.ex - to.x)).toBeLessThan(1.5);
    expect(Math.abs(endPoints.ey - (to.y + to.height / 2))).toBeLessThan(1.5);
  };
  await expect(source.locator('time')).toBeVisible();
  await zoomOut.click();
  await expect(source.locator('time')).toBeHidden();
  await expect(source.locator('.workflow-status')).toBeVisible();
  await zoomOut.click();
  await expect(source.locator('strong')).toBeVisible();
  await expect(source.locator('.workflow-status')).toBeHidden();
  await checkPorts();
  for (let i = 0; i < 3; i++) await zoomOut.click();
  await expect(source.locator('strong')).toBeHidden();
  await expect(source).toHaveAccessibleName(/校对样品/);
  await source.scrollIntoViewIfNeeded();
  const square = await source.boundingBox();
  if (!square) throw new Error('Missing source marker');
  expect(square.width).toBeCloseTo(square.height);
  expect(square.width).toBeGreaterThan(15);
  expect(square.width).toBeLessThan(25);
  await checkPorts();
  const x = square.x + square.width / 2;
  const y = square.y + square.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 26, y + 17, { steps: 5 });
  await page.mouse.up();
  const moved = await source.boundingBox();
  if (!moved) throw new Error('Missing dragged marker');
  expect(Math.abs(moved.x - square.x - 26)).toBeLessThan(1.5);
  expect(Math.abs(moved.y - square.y - 17)).toBeLessThan(1.5);
  await checkPorts();
  await source.click();
  await expect(diagram.getByRole('region', { name: '选中节点详情' })).toContainText('校对样品');
  await target.click({ button: 'right' });
  await diagram.getByRole('button', { name: '取消指向', exact: true }).click();
  await connection.press('Enter');
  const dialog = page.getByRole('dialog', { name: '确认取消指向' });
  await expect(dialog).toContainText('校对样品 → 签收样品');
  await dialog.getByRole('button', { name: '确认取消指向' }).click();
  await expect(connection).toHaveCount(0);
  await source.click({ button: 'right' });
  await diagram.getByRole('button', { name: '连线', exact: true }).click();
  await diagram.getByRole('button', { name: '正向（指向后置）' }).click();
  await target.click();
  await expect(connection).toHaveCount(1);
  await checkPorts();
  for (let i = 0; i < 5; i++) await zoomIn.click();
  await expect(source.locator('time')).toBeVisible();
  await expect(source.locator('.workflow-status')).toBeVisible();
  await expect(source.locator('strong')).toBeVisible();
  await checkPorts();
});
