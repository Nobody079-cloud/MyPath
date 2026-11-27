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
  sheet,
}: {
  headers: WorkflowGraph['headers'];
  yearsOnly: boolean;
  gutter: number;
  zoom: number;
  scroller: RefObject<HTMLDivElement | null>;
  sheet: RefObject<HTMLDivElement | null>;
}) {
  const { locale, t } = useLanguage();
  const [view, setView] = useState({ left: 0, width: 0 });
  useEffect(() => {
    const box = scroller.current;
    const world = sheet.current;
    if (!box || !world) return;
    const measure = () => {
      const left = world.getBoundingClientRect().left - box.getBoundingClientRect().left;
      const width = box.clientWidth;
      setView((old) => (old.left === left && old.width === width ? old : { left, width }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(world);
    box.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', measure);
    };
  }, [zoom, scroller, sheet]);
  const months: Span[] = [];
  const years: Span[] = [];
  const project = (x: number) => view.left + (x + gutter) * zoom;
  for (const [i, h] of headers.entries()) {
    const x = project(h.x);
    const end = project(headers[i + 1]?.x ?? h.x + h.width);
    months.push({ date: h.month, x, end });
    const year = h.month.slice(0, 4);
    const last = years.at(-1);
    if (last?.date === year) last.end = end;
    else years.push({ date: year, x, end });
  }
  const yearLabels = visibleLabels(years, view.width, 48);
  // Close month marks remain accurate ticks. Labels thin by available pixels, then give way to years.
  const monthLabels = yearsOnly ? [] : visibleLabels(months, view.width, 112);
  const first = months[0],
    last = months.at(-1);
  const offscreen = first && first.x >= view.width ? first : last && last.end <= 0 ? last : null;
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
        .filter(({ x }) => x >= 0 && x < view.width)
        .map(({ date, x }) => (
          <i className="workflow-ruler-tick" aria-hidden="true" key={date} style={{ left: x }} />
        ))}
      {view.width > 0 && offscreen && (
        <time
          className={
            'workflow-ruler-offscreen ' +
            (offscreen === first && first.x >= view.width ? 'after' : 'before')
          }
          dateTime={offscreen.date}
        >
          {yearsOnly ? offscreen.date.slice(0, 4) : monthText(locale, offscreen.date)}
        </time>
      )}
    </div>
  );
}
