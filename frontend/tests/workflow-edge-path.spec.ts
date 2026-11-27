import { expect, test } from '@playwright/test';
import { edgePath } from '../src/workflowEdgePath';
import { cardHeight, cardWidth } from '../src/workflowGraph';

test('wires leave and enter horizontally, bending smoothly around both cards', async ({ page }) => {
  const source = { x: 390, y: 1050 };
  const right = source.x + cardWidth;
  const cases = [
    { x: right + 1, y: source.y },
    { x: right + 1, y: source.y + 260 },
    { x: right, y: source.y - cardHeight },
    { x: right + 70, y: source.y - 980 },
    { x: 48, y: source.y },
    { x: 48, y: source.y + 8 },
    { x: 48, y: source.y - 980 },
    { x: 48, y: source.y + 980 },
  ];
  for (const target of cases) {
    const wire = await page.evaluate(
      ({ d, source, target, cardWidth, cardHeight }) => {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);
        const length = path.getTotalLength();
        const at = (t: number) => path.getPointAtLength(t);
        const point = ({ x, y }: DOMPoint) => ({ x, y });
        let minCosine = 1;
        let entersCard = false;
        for (let t = 2; t <= length - 2; t += 2) {
          const before = at(t - 2);
          const p = at(t);
          const after = at(t + 2);
          const dx = p.x - before.x;
          const dy = p.y - before.y;
          const ex = after.x - p.x;
          const ey = after.y - p.y;
          minCosine = Math.min(
            minCosine,
            (dx * ex + dy * ey) / (Math.hypot(dx, dy) * Math.hypot(ex, ey)),
          );
          if (
            [source, target].some(
              ({ x, y }) =>
                p.x > x + 0.1 &&
                p.x < x + cardWidth - 0.1 &&
                p.y > y + 0.1 &&
                p.y < y + cardHeight - 0.1,
            )
          )
            entersCard = true;
        }
        const step = Math.min(2, length / 4);
        return {
          length,
          start: point(at(0)),
          out: point(at(step)),
          end: point(at(length)),
          incoming: point(at(length - step)),
          minCosine,
          entersCard,
        };
      },
      { d: edgePath(source, target), source, target, cardWidth, cardHeight },
    );
    expect(wire.start).toEqual({ x: right, y: source.y + cardHeight / 2 });
    expect(wire.end).toEqual({ x: target.x, y: target.y + cardHeight / 2 });
    expect(wire.out.x).toBeGreaterThan(wire.start.x);
    expect(wire.incoming.x).toBeLessThan(wire.end.x);
    expect(Math.abs(wire.out.y - wire.start.y)).toBeLessThan(0.35);
    expect(Math.abs(wire.incoming.y - wire.end.y)).toBeLessThan(0.35);
    expect(wire.minCosine, JSON.stringify(target)).toBeGreaterThan(0.95);
    expect(wire.entersCard, JSON.stringify(target)).toBe(false);
    if (target.x > right && target.y === source.y)
      expect(wire.length).toBeCloseTo(target.x - right);
  }
});
