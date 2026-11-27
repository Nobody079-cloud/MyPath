import { cardHeight, cardWidth } from './workflowGraph';

type Point = { x: number; y: number };

// Two quarter-circles keep the turn radius constant even across widely separated rows.
function turn(x: number, fromY: number, toY: number, side: -1 | 1) {
  const direction = Math.sign(toY - fromY);
  const radius = Math.min(32, Math.abs(toY - fromY) / 2);
  const sweep = side === direction ? 1 : 0;
  const arc = `A ${radius} ${radius} 0 0 ${sweep}`;
  const outerX = x + side * radius;
  return `${arc} ${outerX} ${fromY + direction * radius} V ${toY - direction * radius} ${arc} ${x} ${toY}`;
}

export function edgePath(
  source: Point,
  target: Point,
  { width, height } = { width: cardWidth, height: cardHeight },
) {
  const start = source.x + width;
  const end = target.x;
  const y1 = source.y + height / 2;
  const y2 = target.y + height / 2;
  const gap = end - start;
  const rise = Math.abs(y2 - y1);
  const move = `M ${start} ${y1}`;

  if (gap > 0 || (gap === 0 && rise >= height)) {
    if (rise === 0) return `${move} H ${end}`;
    // Separate rows leave room for wider curves even if their ports nearly line up.
    const bend =
      rise >= height
        ? Math.min(112, Math.max(gap / 2, Math.sqrt(24 * rise)))
        : Math.min(112, gap / 2);
    return `${move} C ${start + bend} ${y1}, ${end - bend} ${y2}, ${end} ${y2}`;
  }

  const lane = rise >= height + 24 ? (y1 + y2) / 2 : Math.max(y1, y2) + height / 2 + 16;
  return `${move} ${turn(start, y1, lane, 1)} H ${end} ${turn(end, lane, y2, -1)}`;
}
