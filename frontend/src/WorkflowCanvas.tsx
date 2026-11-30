import { monthText } from './i18n';
import { CanvasSheet, useCanvasViewport } from './canvasViewport';
import { WorkflowRuler } from './WorkflowRuler';
import { useLanguage } from './Language';
import { UnlinkDialog } from './UnlinkDialog';
import { flushSync } from 'react-dom';
import './unlink.css';
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
import {
  cardHeight,
  cardWidth,
  nodeLabels,
  type Connection,
  type WorkflowGraph,
} from './workflowGraph';
import { edgePath } from './workflowEdgePath';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type NodePositions = Record<string, Point>;
type Layout = { baseline: NodePositions; size: Size | null };
type NodeMove = { kind: 'node'; key: string; point: Point };
type Resize = { kind: 'size'; size: Size | null };
type Change = NodeMove | Resize;
type Projection = { x: number; y: number; clipPath: string };
type Preview = (NodeMove & { scene: Projection }) | Resize;
type Gesture = {
  id: number;
  target: HTMLButtonElement;
  start: Point;
  cursor: Point;
  moved: boolean;
  next: Preview | null;
} & ({ kind: 'node'; key: string; grab: Point } | { kind: 'size'; original: Size });

const emptyLayout: Layout = { baseline: {}, size: null };
const wireGutter = 36;
const directions: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const edgeKinds = ['group', 'action', 'condition', 'dependency', 'unlink'] as const;
function visibleVerticalBounds(box: HTMLDivElement) {
  const { top } = box.getBoundingClientRect();
  return { top: Math.max(0, top), bottom: Math.min(window.innerHeight, top + box.clientHeight) };
}

function cardAtZoom(zoom: number) {
  if (zoom >= 0.85) return { detail: 'full', width: cardWidth, height: cardHeight };
  if (zoom >= 0.65) return { detail: 'compact', width: cardWidth, height: 74 };
  if (zoom >= 0.35) return { detail: 'title', width: cardWidth, height: 48 };
  // Keep isolated markers large enough to pick without covering adjacent rows on very large maps.
  const side = Math.min(cardHeight, 18 / zoom);
  return { detail: 'square', width: side, height: side };
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonnegative(value: unknown): value is number {
  return finite(value) && value >= 0;
}

function readPositions(raw: unknown): NodePositions {
  const nodes: Record<string, Point> = {};
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const p: unknown = value;
      if (p && typeof p === 'object' && 'x' in p && 'y' in p && nonnegative(p.x) && finite(p.y))
        nodes[key] = { x: p.x, y: p.y };
    }
  }
  return nodes;
}

function readLayout(storageKey: string): Layout {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return emptyLayout;
  const saved: unknown = JSON.parse(raw);
  if (!saved || typeof saved !== 'object') return emptyLayout;
  const nodes = readPositions('nodes' in saved && saved.nodes);
  // Earlier versions stored only the last dragged positions; these become the first baseline.
  const baseline = 'baseline' in saved ? readPositions(saved.baseline) : nodes;
  const s = 'size' in saved && saved.size;
  const size =
    s &&
    typeof s === 'object' &&
    'width' in s &&
    'height' in s &&
    nonnegative(s.width) &&
    nonnegative(s.height)
      ? { width: s.width, height: s.height }
      : null;
  return { baseline, size };
}

function initialLayout(key: string) {
  try {
    return readLayout(key);
  } catch {
    return emptyLayout;
  }
}

interface CanvasProps {
  busy: boolean;
  expanded: ReadonlySet<number>;
  groupNames: ReadonlyMap<number, string>;
  onLink: (from: string, to: string) => Promise<boolean>;
  onUnlink: (from: string, to: string) => Promise<boolean>;
  graph: WorkflowGraph;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  scopeKey?: string;
  onOpenGroup?: (id: number) => void;
  onGroupDetails?: (id: number) => void;
}

export function WorkflowCanvas({ scopeKey = 'overview', ...props }: CanvasProps) {
  const storageKey =
    scopeKey === 'overview' ? 'mypath.workflow.layout.v1' : 'mypath.workflow.layout.v1.' + scopeKey;
  return <Canvas key={storageKey} storageKey={storageKey} {...props} />;
}

function Canvas({
  storageKey,
  graph,
  selectedKey,
  onSelect,
  onOpenGroup,
  onGroupDetails,
  busy,
  expanded,
  groupNames,
  onLink,
  onUnlink,
}: Omit<CanvasProps, 'scopeKey'> & { storageKey: string }) {
  const { t, locale } = useLanguage();
  const marker = useId();
  const frame = useRef<HTMLDivElement>(null);
  const { scroller, sheet, zoom, canZoomIn, canZoomOut, changeZoom, panEvents } =
    useCanvasViewport();
  const map = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const [layout, setLayout] = useState(() => initialLayout(storageKey));
  // A null draft selects the computed native position, even if a saved override exists.
  const [draft, setDraft] = useState<Record<string, Point | null>>({});
  const [choosingDirection, setChoosingDirection] = useState(false);
  const [link, setLink] = useState<{ key: string; direction: 'out' | 'in' } | null>(null);
  const [unlink, setUnlink] = useState<{ key: string; edge: string | null } | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const pendingGroup = useRef<{ id: number; timer: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  useEffect(() => {
    if (menuKey === null) return;
    const dismiss = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setMenuKey(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuKey]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === storageKey || e.key === null) setLayout(initialLayout(storageKey));
    };
    const preventNativeDrag = (e: Event) => {
      if (gesture.current?.kind === 'node') e.preventDefault();
    };
    const followScroll = () => {
      const g = gesture.current;
      if (g?.kind !== 'node' || !g.moved) return;
      flushSync(() => update(g));
      scheduleNodeFrame(g);
    };
    const cancelOnBlur = () => {
      if (gesture.current) endGesture(gesture.current, true);
    };
    window.addEventListener('storage', sync);
    window.addEventListener('blur', cancelOnBlur);
    window.addEventListener('scroll', followScroll, true);
    document.addEventListener('selectstart', preventNativeDrag, true);
    document.addEventListener('dragstart', preventNativeDrag, true);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('blur', cancelOnBlur);
      window.removeEventListener('scroll', followScroll, true);
      document.removeEventListener('selectstart', preventNativeDrag, true);
      document.removeEventListener('dragstart', preventNativeDrag, true);
      window.clearTimeout(pendingGroup.current?.timer);
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    };
  }, [storageKey]);
  function save(
    change:
      | Change
      | 'restore'
      | 'native'
      | 'setBaseline'
      | { kind: 'restoreNode'; key: string }
      | { kind: 'setNodeBaseline'; key: string },
  ) {
    if (change === 'restore') {
      setDraft({});
      return;
    }
    if (change === 'native') {
      setDraft(Object.fromEntries(Object.keys(layout.baseline).map((key) => [key, null])));
      return;
    }
    if (typeof change !== 'string' && change.kind === 'node') {
      setDraft((current) => ({ ...current, [change.key]: change.point }));
      return;
    }
    if (typeof change !== 'string' && change.kind === 'restoreNode') {
      setDraft((current) => {
        const next = { ...current };
        delete next[change.key];
        return next;
      });
      return;
    }
    const current = storageFailed ? layout : initialLayout(storageKey);
    const next = { ...current, baseline: { ...current.baseline } };
    if (change === 'setBaseline' || change.kind === 'setNodeBaseline') {
      const updates =
        change === 'setBaseline'
          ? Object.entries(draft)
          : Object.entries(draft).filter(([key]) => key === change.key);
      for (const [key, point] of updates) {
        if (point) next.baseline[key] = point;
        else delete next.baseline[key];
      }
      setDraft((previous) => {
        const remaining = { ...previous };
        for (const [key] of updates) delete remaining[key];
        return remaining;
      });
    } else next.size = change.size;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
    }
    setLayout(next);
  }

  const size = preview?.kind === 'size' ? preview.size : layout.size;
  const card = cardAtZoom(zoom);
  const offsetX = (cardWidth - card.width) / 2;
  const offsetY = (cardHeight - card.height) / 2;
  const cardOrigin = (p: Point) => ({ x: p.x + offsetX, y: p.y + offsetY });
  const positions: WorkflowGraph['positions'] = new Map();
  let width = graph.width;
  let height = graph.height;
  let topInset = 0;
  const drag = preview?.kind === 'node' ? preview : null;
  for (const [key, auto] of graph.positions) {
    // Keep the scroll range current while dragging so releasing never resizes the viewport.
    const p =
      drag?.key === key ? drag.point : ((key in draft ? draft[key] : layout.baseline[key]) ?? auto);
    positions.set(key, { node: auto.node, x: p.x, y: p.y });
    width = Math.max(width, p.x + cardWidth + 70);
    height = Math.max(height, p.y + cardHeight + 70);
    topInset = Math.max(topInset, -p.y);
  }
  const dirty = Object.keys(draft).length > 0;
  const neighbors = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from === selectedKey) neighbors.add(edge.to);
    if (edge.to === selectedKey) neighbors.add(edge.from);
  }

  function fitSize(width: number, height: number): Size {
    const available = frame.current?.parentElement?.clientWidth ?? width;
    return {
      width: Math.min(available, Math.max(260, Math.round(width))),
      height: Math.max(220, Math.round(height)),
    };
  }
  function begin(e: PointerEvent<HTMLButtonElement>, key?: string) {
    if (e.button !== 0 || !e.isPrimary || gesture.current || !map.current || !frame.current) return;
    const start = { x: e.clientX, y: e.clientY };
    const base = {
      id: e.pointerId,
      target: e.currentTarget,
      start,
      cursor: start,
      moved: false,
      next: null,
    };
    if (key !== undefined) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      e.currentTarget.focus({ preventScroll: true });
      gesture.current = {
        ...base,
        kind: 'node',
        key,
        grab: { x: (start.x - rect.left) / rect.width, y: (start.y - rect.top) / rect.height },
      };
    } else {
      const rect = frame.current.getBoundingClientRect();
      gesture.current = {
        ...base,
        kind: 'size',
        original: { width: rect.width, height: rect.height },
      };
    }
    if (pendingGroup.current) {
      window.clearTimeout(pendingGroup.current.timer);
      if (key !== `group-${pendingGroup.current.id}`) pendingGroup.current = null;
    }
    suppressClick.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function update(g: Gesture) {
    const world = sheet.current;
    const box = scroller.current;
    if (!world || !box) return;
    if (g.kind === 'node') {
      const rect = world.getBoundingClientRect();
      const scale = Number(world.style.zoom || 1);
      const { width, height } = cardAtZoom(scale);
      // Project every node and wire together, outside WebKit's asynchronously scrolled layer.
      const originX = rect.left / scale + wireGutter;
      const originY = rect.top / scale + parseFloat(world.style.paddingTop);
      const cardTop = g.cursor.y / scale - g.grab.y * height;
      const x = Math.max(
        0,
        g.cursor.x / scale - g.grab.x * width - originX - (cardWidth - width) / 2,
      );
      const y = cardTop - originY - (cardHeight - height) / 2;
      const view = box.getBoundingClientRect();
      const left = view.left / scale - originX;
      const right = left + box.clientWidth / scale;
      const top = Math.min(view.top / scale, cardTop) - originY;
      const bottom = Math.max((view.top + box.clientHeight) / scale, cardTop + height) - originY;
      const clipPath = `polygon(${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px)`;
      const previous = g.next;
      if (
        previous?.kind === 'node' &&
        previous.point.x === x &&
        previous.point.y === y &&
        previous.scene.x === originX &&
        previous.scene.y === originY &&
        previous.scene.clipPath === clipPath
      )
        return;
      g.next = {
        kind: 'node',
        key: g.key,
        point: { x, y },
        scene: { x: originX, y: originY, clipPath },
      };
    } else {
      g.next = {
        kind: 'size',
        size: fitSize(
          g.original.width + g.cursor.x - g.start.x,
          g.original.height + g.cursor.y - g.start.y,
        ),
      };
    }
    setPreview(g.next);
  }
  function scheduleNodeFrame(g: Extract<Gesture, { kind: 'node' }>) {
    if (scrollFrame.current !== null) return;
    let previous = performance.now();
    function step(time: number) {
      scrollFrame.current = null;
      const box = scroller.current;
      if (gesture.current !== g || !box) return;
      const view = visibleVerticalBounds(box);
      const edge = Math.min(36, (view.bottom - view.top) / 4);
      const above = Math.max(0, view.top + edge - g.cursor.y);
      const below = Math.max(0, g.cursor.y - (view.bottom - edge));
      if (edge > 0 && (above || below)) {
        // Scroll in screen pixels per millisecond, independent of zoom and refresh rate.
        const speed = Math.min(1, Math.max(above, below) / edge);
        const distance = Math.max(1, Math.min(32, time - previous) * speed * 0.8);
        previous = time;
        box.scrollBy({ top: below ? distance : -distance, behavior: 'instant' });
        scrollFrame.current = requestAnimationFrame(step);
      }
      // Project the real pointer after any canvas or page scroll, before this frame is painted.
      flushSync(() => update(g));
    }
    scrollFrame.current = requestAnimationFrame(step);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (link && map.current) {
      const bounds = map.current.getBoundingClientRect();
      setCursor({ x: (e.clientX - bounds.left) / zoom, y: (e.clientY - bounds.top) / zoom });
    }
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    g.cursor = { x: e.clientX, y: e.clientY };
    if (!g.moved && Math.hypot(g.cursor.x - g.start.x, g.cursor.y - g.start.y) < 4) return;
    g.moved = true;
    if (g.kind === 'node') scheduleNodeFrame(g);
    else update(g);
  }
  function endGesture(g: Gesture, suppress: boolean) {
    gesture.current = null;
    if (g.target.hasPointerCapture(g.id)) g.target.releasePointerCapture(g.id);
    if (scrollFrame.current !== null) {
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = null;
    }
    if (suppress) pendingGroup.current = null;
    suppressClick.current = suppress;
    setPreview(null);
  }
  function finish(e: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    if (!g.moved || cancelled) {
      endGesture(g, g.moved || cancelled);
      return;
    }
    g.cursor = { x: e.clientX, y: e.clientY };
    flushSync(() => {
      update(g);
      if (g.next) save(g.next);
      endGesture(g, true);
    });
    const box = scroller.current;
    if (g.kind !== 'node' || !box) return;
    const view = visibleVerticalBounds(box);
    if (g.cursor.y >= view.top && g.cursor.y <= view.bottom) return;
    // Leave an outside grab point just inside the edge so the same spot can be grabbed again.
    const rect = g.target.getBoundingClientRect();
    const targetY = g.cursor.y < view.top ? view.top + 3 : view.bottom - 3;
    box.scrollBy({ top: rect.top + g.grab.y * rect.height - targetY, behavior: 'instant' });
  }
  function keyMove(e: KeyboardEvent<HTMLButtonElement>, key?: string) {
    const dir = directions[e.key];
    if (!dir || !frame.current) return;
    e.preventDefault();
    const amount = e.shiftKey ? 48 : 12;
    if (key === undefined) {
      const rect = frame.current.getBoundingClientRect();
      save({
        kind: 'size',
        size: fitSize(rect.width + dir.x * amount, rect.height + dir.y * amount),
      });
    } else {
      const p = positions.get(key);
      if (!p) return;
      save({
        kind: 'node',
        key,
        point: { x: Math.max(0, p.x + dir.x * amount), y: p.y + dir.y * amount },
      });
      const target = e.currentTarget;
      requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    }
  }
  function activateGroup(id: number, keyboard: boolean) {
    const previous = pendingGroup.current;
    window.clearTimeout(previous?.timer);
    pendingGroup.current = null;
    if (keyboard || !onGroupDetails) {
      onOpenGroup?.(id);
      return;
    }
    if (previous?.id === id) {
      onGroupDetails(id);
      return;
    }
    const timer = window.setTimeout(() => {
      pendingGroup.current = null;
      onOpenGroup?.(id);
    }, 400);
    pendingGroup.current = { id, timer };
  }
  function closeNodeMenu() {
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
    setMenuKey(null);
  }
  function openMenu(key: string) {
    setUnlink(null);
    window.clearTimeout(pendingGroup.current?.timer);
    pendingGroup.current = null;
    setChoosingDirection(false);
    setMenuKey(key);
    onSelect(key);
  }
  const anchor = link && positions.get(link.key);
  function unlinkChoices(edge: Connection, key: string) {
    return edge.from === key || edge.to === key
      ? edge.dependencies
      : edge.dependencies.filter((d) => d.from === key || d.to === key);
  }
  const activeEdge = unlink?.edge && graph.edges.find((e) => e.from + '/' + e.to === unlink.edge);
  const choices = activeEdge ? unlinkChoices(activeEdge, unlink.key) : [];
  function previewPath() {
    if (!link || !anchor || !cursor) return undefined;
    const out = link.direction === 'out';
    const x = anchor.x + offsetX + (out ? card.width : 0),
      y = anchor.y + cardHeight / 2;
    return out
      ? `M ${x} ${y} Q ${x + 36} ${y} ${cursor.x} ${cursor.y}`
      : `M ${cursor.x} ${cursor.y} Q ${x - 36} ${y} ${x} ${y}`;
  }
  return (
    <>
      {unlink && (
        <div className="workflow-connect" role="status">
          {t('选择要取消的箭头')} · {positions.get(unlink.key)?.node.title}
          <button className="text-button" onClick={() => setUnlink(null)}>
            {t('取消')}
          </button>
        </div>
      )}
      {unlink && choices.length > 0 && (
        <UnlinkDialog
          choices={choices}
          busy={busy}
          onCancel={() => setUnlink({ ...unlink, edge: null })}
          onConfirm={async (from, to) => {
            const removed = await onUnlink(from, to);
            if (removed) setUnlink(null);
            return removed;
          }}
        />
      )}
      {link && anchor && (
        <div className="workflow-connect" role="status">
          {link.direction === 'out' ? t('选择后置节点') : t('选择前置节点')} · {anchor.node.title}
          <button className="text-button" onClick={() => setLink(null)}>
            {t('取消连线')}
          </button>
        </div>
      )}
      <div
        className="workflow-frame"
        ref={frame}
        style={size ?? undefined}
        onPointerMove={move}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setLink(null);
            setUnlink(null);
          }
        }}
        onClick={(e) => {
          const target = e.target;
          if (
            unlink &&
            target instanceof Element &&
            target.closest('.workflow-scroll') &&
            !target.closest('button, .workflow-node-menu, [data-unlink-target]')
          )
            setUnlink(null);
        }}
      >
        <WorkflowRuler
          headers={graph.headers}
          yearsOnly={card.detail === 'square'}
          gutter={wireGutter}
          zoom={zoom}
          scroller={scroller}
          sheet={sheet}
        />
        <div
          ref={scroller}
          {...panEvents}
          className="workflow-scroll"
          role="region"
          aria-label={t('按月份排列的关系图，可滚动')}
          tabIndex={0}
        >
          <CanvasSheet
            sheet={sheet}
            scroller={scroller}
            topInset={topInset}
            zoom={zoom}
            width={width + wireGutter}
            height={height}
          >
            <div
              className={drag ? 'workflow-map is-dragging' : 'workflow-map'}
              ref={map}
              style={
                drag
                  ? {
                      height,
                      width,
                      left: drag.scene.x,
                      top: drag.scene.y,
                      clipPath: drag.scene.clipPath,
                    }
                  : { height, marginLeft: wireGutter }
              }
            >
              <svg
                className="workflow-lines"
                width={width}
                height={height}
                role="group"
                aria-label={t('有向关联')}
              >
                <defs>
                  {edgeKinds.map((k) => (
                    <marker
                      key={k}
                      id={marker + k}
                      viewBox="0 0 10 8"
                      refX="9"
                      refY="4"
                      markerWidth="8"
                      markerHeight="7"
                      orient="auto"
                    >
                      <path className={'arrow-head ' + k} d="M0 0 L10 4 L0 8 Z" />
                    </marker>
                  ))}
                </defs>
                {link && cursor && (
                  <path
                    className="workflow-edge dependency pending"
                    d={previewPath()}
                    markerEnd={'url(#' + marker + 'dependency)'}
                  />
                )}
                {graph.edges.map((edge) => {
                  const a = positions.get(edge.from),
                    b = positions.get(edge.to);
                  if (!a || !b) return null;
                  const selectable = !!unlink && unlinkChoices(edge, unlink.key).length > 0;
                  const path = edgePath(cardOrigin(a), cardOrigin(b), card);
                  const choose = () => {
                    if (unlink && selectable)
                      setUnlink({ ...unlink, edge: edge.from + '/' + edge.to });
                  };
                  return (
                    <g
                      key={edge.from + '/' + edge.to}
                      data-from={edge.from}
                      data-to={edge.to}
                      role={selectable ? 'button' : 'img'}
                      tabIndex={selectable ? 0 : undefined}
                      data-unlink-target={selectable ? '' : undefined}
                      onClick={selectable ? choose : undefined}
                      onKeyDown={
                        selectable
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                choose();
                              }
                            }
                          : undefined
                      }
                      aria-label={edge.label}
                      className={
                        unlink
                          ? selectable
                            ? 'unlink-target'
                            : 'workflow-muted'
                          : selectedKey && selectedKey !== edge.from && selectedKey !== edge.to
                            ? 'workflow-muted'
                            : undefined
                      }
                    >
                      <title>{edge.label}</title>
                      {selectable && (
                        <path className="unlink-hit" strokeWidth={18 / zoom} d={path} />
                      )}
                      <path
                        className={'workflow-edge ' + edge.kind}
                        d={path}
                        style={
                          card.detail === 'square'
                            ? { strokeWidth: Math.min((selectable ? 2 : 1) / zoom, card.width / 6) }
                            : undefined
                        }
                        markerEnd={'url(#' + marker + (selectable ? 'unlink' : edge.kind) + ')'}
                      />
                    </g>
                  );
                })}
              </svg>
              {[...positions].map(([key, p]) => {
                const { node } = p;
                const square = card.detail === 'square';
                const origin = cardOrigin(p);
                const held = drag?.key === key;
                const canUnlink =
                  menuKey === key && graph.edges.some((e) => unlinkChoices(e, key).length > 0);
                return (
                  <Fragment key={key}>
                    <button
                      type="button"
                      data-workflow-node={key}
                      data-detail={card.detail}
                      title={node.title}
                      className={`workflow-node ${node.kind}${selectedKey && selectedKey !== key && !neighbors.has(key) ? ' workflow-muted' : ''}${held ? ' is-dragging' : ''}`}
                      aria-pressed={selectedKey === key}
                      aria-expanded={node.kind === 'group' ? expanded.has(node.id) : undefined}
                      aria-label={`${t(nodeLabels[node.kind])} ${node.title} · ${monthText(locale, node.month)} · ${node.status}`}
                      style={{
                        left: p.x,
                        top: p.y,
                        translate: `${offsetX}px ${offsetY}px`,
                        width: card.width,
                        height: card.height,
                      }}
                      onPointerDown={(e) => {
                        if (!link && !unlink) begin(e, key);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setLink(null);
                        openMenu(key);
                        requestAnimationFrame(() =>
                          menu.current
                            ?.querySelector<HTMLButtonElement>('.workflow-node-options button')
                            ?.focus({ preventScroll: true }),
                        );
                      }}
                      onKeyDown={(e) => {
                        if (!unlink) keyMove(e, key);
                      }}
                      onClick={async (e) => {
                        if (unlink) return;
                        if (link) {
                          if (key !== link.key && !busy) {
                            if (
                              await (link.direction === 'out'
                                ? onLink(link.key, key)
                                : onLink(key, link.key))
                            )
                              setLink(null);
                          }
                          return;
                        }
                        if (!e.detail || !suppressClick.current) {
                          if (node.kind === 'group' && onOpenGroup)
                            activateGroup(node.id, e.detail === 0);
                          else onSelect(selectedKey === key ? null : key);
                        }
                        suppressClick.current = false;
                      }}
                    >
                      <span className="workflow-type">
                        <span
                          title={
                            'parentId' in node && node.parentId !== null
                              ? groupNames.get(node.parentId)
                              : undefined
                          }
                        >
                          {node.kind === 'group' && (expanded.has(node.id) ? '▾ ' : '▸ ')}
                          {t(nodeLabels[node.kind])}
                          {'parentId' in node &&
                            node.parentId !== null &&
                            ' · ' + groupNames.get(node.parentId)}
                        </span>
                        <time dateTime={node.month}>{monthText(locale, node.month)}</time>
                      </span>
                      <strong
                        title={node.title}
                        style={card.detail === 'title' ? { fontSize: 11 / zoom } : undefined}
                      >
                        {node.title}
                      </strong>
                      <span className="workflow-status">{node.status}</span>
                    </button>
                    <div
                      className="workflow-node-menu"
                      ref={menuKey === key ? menu : undefined}
                      style={{
                        left: square ? origin.x + card.width / 2 : origin.x + card.width - 32,
                        top: square ? origin.y - 20 / zoom : origin.y + 2,
                        transform: square ? `scale(${1 / zoom})` : undefined,
                      }}
                      data-detail={card.detail}
                      data-open={menuKey === key}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && menuKey === key) {
                          e.preventDefault();
                          closeNodeMenu();
                        }
                      }}
                      onBlur={(e) => {
                        if (menuKey === key && !e.currentTarget.contains(e.relatedTarget))
                          setMenuKey(null);
                      }}
                    >
                      <button
                        type="button"
                        className="workflow-menu-toggle"
                        title={t('节点选项')}
                        aria-label={t('{name}节点选项', { name: node.title })}
                        aria-expanded={menuKey === key}
                        onClick={() => {
                          setLink(null);
                          if (menuKey === key) closeNodeMenu();
                          else openMenu(key);
                        }}
                      >
                        ⋯
                      </button>
                      {menuKey === key && (
                        <div
                          className="workflow-node-options"
                          style={
                            !square && zoom < 1 ? { transform: `scale(${1 / zoom})` } : undefined
                          }
                          role="group"
                          aria-label={t('{name}的操作', { name: node.title })}
                        >
                          {node.kind === 'group' && (
                            <>
                              <button
                                onClick={() => {
                                  closeNodeMenu();
                                  onOpenGroup?.(node.id);
                                }}
                              >
                                {expanded.has(node.id) ? t('收起任务组') : t('展开任务组')}
                              </button>
                              <button
                                onClick={() => {
                                  closeNodeMenu();
                                  onGroupDetails?.(node.id);
                                }}
                              >
                                {t('任务组详情')}
                              </button>
                            </>
                          )}
                          <button
                            disabled={busy}
                            aria-expanded={choosingDirection}
                            onClick={() => setChoosingDirection(!choosingDirection)}
                          >
                            {t('连线')}
                          </button>
                          {choosingDirection &&
                            (['out', 'in'] as const).map((direction) => (
                              <button
                                key={direction}
                                onClick={() => {
                                  setLink({ key, direction });
                                  setCursor(null);
                                  closeNodeMenu();
                                }}
                              >
                                {direction === 'out'
                                  ? t('正向（指向后置）')
                                  : t('逆向（来自前置）')}
                              </button>
                            ))}
                          <button
                            disabled={busy || !canUnlink}
                            title={canUnlink ? undefined : t('此节点没有手动连线')}
                            onClick={() => {
                              setUnlink({ key, edge: null });
                              closeNodeMenu();
                            }}
                          >
                            {t('取消指向')}
                          </button>
                          <button
                            type="button"
                            title={t('保存此节点的位置')}
                            onClick={() => {
                              save({ kind: 'setNodeBaseline', key });
                              closeNodeMenu();
                            }}
                          >
                            {t('修改')}
                          </button>
                          <button
                            type="button"
                            title={t('恢复此节点的位置')}
                            onClick={() => {
                              save({ kind: 'restoreNode', key });
                              closeNodeMenu();
                            }}
                          >
                            {t('恢复')}
                          </button>
                        </div>
                      )}
                    </div>
                    {node.kind === 'group' && onGroupDetails && card.detail === 'full' && (
                      <button
                        type="button"
                        className="workflow-detail-button"
                        aria-label={t('查看{name}详情', { name: node.title })}
                        style={{ left: p.x + cardWidth - 48, top: p.y + cardHeight - 25 }}
                        onClick={() => {
                          window.clearTimeout(pendingGroup.current?.timer);
                          pendingGroup.current = null;
                          onGroupDetails(node.id);
                        }}
                      >
                        {t('详情')}
                      </button>
                    )}
                  </Fragment>
                );
              })}
            </div>
          </CanvasSheet>
        </div>
        <div className="workflow-grip-bar">
          <div className="workflow-zoom" role="group" aria-label={t('画布缩放')}>
            <button
              className="text-button"
              aria-label={t('缩小')}
              disabled={!canZoomOut}
              onClick={() => changeZoom(1 / 1.25)}
            >
              −
            </button>
            <output>{Math.max(0.1, Math.round(zoom * 1000) / 10)}%</output>
            <button
              className="text-button"
              aria-label={t('放大')}
              disabled={!canZoomIn}
              onClick={() => changeZoom(1.25)}
            >
              ＋
            </button>
            <button className="text-button" onClick={() => changeZoom('fit')}>
              {t('适合全图')}
            </button>
          </div>
          <button
            className="workflow-grip"
            aria-label={t('调整画布大小')}
            title={t('拖动调整大小，或使用方向键')}
            onPointerDown={(e) => begin(e)}
            onKeyDown={(e) => keyMove(e)}
          >
            <span aria-hidden="true">◢</span>
          </button>
        </div>
      </div>
      <div className="workflow-controls">
        <button
          className="text-button"
          disabled={!positions.size}
          title={t('将当前位置保存为布局基准')}
          onClick={() => save('setBaseline')}
        >
          {t('修改')}
        </button>
        <button
          className="text-button"
          title={t('恢复到保存的布局基准')}
          disabled={!dirty}
          onClick={() => save('restore')}
        >
          {t('恢复')}
        </button>
        <button className="text-button" disabled={!positions.size} onClick={() => save('native')}>
          {t('恢复原生排列')}
        </button>
        <button
          className="text-button"
          disabled={!layout.size}
          onClick={() => save({ kind: 'size', size: null })}
        >
          {t('默认尺寸')}
        </button>
        {storageFailed && <span role="status">{t('浏览器无法保存布局，本页内仍可调整。')}</span>}
      </div>
    </>
  );
}
