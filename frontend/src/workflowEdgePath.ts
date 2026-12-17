import { cardHeight, cardWidth, columnWidth, rowHeight } from './workflowGraph';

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
  split = false,
) {
  const start = source.x + width;
  const end = target.x;
  const y1 = source.y + height / 2;
  const y2 = target.y + height / 2;
  const gap = end - start;
  const rise = Math.abs(y2 - y1);
  const spansColumns = Math.round(target.x - source.x) >= 2 * columnWidth;
  const move = `M ${start} ${y1}`;

  if (gap > 0 || (gap === 0 && rise >= height)) {
    // A common action divides early, follows the destination track, then
    // turns in. Keep both end tangents horizontal for the card ports.
    if (split && spansColumns) {
      // Stay between rows, including when a direct contribution skips
      // intermediate actions on the same row.
      const turn = Math.min(gap * 0.45, columnWidth - width);
      const lane =
        rise > 2 * rowHeight
          ? y1 + Math.sign(y2 - y1) * (rowHeight / 2)
          : y2 + (Math.sign(y1 - y2) || 1) * (rowHeight / 2);
      return `${move} C ${start + turn * 0.4} ${y1}, ${start + turn * 0.46} ${lane}, ${start + turn} ${lane} H ${end - turn} C ${end - turn * 0.45} ${lane}, ${end - turn * 0.32} ${y2}, ${end} ${y2}`;
    }
    if (rise === 0) return `${move} H ${end}`;
    // A long feeder stays on its own row until it approaches the goal.
    if (spansColumns) {
      const turn = Math.min(gap, columnWidth - width + (cardWidth - width) * 0.35);
      return `${move} H ${end - turn} C ${end - turn * 0.45} ${y1}, ${end - turn * 0.55} ${y2}, ${end} ${y2}`;
    }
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
