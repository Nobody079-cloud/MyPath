import { useEffect, useState, type RefObject } from 'react';
import { useLanguage } from './Language';
import { monthText } from './i18n';
import type { WorkflowGraph } from './workflowGraph';

type Span = { date: string; x: number; end: number };

function visibleLabels(spans: Span[], width: number, gap: number) {
  const labels: { date: string; x: number }[] = [];
  let next = 0;
  for (const [i, span] of spans.entries()) {
    if (span.end <= 0 || span.x >= width) continue;
    // A clipped sliver of the preceding period must not hide the new year's label.
    if (span.x < 0 && span.end < gap / 2 && (spans[i + 1]?.x ?? width) < width) continue;
    // A month with many columns keeps its label when the first column scrolls away.
    const x = Math.max(0, span.x);
    if (x < next) continue;
    labels.push({ date: span.date, x });
    next = x + gap;
  }
  return labels;
}

export function WorkflowRuler({
  headers,
  yearsOnly,
  gutter,
  zoom,
  scroller,
  camera,
}: {
  headers: WorkflowGraph['headers'];
  yearsOnly: boolean;
  gutter: number;
  zoom: number;
  scroller: RefObject<HTMLDivElement | null>;
  camera: { x: number; y: number };
}) {
  const { locale, t } = useLanguage();
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [scroller]);
  const months: Span[] = [];
  const years: Span[] = [];
  const project = (x: number) => (x + gutter - camera.x) * zoom;
  for (const [i, h] of headers.entries()) {
    const x = project(h.x);
    const end = project(headers[i + 1]?.x ?? h.x + h.width);
    months.push({ date: h.month, x, end });
    const year = h.month.slice(0, 4);
    const last = years.at(-1);
    if (last?.date === year) last.end = end;
    else years.push({ date: year, x, end });
  }
  const yearLabels = visibleLabels(years, width, 48);
  // Close month marks remain accurate ticks. Labels thin by available pixels, then give way to years.
  const monthLabels = yearsOnly ? [] : visibleLabels(months, width, 112);
  const first = months[0],
    last = months.at(-1);
  const offscreen = first && first.x >= width ? first : last && last.end <= 0 ? last : null;
  return (
    <div
      className="workflow-ruler"
      role="group"
      aria-label={t('图示时间尺')}
      data-density={monthLabels.length ? 'months' : 'years'}
      hidden={!headers.length}
    >
      {yearLabels.map(({ date, x }) => (
        <time className="workflow-ruler-year" dateTime={date} key={date} style={{ left: x }}>
          {date}
        </time>
      ))}
      {monthLabels.map(({ date, x }) => (
        <time
          className="workflow-ruler-month"
          dateTime={date}
          data-workflow-month={date}
          key={date}
          style={{ left: x }}
        >
          {monthText(locale, date, locale === 'en' ? 'tile' : 'month')}
        </time>
      ))}
      {months
        .filter(({ x }) => x >= 0 && x < width)
        .map(({ date, x }) => (
          <i className="workflow-ruler-tick" aria-hidden="true" key={date} style={{ left: x }} />
        ))}
      {width > 0 && offscreen && (
        <time
          className={
            'workflow-ruler-offscreen ' +
            (offscreen === first && first.x >= width ? 'after' : 'before')
          }
          dateTime={offscreen.date}
        >
          {yearsOnly ? offscreen.date.slice(0, 4) : monthText(locale, offscreen.date)}
        </time>
      )}
    </div>
  );
}
