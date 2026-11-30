import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import './canvasViewport.css';

type Point = { x: number; y: number };
const maxZoom = 4;

function fitZoom(box: HTMLDivElement, world: HTMLDivElement) {
  // CanvasSheet supplies logical dimensions; measuring the scaled box can round the fit limit.
  return Math.min(
    1,
    Math.max(1, box.clientWidth - 12) / parseFloat(world.style.width),
    Math.max(1, box.clientHeight - 12) / parseFloat(world.style.height),
  );
}

export function CanvasSheet({
  sheet,
  scroller,
  topInset,
  zoom,
  width,
  height,
  children,
}: {
  sheet: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  topInset: number;
  zoom: number;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const previousInset = useRef(topInset);
  const insetPixels = Math.ceil(topInset * zoom);
  // Grow the sheet above logical zero without moving the other nodes under the pointer.
  useLayoutEffect(() => {
    const delta = insetPixels - Math.ceil(previousInset.current * zoom);
    if (delta) scroller.current?.scrollBy(0, delta);
    previousInset.current = topInset;
  }, [scroller, topInset, zoom, insetPixels]);
  return (
    <div className="workflow-world">
      <div
        className="workflow-sheet"
        ref={sheet}
        style={{ width, height: height + topInset, paddingTop: insetPixels / zoom }}
      >
        {children}
      </div>
    </div>
  );
}

export function useCanvasViewport() {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [minZoom, setMinZoom] = useState(0.1);
  const pan = useRef<{ id: number; start: Point; scroll: Point; moved: boolean } | null>(null);
  const dragged = useRef(false);

  useLayoutEffect(() => {
    const box = scroller.current;
    const world = sheet.current;
    if (!box || !world) return;
    // Show the diagram origin, leaving room around small diagrams for panning.
    const origin = world.getBoundingClientRect();
    const viewport = box.getBoundingClientRect();
    box.scrollBy(origin.left - viewport.left, origin.top - viewport.top);
    const measureMinimum = () => setMinZoom(Math.min(0.1, fitZoom(box, world)));
    measureMinimum();
    const observer = new ResizeObserver(measureMinimum);
    observer.observe(box);
    observer.observe(world, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  function changeZoom(factor: number | 'fit', anchor?: Point) {
    const box = scroller.current;
    const world = sheet.current;
    if (!box || !world) return;
    const current = Number(world.style.zoom || 1);
    const rect = world.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    const center = { x: view.left + box.clientWidth / 2, y: view.top + box.clientHeight / 2 };
    const fit = fitZoom(box, world);
    // Resizing can raise the minimum above the current view. Zooming out must not enlarge it.
    const lower = Math.min(0.1, fit, current);
    const next = factor === 'fit' ? fit : Math.max(lower, Math.min(maxZoom, current * factor));
    const target = anchor ?? center;
    const point =
      factor === 'fit'
        ? { x: rect.width / (2 * current), y: rect.height / (2 * current) }
        : { x: (target.x - rect.left) / current, y: (target.y - rect.top) / current };
    // Apply size and scroll together; trackpad events can precede the next React paint.
    world.style.zoom = String(next);
    const scaled = world.getBoundingClientRect();
    box.scrollBy(scaled.left + point.x * next - target.x, scaled.top + point.y * next - target.y);
    setZoom(next);
  }

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let gestureScale: number | null = null;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (gestureScale !== null) return;
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.clientHeight : 1;
      // Chromium delivers macOS trackpad pinch as Ctrl+wheel with pixel deltas.
      const delta = event.deltaY * units * 0.01;
      changeZoom(Math.exp(-Math.min(1, Math.max(-1, delta))), {
        x: event.clientX,
        y: event.clientY,
      });
    };
    // WebKit exposes cumulative pinch scale through gesture events.
    const startGesture = (event: Event) => {
      event.preventDefault();
      gestureScale = 1;
    };
    const updateGesture = (event: Event) => {
      if (
        gestureScale === null ||
        !('scale' in event) ||
        typeof event.scale !== 'number' ||
        event.scale <= 0
      )
        return;
      event.preventDefault();
      const anchor =
        'clientX' in event &&
        typeof event.clientX === 'number' &&
        'clientY' in event &&
        typeof event.clientY === 'number'
          ? { x: event.clientX, y: event.clientY }
          : undefined;
      changeZoom(event.scale / gestureScale, anchor);
      gestureScale = event.scale;
    };
    const endGesture = (event: Event) => {
      event.preventDefault();
      gestureScale = null;
    };
    box.addEventListener('gesturestart', startGesture, { passive: false });
    box.addEventListener('gesturechange', updateGesture, { passive: false });
    box.addEventListener('gestureend', endGesture, { passive: false });
    box.addEventListener('wheel', wheel, { passive: false });
    return () => {
      box.removeEventListener('gesturestart', startGesture);
      box.removeEventListener('gesturechange', updateGesture);
      box.removeEventListener('gestureend', endGesture);
      box.removeEventListener('wheel', wheel);
    };
  }, []);

  function startPan(e: PointerEvent<HTMLDivElement>) {
    dragged.current = false;
    if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
    if (
      e.target.closest(
        'button, [role="button"], [data-unlink-target], .workflow-node-menu, a, input, select',
      )
    )
      return;
    const box = e.currentTarget;
    const bounds = box.getBoundingClientRect();
    if (e.clientX >= bounds.left + box.clientWidth || e.clientY >= bounds.top + box.clientHeight)
      return;
    pan.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      scroll: { x: box.scrollLeft, y: box.scrollTop },
      moved: false,
    };
    box.setPointerCapture(e.pointerId);
  }
  function movePan(e: PointerEvent<HTMLDivElement>) {
    const action = pan.current;
    if (action?.id !== e.pointerId) return;
    const dx = e.clientX - action.start.x,
      dy = e.clientY - action.start.y;
    if (!action.moved && Math.hypot(dx, dy) < 3) return;
    action.moved = true;
    e.currentTarget.dataset.panning = 'true';
    e.currentTarget.scrollTo(action.scroll.x - dx, action.scroll.y - dy);
  }
  function endPan(e: PointerEvent<HTMLDivElement>) {
    if (pan.current?.id !== e.pointerId) return;
    dragged.current = pan.current.moved;
    pan.current = null;
    delete e.currentTarget.dataset.panning;
  }
  return {
    zoom,
    canZoomIn: zoom < maxZoom,
    canZoomOut: zoom > minZoom,
    scroller,
    sheet,
    changeZoom,
    panEvents: {
      onPointerDown: startPan,
      onPointerMove: movePan,
      onPointerUp: endPan,
      onPointerCancel: endPan,
      onLostPointerCapture: endPan,
      onClickCapture(e: MouseEvent) {
        if (dragged.current && e.detail > 0) {
          e.stopPropagation();
          dragged.current = false;
        }
      },
    },
  };
}
