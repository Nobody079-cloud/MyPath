import { expect, test } from '@playwright/test';
import type { Action, Condition, Goal, State } from '../src/types';

function action(id: number, title: string, month: string): Action {
  return {
    id,
    title,
    month,
    scheduledMonth: month,
    groupId: null,
    done: false,
    targetAmount: null,
    totalAmount: 0,
    unit: '',
  };
}

function goal(id: number, title: string, month: string): Goal {
  return { id, title, month, purpose: '', expectedMinutes: 0, total: 1, completed: 0, percent: 0 };
}

function waiting(id: number, title: string, preparationGoalId: number, goalId: number): Condition {
  return {
    id,
    title,
    month: '2031-08',
    preparationGoalId,
    goalId,
    status: 'waiting',
    result: '',
  };
}

test('trace both directions through one shared action without following unrelated branches', async ({
  page,
}) => {
  const state: State = {
    groups: [],
    entries: [],
    actions: [
      action(1, '整理实验记录', '2031-01'),
      action(2, '汇总项目经历', '2031-02'),
      action(3, '整理英文简历', '2031-03'),
      action(4, '联系推荐人', '2031-04'),
      action(5, '核对学分', '2031-05'),
    ],
    dependencies: [
      { from: 'action-1', to: 'action-2' },
      { from: 'action-2', to: 'action-3' },
    ],
    goals: [
      goal(1, '确认推荐人', '2031-06'),
      goal(2, '选定交换志愿', '2031-07'),
      goal(3, '提交暑研申请', '2031-09'),
      goal(4, '提交交换申请', '2031-10'),
    ],
    links: [
      { actionId: 3, goalId: 3 },
      { actionId: 3, goalId: 4 },
      { actionId: 4, goalId: 1 },
      { actionId: 5, goalId: 2 },
    ],
    conditions: [waiting(1, '等推荐信送达', 1, 3), waiting(2, '等课程审批', 2, 4)],
  };
  await page.route('**/api/state', (route) => route.fulfill({ json: state }));
  await page.setViewportSize({ width: 720, height: 460 });
  await page.goto('/#workflow');
  const diagram = page.getByRole('region', { name: '规划工作流' });
  const node = (key: string) => diagram.locator(`[data-workflow-node="${key}"]`);
  const shared = node('action-3');
  await expect(shared).toHaveCount(1);
  // The first row is below the fold at 100%. The first frame should show the fork.
  await expect(shared).toHaveAttribute('data-marker', 'shared');
  await expect(shared).toBeInViewport();
  await page.setViewportSize({ width: 720, height: 1000 });
  await diagram.getByRole('button', { name: '适合全图' }).click();
  await expect(shared).toHaveAttribute('data-detail', 'square');
  await expect(diagram.locator('.workflow-node strong:visible')).toHaveCount(0);
  await expect(shared).toHaveAccessibleName(/整理英文简历/);
  await expect(shared).toHaveAttribute('data-marker', 'shared');
  await expect(node('action-1')).toHaveAttribute('data-marker', 'action');
  await expect(node('condition-1')).toHaveAttribute('data-marker', 'condition');
  await expect(node('goal-3')).toHaveAttribute('data-marker', 'goal');
  const rows = await diagram.locator('.workflow-node').evaluateAll((buttons) =>
    Object.fromEntries(
      buttons.map((el) => {
        const rect = el.getBoundingClientRect();
        const glyph = getComputedStyle(el, '::before');
        return [
          el.getAttribute('data-workflow-node')!,
          {
            y: rect.top + rect.height / 2,
            width: parseFloat(glyph.width),
            height: parseFloat(glyph.height),
          },
        ] as const;
      }),
    ),
  );
  for (const glyph of Object.values(rows)) {
    expect(glyph.width).toBeGreaterThan(0);
    expect(glyph.height).toBeCloseTo(glyph.width);
  }
  expect(rows['goal-3'].y).toBeLessThan(rows['goal-4'].y);
  expect(rows['action-3'].y).toBeCloseTo((rows['goal-3'].y + rows['goal-4'].y) / 2, 1);
  expect(rows['action-1'].y).toBeCloseTo(rows['action-3'].y, 1);
  expect(rows['condition-1'].y).toBeCloseTo(rows['goal-3'].y, 1);
  expect(rows['condition-2'].y).toBeCloseTo(rows['goal-4'].y, 1);

  await shared.click();
  await expect(shared).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram.locator('.workflow-selection')).toHaveText('整理英文简历');
  await expect(diagram.locator('[data-from="action-3"]:not(.workflow-muted)')).toHaveCount(2);
  await expect(node('action-1')).not.toHaveClass(/workflow-muted/);
  await expect(node('goal-3')).not.toHaveClass(/workflow-muted/);
  await expect(node('goal-4')).not.toHaveClass(/workflow-muted/);
  await expect(node('condition-1')).toHaveClass(/workflow-muted/);

  await node('action-4').click();
  await expect(node('goal-3')).not.toHaveClass(/workflow-muted/);
  await expect(shared).toHaveClass(/workflow-muted/);
  await expect(diagram.locator('[data-from="condition-1"]')).not.toHaveClass(/workflow-muted/);

  // Tracing a goal backwards must not trace out again from the common action to its sibling.
  await node('goal-3').click();
  await expect(node('action-4')).not.toHaveClass(/workflow-muted/);
  await expect(node('action-1')).not.toHaveClass(/workflow-muted/);
  await expect(node('goal-4')).toHaveClass(/workflow-muted/);
  await expect(diagram.locator('[data-from="action-3"][data-to="goal-4"]')).toHaveClass(
    /workflow-muted/,
  );
  await diagram.locator('.workflow-scroll').click({ position: { x: 8, y: 8 } });
  await expect(diagram.locator('.workflow-muted')).toHaveCount(0);
  await expect(diagram.locator('.workflow-node[aria-pressed="true"]')).toHaveCount(0);

  await shared.press('Enter');
  await shared.press('Escape');
  await expect(diagram.locator('.workflow-selection')).toHaveCount(0);
  await shared.dblclick();
  const details = page.getByRole('dialog', { name: '整理英文简历', exact: true });
  await expect(details).toBeVisible();
  await details.press('Escape');
  await shared.click({ button: 'right' });
  await expect(diagram.getByRole('group', { name: '整理英文简历的操作' })).toBeVisible();
});

test('a direct contribution bypasses the intermediate action on its row', async ({ page }) => {
  const state: State = {
    groups: [],
    entries: [],
    conditions: [],
    actions: [action(1, '读论文', '2031-01'), action(2, '整理引用', '2031-02')],
    goals: [goal(1, '写完综述', '2031-03')],
    dependencies: [{ from: 'action-1', to: 'action-2' }],
    links: [
      { actionId: 1, goalId: 1 },
      { actionId: 2, goalId: 1 },
    ],
  };
  await page.route('**/api/state', (route) => route.fulfill({ json: state }));
  await page.goto('/#workflow');
  const diagram = page.getByRole('region', { name: '规划工作流' });
  const intermediate = diagram.locator('[data-workflow-node="action-2"]');
  await expect(intermediate.locator('strong')).toBeVisible();
  await diagram.getByRole('button', { name: '适合全图' }).click();
  await expect(intermediate).toHaveAttribute('data-marker', 'action');
  const distance = await diagram
    .locator('[data-from="action-1"][data-to="goal-1"] .workflow-edge')
    .evaluate((path: SVGPathElement) => {
      const p = path
        .getPointAtLength(path.getTotalLength() / 2)
        .matrixTransform(path.getScreenCTM()!);
      const rect = document
        .querySelector('[data-workflow-node="action-2"]')!
        .getBoundingClientRect();
      return Math.abs(p.y - (rect.y + rect.height / 2)) - rect.height / 2;
    });
  expect(distance).toBeGreaterThan(0);
  await diagram.getByRole('button', { name: '缩小', exact: true }).click();
  await expect(intermediate.locator('strong')).toBeHidden();
  await diagram.getByRole('button', { name: '放大', exact: true }).click();
  await expect(intermediate.locator('strong')).toBeVisible();
});
