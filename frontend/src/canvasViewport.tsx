import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import './canvasViewport.css';

type Point = { x: number; y: number };
const maxZoom = 4;

type Bounds = { left: number; top: number; right: number; bottom: number };
type Size = { width: number; height: number };

function fitZoom(box: HTMLDivElement, bounds: Bounds) {
  return Math.min(
    1,
    Math.max(1, box.clientWidth - 12) / Math.max(1, bounds.right - bounds.left),
    Math.max(1, box.clientHeight - 12) / Math.max(1, bounds.bottom - bounds.top),
  );
}

export function CanvasScrollport({
  scroller,
  overhang,
  children,
  ...props
}: ComponentPropsWithoutRef<'div'> & {
  scroller: RefObject<HTMLDivElement | null>;
  overhang: boolean;
}) {
  return (
    <div className="workflow-stage" data-overhang={overhang ? '' : undefined}>
      <div ref={scroller} className="workflow-scroll" role="region" tabIndex={0} {...props}>
        {children}
      </div>
    </div>
  );
}

export function CanvasSheet({
  sheet,
  scroller,
  bounds,
  zoom,
  camera,
  overhang,
  children,
}: {
  sheet: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  bounds: Bounds;
  zoom: number;
  camera: Point;
  overhang: (Point & Size) | null;
  children: ReactNode;
}) {
  const box = scroller.current;
  const left = overhang ? Math.min(0, (overhang.x - camera.x) * zoom) : 0;
  const top = overhang ? Math.min(0, (overhang.y - camera.y) * zoom) : 0;
  const right =
    overhang && box
      ? Math.min(0, box.clientWidth - (overhang.x + overhang.width - camera.x) * zoom)
      : 0;
  const bottom =
    overhang && box
      ? Math.min(0, box.clientHeight - (overhang.y + overhang.height - camera.y) * zoom)
      : 0;
  return (
    <div className="workflow-scroll-spacer">
      <div
        className="workflow-viewport-layer"
        data-outside={left < 0 || top < 0 || right < 0 || bottom < 0 ? '' : undefined}
        style={{
          clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`,
        }}
      >
        <div
          className="workflow-scene"
          style={{
            transform: `translate(${-camera.x * zoom}px, ${-camera.y * zoom}px) scale(${zoom})`,
          }}
        >
          <div
            ref={sheet}
            className="workflow-sheet"
            style={{
              left: bounds.left,
              top: bounds.top,
              width: bounds.right - bounds.left,
              height: bounds.bottom - bounds.top,
            }}
          />
          {children}
        </div>
      </div>
    </div>
  );
}

export function useCanvasViewport(bounds: Bounds) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<Point>({ x: 0, y: 0 });
  const cameraRef = useRef(camera);
  const [zoom, setZoom] = useState(1);
  const [fitted, setFitted] = useState(false);
  const zoomRef = useRef(zoom);
  const lastNativeScroll = useRef<Point>({ x: 0, y: 0 });
  const lastScrollTarget = useRef<Point>({ x: 0, y: 0 });
  const [minZoom, setMinZoom] = useState(0.1);
  const graphBounds = useRef(bounds);
  const scrollRange = useRef<Bounds>({ left: 0, top: 0, right: 0, bottom: 0 });
  const pan = useRef<{ id: number; start: Point; camera: Point; moved: boolean } | null>(null);
  const dragged = useRef(false);

  const moveCamera = useCallback((point: Point, fromNativeScroll = false) => {
    const box = scroller.current;
    if (!box) return;
    const scale = zoomRef.current;
    const diagram = graphBounds.current;
    const range = scrollRange.current;
    // Grow the scrollbar proxy in chunks. Changing its origin preserves the camera position.
    const padX = Math.max(1024, box.clientWidth);
    const padY = Math.max(1024, box.clientHeight);
    const x = point.x * scale,
      y = point.y * scale;
    const oldLeft = range.left,
      oldTop = range.top;
    const oldWidth = range.right - range.left,
      oldHeight = range.bottom - range.top;
    const left = Math.min(x, diagram.left * scale),
      top = Math.min(y, diagram.top * scale);
    const right = Math.max(x + box.clientWidth, diagram.right * scale);
    const bottom = Math.max(y + box.clientHeight, diagram.bottom * scale);
    if (left < range.left + padX / 2) range.left = Math.floor(left - padX);
    if (top < range.top + padY / 2) range.top = Math.floor(top - padY);
    if (right > range.right - padX / 2) range.right = Math.ceil(right + padX);
    if (bottom > range.bottom - padY / 2) range.bottom = Math.ceil(bottom + padY);
    const width = range.right - range.left,
      height = range.bottom - range.top;
    if (width !== oldWidth) box.style.setProperty('--workflow-scroll-width', width + 'px');
    if (height !== oldHeight) box.style.setProperty('--workflow-scroll-height', height + 'px');
    const scrollX = x - range.left,
      scrollY = y - range.top;
    // Leave a native scroll alone unless extending the negative side rebased the scrollbar.
    if (
      (!fromNativeScroll || range.left !== oldLeft) &&
      (scrollX !== lastScrollTarget.current.x || box.scrollLeft !== lastNativeScroll.current.x) &&
      box.scrollLeft !== scrollX
    )
      box.scrollLeft = scrollX;
    if (
      (!fromNativeScroll || range.top !== oldTop) &&
      (scrollY !== lastScrollTarget.current.y || box.scrollTop !== lastNativeScroll.current.y) &&
      box.scrollTop !== scrollY
    )
      box.scrollTop = scrollY;
    lastScrollTarget.current = { x: scrollX, y: scrollY };
    lastNativeScroll.current = { x: box.scrollLeft, y: box.scrollTop };
    // Scrollbars can round to device pixels. Keep fractional camera motion for the next frame.
    if (point.x !== cameraRef.current.x || point.y !== cameraRef.current.y) {
      cameraRef.current = point;
      setCamera(point);
    }
  }, []);

  function readCamera() {
    const box = scroller.current;
    const current = cameraRef.current;
    if (!box) return current;
    return {
      x: current.x + (box.scrollLeft - lastNativeScroll.current.x) / zoomRef.current,
      y: current.y + (box.scrollTop - lastNativeScroll.current.y) / zoomRef.current,
    };
  }

  function panBy(dx: number, dy: number) {
    const current = readCamera();
    moveCamera({ x: current.x + dx / zoomRef.current, y: current.y + dy / zoomRef.current });
  }

  function reveal(point: Point, size: Size) {
    const box = scroller.current;
    if (!box) return;
    const camera = readCamera();
    const dx = (point.x - camera.x) * zoomRef.current;
    const dy = (point.y - camera.y) * zoomRef.current;
    panBy(
      dx < 0 ? dx : Math.max(0, dx + size.width * zoomRef.current - box.clientWidth),
      dy < 0 ? dy : Math.max(0, dy + size.height * zoomRef.current - box.clientHeight),
    );
  }

  useLayoutEffect(() => {
    graphBounds.current = bounds;
    const box = scroller.current;
    if (!box) return;
    moveCamera(readCamera(), true);
    setMinZoom(Math.min(0.1, fitZoom(box, bounds)));
  }, [bounds.left, bounds.top, bounds.right, bounds.bottom, moveCamera]);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const measure = () => {
      box.style.setProperty('--workflow-view-width', box.clientWidth + 'px');
      box.style.setProperty('--workflow-view-height', box.clientHeight + 'px');
      moveCamera(readCamera(), true);
      setMinZoom(Math.min(0.1, fitZoom(box, graphBounds.current)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const scroll = () => {
      if (
        box.scrollLeft !== lastNativeScroll.current.x ||
        box.scrollTop !== lastNativeScroll.current.y
      )
        moveCamera(readCamera(), true);
    };
    box.addEventListener('scroll', scroll);
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', scroll);
    };
  }, [moveCamera]);

  function changeZoom(factor: number | 'fit', anchor?: Point) {
    const box = scroller.current;
    if (!box) return;
    const current = zoomRef.current;
    const bounds = graphBounds.current;
    const fit = fitZoom(box, bounds);
    const lower = Math.min(0.1, fit, current);
    const next = factor === 'fit' ? fit : Math.max(lower, Math.min(maxZoom, current * factor));
    const view = box.getBoundingClientRect();
    const target =
      anchor && factor !== 'fit'
        ? { x: anchor.x - view.left, y: anchor.y - view.top }
        : { x: box.clientWidth / 2, y: box.clientHeight / 2 };
    const old = readCamera();
    const focus =
      factor === 'fit'
        ? { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 }
        : { x: old.x + target.x / current, y: old.y + target.y / current };
    zoomRef.current = next;
    setZoom(next);
    setFitted((wasFitted) => factor === 'fit' || (wasFitted && factor <= 1));
    moveCamera({ x: focus.x - target.x / next, y: focus.y - target.y / next });
  }

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let gestureScale: number | null = null;
    const wheel = (event: WheelEvent) => {
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.clientHeight : 1;
      if (!event.ctrlKey && !event.metaKey) {
        if (event.target instanceof Element && event.target.closest('.workflow-viewport-layer')) {
          event.preventDefault();
          panBy(
            (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * units,
            (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * units,
          );
        }
        return;
      }
      event.preventDefault();
      if (gestureScale !== null) return;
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
      camera: readCamera(),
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
    moveCamera({
      x: action.camera.x - dx / zoomRef.current,
      y: action.camera.y - dy / zoomRef.current,
    });
  }
  function endPan(e: PointerEvent<HTMLDivElement>) {
    if (pan.current?.id !== e.pointerId) return;
    dragged.current = pan.current.moved;
    pan.current = null;
    delete e.currentTarget.dataset.panning;
  }
  return {
    camera,
    cameraRef,
    zoom,
    zoomRef,
    fitted,
    panBy,
    reveal,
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
