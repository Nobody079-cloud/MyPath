import { monthText } from './i18n';
import { CanvasScrollport, CanvasSheet, useCanvasViewport } from './canvasViewport';
import { WorkflowRuler } from './WorkflowRuler';
import { useLanguage } from './Language';
import { UnlinkDialog } from './UnlinkDialog';
import { flushSync } from 'react-dom';
import './unlink.css';
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
import {
  cardHeight,
  cardWidth,
  columnWidth,
  nodeLabels,
  traceRoutes,
  type Connection,
  type DiagramNode,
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
type Gesture = {
  id: number;
  target: HTMLButtonElement;
  start: Point;
  cursor: Point;
  moved: boolean;
  next: Change | null;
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
function edgeSpeed(position: number, start: number, end: number) {
  const band = Math.min(36, (end - start) / 4);
  if (band <= 0) return 0;
  const before = Math.max(0, start + band - position);
  const after = Math.max(0, position - end + band);
  return Math.max(-1, Math.min(1, (after - before) / band));
}

function cardAtZoom(zoom: number, fitOverview: boolean) {
  if (!fitOverview) {
    if (zoom >= 0.85) return { detail: 'full', width: cardWidth, height: cardHeight };
    if (zoom >= 0.65) return { detail: 'compact', width: cardWidth, height: 74 };
    if (zoom >= 0.35) return { detail: 'title', width: cardWidth, height: 48 };
  }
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
      if (p && typeof p === 'object' && 'x' in p && 'y' in p && finite(p.x) && finite(p.y))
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
  onOpenGroup: (id: number) => void;
  onDetails: (node: DiagramNode) => void;
}

export function WorkflowCanvas({ scopeKey = 'overview', ...props }: CanvasProps) {
  const storageKey =
    scopeKey === 'overview' ? 'mypath.workflow.layout.v1' : 'mypath.workflow.layout.v1.' + scopeKey;
  return <Canvas key={storageKey} storageKey={storageKey} scopeKey={scopeKey} {...props} />;
}

function Canvas({
  storageKey,
  scopeKey,
  graph,
  selectedKey,
  onSelect,
  onOpenGroup,
  onDetails,
  busy,
  expanded,
  groupNames,
  onLink,
  onUnlink,
}: CanvasProps & { storageKey: string }) {
  const { t, locale } = useLanguage();
  const marker = useId();
  const frame = useRef<HTMLDivElement>(null);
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
  const previousClick = useRef<{ key: string; timer?: number } | null>(null);
  const [preview, setPreview] = useState<Change | null>(null);
  const [exposedNode, setExposedNode] = useState<string | null>(null);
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
      window.clearTimeout(previousClick.current?.timer);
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
  const positions: WorkflowGraph['positions'] = new Map();
  let width = graph.width;
  let height = graph.height;
  let left = 0;
  let top = 0;
  const drag = preview?.kind === 'node' ? preview : null;
  for (const [key, auto] of graph.positions) {
    // Keep the scroll range current while dragging so releasing never resizes the viewport.
    const p =
      drag?.key === key ? drag.point : ((key in draft ? draft[key] : layout.baseline[key]) ?? auto);
    positions.set(key, { node: auto.node, x: p.x, y: p.y });
    width = Math.max(width, p.x + cardWidth + 70);
    height = Math.max(height, p.y + cardHeight + 70);
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
  }
  const bounds = { left, top, right: width + wireGutter, bottom: height };
  const {
    scroller,
    sheet,
    camera,
    cameraRef,
    zoom,
    zoomRef,
    fitted,
    canZoomIn,
    canZoomOut,
    changeZoom,
    panBy,
    reveal,
    panEvents,
  } = useCanvasViewport(bounds);
  const overview = scopeKey === 'overview';
  const hasNodes = positions.size > 0;
  // An incoming branch can start far below the top track. Avoid opening
  // on an empty corner, without resetting the camera on edits or expansion.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!overview || !box || !hasNodes) return;
    if (selectedKey) {
      const focus = positions.get(selectedKey)!;
      reveal({ x: focus.x + wireGutter, y: focus.y }, { width: cardWidth, height: cardHeight });
    } else if (
      ![...positions.values()].some(
        (p) =>
          p.x + wireGutter + cardWidth <= box.clientWidth && p.y + cardHeight <= box.clientHeight,
      )
    ) {
      changeZoom('fit');
    }
  }, [hasNodes]);
  const card = cardAtZoom(zoom, overview && fitted);
  const markers = card.detail === 'square';
  const offsetX = (cardWidth - card.width) / 2;
  const offsetY = (cardHeight - card.height) / 2;
  const cardOrigin = (p: Point) => ({ x: p.x + offsetX, y: p.y + offsetY });
  const visibleNode = positions.get(drag?.key ?? exposedNode ?? '');
  const overhang = visibleNode
    ? {
        x: visibleNode.x + wireGutter + offsetX,
        y: visibleNode.y + offsetY,
        width: card.width,
        height: card.height,
      }
    : null;
  const dirty = Object.keys(draft).length > 0;
  const trace = useMemo(
    () => (selectedKey && !link && !unlink ? traceRoutes(graph, selectedKey) : null),
    [graph, selectedKey, link, unlink],
  );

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
      gesture.current = {
        ...base,
        kind: 'node',
        key,
        grab: { x: (start.x - rect.left) / rect.width, y: (start.y - rect.top) / rect.height },
      };
      e.currentTarget.focus({ preventScroll: true });
    } else {
      const rect = frame.current.getBoundingClientRect();
      gesture.current = {
        ...base,
        kind: 'size',
        original: { width: rect.width, height: rect.height },
      };
    }
    if (previousClick.current) {
      window.clearTimeout(previousClick.current.timer);
      if (key !== previousClick.current.key) previousClick.current = null;
    }
    suppressClick.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function update(g: Gesture) {
    const box = scroller.current;
    if (!box) return;
    if (g.kind === 'node') {
      const view = box.getBoundingClientRect();
      const zoom = zoomRef.current;
      const camera = cameraRef.current;
      const card = cardAtZoom(zoom, overview && fitted);
      const x =
        camera.x +
        (g.cursor.x - view.left) / zoom -
        wireGutter -
        g.grab.x * card.width -
        (cardWidth - card.width) / 2;
      const y =
        camera.y +
        (g.cursor.y - view.top) / zoom -
        g.grab.y * card.height -
        (cardHeight - card.height) / 2;
      if (g.next?.kind === 'node' && g.next.point.x === x && g.next.point.y === y) return;
      g.next = { kind: 'node', key: g.key, point: { x, y } };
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
      const view = box.getBoundingClientRect();
      const dx = edgeSpeed(
        g.cursor.x,
        Math.max(0, view.left),
        Math.min(window.innerWidth, view.left + box.clientWidth),
      );
      const dy = edgeSpeed(
        g.cursor.y,
        Math.max(0, view.top),
        Math.min(window.innerHeight, view.top + box.clientHeight),
      );
      const distance = Math.min(32, Math.max(0, time - previous)) * 0.8;
      previous = time;
      if (dx || dy) scrollFrame.current = requestAnimationFrame(step);
      flushSync(() => {
        if (dx || dy) panBy(dx * distance, dy * distance);
        update(g);
      });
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
    flushSync(() => update(g));
    if (g.kind === 'node') scheduleNodeFrame(g);
  }
  function endGesture(g: Gesture, suppress: boolean) {
    gesture.current = null;
    if (g.target.hasPointerCapture(g.id)) g.target.releasePointerCapture(g.id);
    if (scrollFrame.current !== null) {
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = null;
    }
    if (suppress) previousClick.current = null;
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
    // Commit exactly what was last drawn. Releasing or recapturing never moves the camera.
    if (g.next) save(g.next);
    if (g.kind === 'node' && scroller.current) {
      const view = scroller.current.getBoundingClientRect();
      const outside =
        g.cursor.y < view.top ||
        g.cursor.y >= view.top + scroller.current.clientHeight ||
        g.cursor.x < view.left ||
        g.cursor.x >= view.left + scroller.current.clientWidth;
      setExposedNode(outside ? g.key : null);
    }
    endGesture(g, true);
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
      const point = { x: p.x + dir.x * amount, y: p.y + dir.y * amount };
      setExposedNode(null);
      save({ kind: 'node', key, point });
      reveal({ x: point.x + offsetX + wireGutter, y: point.y + offsetY }, card);
    }
  }
  function activateNode(node: DiagramNode, clickCount: number) {
    const previous = previousClick.current;
    window.clearTimeout(previous?.timer);
    previousClick.current = null;
    if (
      previous?.key === node.key &&
      clickCount > 0 &&
      (clickCount === 2 || previous.timer !== undefined)
    ) {
      onDetails(node);
      return;
    }
    if (node.kind !== 'group') {
      if (clickCount > 0) previousClick.current = { key: node.key };
      onSelect(selectedKey === node.key ? null : node.key);
      return;
    }
    setExposedNode(null);
    if (clickCount === 0) onOpenGroup(node.id);
    else {
      // Expanding immediately could move the group before a second click lands.
      const timer = window.setTimeout(() => {
        previousClick.current = null;
        onOpenGroup(node.id);
      }, 400);
      previousClick.current = { key: node.key, timer };
    }
  }
  function closeNodeMenu() {
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
    setMenuKey(null);
  }
  function openMenu(key: string) {
    setUnlink(null);
    window.clearTimeout(previousClick.current?.timer);
    previousClick.current = null;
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
      {overview && hasNodes && (
        <div className="workflow-key">
          {markers ? (
            <>
              <span>
                <i data-marker="action" />
                {t('行动')}
              </span>
              <span>
                <i data-marker="shared" />
                {t('共同行动')}
              </span>
              <span>
                <i data-marker="goal" />
                {t('目标')}
              </span>
              <span>
                <i data-marker="condition" />
                {t('等待条件')}
              </span>
              {groupNames.size > 0 && (
                <span>
                  <i data-marker="group" />
                  {t('任务组')}
                </span>
              )}
            </>
          ) : (
            <>
              <span>
                <i className="dependency" />
                {t('任务先后')}
              </span>
              <span>
                <i />
                {t('行动贡献')}
              </span>
              <span>
                <i className="condition" />
                {t('前置条件')}
              </span>
            </>
          )}
        </div>
      )}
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
        data-overview={markers || undefined}
        ref={frame}
        style={size ?? undefined}
        onPointerDownCapture={(e) => {
          if (
            exposedNode &&
            !(
              e.target instanceof Element &&
              e.target.closest('[data-workflow-node]')?.getAttribute('data-workflow-node') ===
                exposedNode
            )
          )
            setExposedNode(null);
        }}
        onWheelCapture={() => {
          if (exposedNode) setExposedNode(null);
        }}
        onPointerMove={move}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) {
            if (!link && !unlink) onSelect(null);
            setLink(null);
            setUnlink(null);
          }
        }}
        onClick={(e) => {
          const target = e.target;
          if (
            target instanceof Element &&
            target.closest('.workflow-scroll') &&
            !target.closest('button, .workflow-node-menu, [data-unlink-target]')
          ) {
            if (!unlink && !link) onSelect(null);
            setUnlink(null);
          }
        }}
      >
        <WorkflowRuler
          headers={graph.headers}
          yearsOnly={markers}
          gutter={wireGutter}
          zoom={zoom}
          scroller={scroller}
          camera={camera}
        />
        <CanvasScrollport
          scroller={scroller}
          overhang={!!overhang}
          {...panEvents}
          aria-label={t('按月份排列的关系图，可滚动')}
        >
          <CanvasSheet
            sheet={sheet}
            scroller={scroller}
            bounds={bounds}
            zoom={zoom}
            camera={camera}
            overhang={overhang}
          >
            <div
              className="workflow-map"
              ref={map}
              style={{ width, height, marginLeft: wireGutter }}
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
                      markerWidth={markers ? 4 : 8}
                      markerHeight={markers ? 3.5 : 7}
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
                  const lit = trace?.edges.has(edge);
                  const shared =
                    edge.kind === 'action' && a.node.kind === 'action' && a.node.shared;
                  const links = graph.outgoing.get(edge.from)!;
                  const split =
                    links.length > 1 &&
                    (b.x - a.x >= 3 * columnWidth ||
                      links.some((other) => positions.get(other.to)!.x < b.x));
                  const path = edgePath(cardOrigin(a), cardOrigin(b), card, split);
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
                          : trace && !lit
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
                          markers
                            ? {
                                stroke:
                                  edge.kind === 'action' && !shared && !lit
                                    ? 'var(--dependency)'
                                    : undefined,
                                opacity: shared || lit ? 1 : undefined,
                                strokeWidth: Math.min(
                                  (selectable || lit ? 2.4 : shared ? 2.15 : 1.6) / zoom,
                                  card.width / 6,
                                ),
                                strokeDasharray:
                                  edge.kind === 'condition' ? `${4 / zoom} ${5 / zoom}` : undefined,
                              }
                            : undefined
                        }
                        markerEnd={
                          !markers || selectable || lit
                            ? 'url(#' + marker + (selectable ? 'unlink' : edge.kind) + ')'
                            : undefined
                        }
                      />
                    </g>
                  );
                })}
              </svg>
              {[...positions].map(([key, p]) => {
                const { node } = p;
                const shape =
                  node.kind === 'action' && node.shared
                    ? 'shared'
                    : node.kind === 'preparation'
                      ? 'goal'
                      : node.kind;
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
                      data-marker={markers ? shape : undefined}
                      title={node.title}
                      className={`workflow-node ${node.kind}${trace && !trace.nodes.has(key) ? ' workflow-muted' : ''}${held ? ' is-dragging' : ''}`}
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
                      onFocus={(e) => {
                        if (!gesture.current && e.currentTarget.matches(':focus-visible')) {
                          reveal({ x: origin.x + wireGutter, y: origin.y }, card);
                        }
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
                        if (!e.detail || !suppressClick.current) activateNode(node, e.detail);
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
                        left: markers ? origin.x + card.width / 2 : origin.x + card.width - 32,
                        top: markers ? origin.y - 20 / zoom : origin.y + 2,
                        transform: markers ? `scale(${1 / zoom})` : undefined,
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
                            !markers && zoom < 1 ? { transform: `scale(${1 / zoom})` } : undefined
                          }
                          role="group"
                          aria-label={t('{name}的操作', { name: node.title })}
                        >
                          {node.kind === 'group' && (
                            <button
                              onClick={() => {
                                closeNodeMenu();
                                onOpenGroup(node.id);
                              }}
                            >
                              {expanded.has(node.id) ? t('收起任务组') : t('展开任务组')}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              closeNodeMenu();
                              onDetails(node);
                            }}
                          >
                            {node.kind === 'group' ? t('任务组详情') : t('详情')}
                          </button>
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
                    {!link && !unlink && card.detail === 'full' && (
                      <button
                        type="button"
                        className="workflow-detail-button"
                        aria-label={t('查看{name}详情', { name: node.title })}
                        style={{ left: p.x + cardWidth - 48, top: p.y + cardHeight - 25 }}
                        onClick={() => {
                          window.clearTimeout(previousClick.current?.timer);
                          previousClick.current = null;
                          onDetails(node);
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
        </CanvasScrollport>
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
          {markers && selectedKey && (
            <span className="workflow-selection" role="status">
              {positions.get(selectedKey)?.node.title}
            </span>
          )}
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
