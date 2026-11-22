import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
import { cardHeight, cardWidth, nodeLabels, type WorkflowGraph } from './workflowGraph';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type NodePositions = Record<string, Point>;
type Layout = { nodes: NodePositions; baseline: NodePositions; size: Size | null };
type Change = { kind: 'node'; key: string; point: Point } | { kind: 'size'; size: Size | null };
type Gesture = {
  id: number;
  start: Point;
  cursor: Point;
  moved: boolean;
  next: Change | null;
} & ({ kind: 'node'; key: string; offset: Point } | { kind: 'size'; original: Size });

const emptyLayout: Layout = { nodes: {}, baseline: {}, size: null };
const wireGutter = 36;
const directions: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const edgeKinds = ['group', 'action', 'condition'] as const;
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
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
    finite(s.width) &&
    finite(s.height)
      ? { width: s.width, height: s.height }
      : null;
  return { nodes, baseline, size };
}

function initialLayout(key: string) {
  try {
    return readLayout(key);
  } catch {
    return emptyLayout;
  }
}

function edgePath(a: Point, b: Point) {
  const startX = a.x + cardWidth;
  const endX = b.x;
  const startY = a.y + cardHeight / 2;
  const endY = b.y + cardHeight / 2;
  const gap = endX - startX;
  if (gap >= 28) {
    const bend = Math.min(112, gap / 2);
    return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
  }
  // Route reverse links through the row gap, or below both cards if they share a row.
  const lane =
    Math.abs(a.y - b.y) >= cardHeight + 24
      ? (startY + endY) / 2
      : Math.max(a.y, b.y) + cardHeight + 16;
  return `M ${startX} ${startY} C ${startX + wireGutter} ${startY}, ${startX + wireGutter} ${lane}, ${startX} ${lane} H ${endX} C ${endX - wireGutter} ${lane}, ${endX - wireGutter} ${endY}, ${endX} ${endY}`;
}

interface CanvasProps {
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
}: Omit<CanvasProps, 'scopeKey'> & { storageKey: string }) {
  const marker = useId();
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const animation = useRef(0);
  const suppressClick = useRef(false);
  const [layout, setLayout] = useState(() => initialLayout(storageKey));
  const pendingGroup = useRef<{ id: number; timer: number } | null>(null);
  const [preview, setPreview] = useState<Change | null>(null);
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
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      cancelAnimationFrame(animation.current);
      window.clearTimeout(pendingGroup.current?.timer);
    };
  }, [storageKey]);
  function save(
    change:
      | Change
      | 'restore'
      | 'setBaseline'
      | { kind: 'restoreNode'; key: string }
      | { kind: 'setNodeBaseline'; key: string; point: Point },
  ) {
    const apply = (current: Layout): Layout => {
      if (change === 'restore') return { ...current, nodes: current.baseline };
      if (change === 'setBaseline') {
        const nodes = { ...current.nodes };
        for (const [key, p] of graph.positions) nodes[key] ??= { x: p.x, y: p.y };
        return { ...current, nodes, baseline: nodes };
      }
      if (change.kind === 'size') return { ...current, size: change.size };
      if (change.kind === 'setNodeBaseline')
        return { ...current, baseline: { ...current.baseline, [change.key]: change.point } };
      if (change.kind === 'restoreNode') {
        const nodes = { ...current.nodes };
        if (current.baseline[change.key]) nodes[change.key] = current.baseline[change.key];
        else delete nodes[change.key]; // Use the chronological position until a baseline is chosen.
        return { ...current, nodes };
      }
      return { ...current, nodes: { ...current.nodes, [change.key]: change.point } };
    };
    // Merge the single changed item with the current browser copy (other tabs may edit too).
    let next = apply(layout);
    try {
      if (!storageFailed) next = apply(initialLayout(storageKey));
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
  for (const [key, auto] of graph.positions) {
    const p =
      preview?.kind === 'node' && preview.key === key ? preview.point : (layout.nodes[key] ?? auto);
    positions.set(key, { node: auto.node, x: p.x, y: p.y });
    width = Math.max(width, p.x + cardWidth + 70);
    height = Math.max(height, p.y + cardHeight + 70);
  }
  const dirty = [...positions].some(([key, point]) => {
    const base = layout.baseline[key] ?? graph.positions.get(key);
    return base && (base.x !== point.x || base.y !== point.y);
  });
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
    const base = { id: e.pointerId, start, cursor: start, moved: false, next: null };
    if (key !== undefined) {
      const p = positions.get(key);
      if (!p) return;
      const rect = map.current.getBoundingClientRect();
      gesture.current = {
        ...base,
        kind: 'node',
        key,
        offset: { x: start.x - rect.left - p.x, y: start.y - rect.top - p.y },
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
    if (!map.current) return;
    if (g.kind === 'node') {
      const rect = map.current.getBoundingClientRect();
      g.next = {
        kind: 'node',
        key: g.key,
        point: {
          x: Math.max(0, Math.round(g.cursor.x - rect.left - g.offset.x)),
          y: Math.max(0, Math.round(g.cursor.y - rect.top - g.offset.y)),
        },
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
  function scrollAtEdge() {
    animation.current = 0;
    const g = gesture.current;
    const box = scroller.current;
    if (g?.kind !== 'node' || !g.moved || !box) return;
    const r = box.getBoundingClientRect();
    const step = (coord: number, low: number, high: number) =>
      coord < low + 24 ? -12 : coord > high - 24 ? 12 : 0;
    const dx = step(g.cursor.x, r.left, r.right);
    const dy = step(g.cursor.y, r.top + 42, r.bottom);
    if (dx || dy) {
      box.scrollBy(dx, dy);
      update(g);
      animation.current = requestAnimationFrame(scrollAtEdge);
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    g.cursor = { x: e.clientX, y: e.clientY };
    if (!g.moved && Math.hypot(g.cursor.x - g.start.x, g.cursor.y - g.start.y) < 4) return;
    g.moved = true;
    update(g);
    if (g.kind === 'node' && !animation.current)
      animation.current = requestAnimationFrame(scrollAtEdge);
  }
  function finish(e: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    cancelAnimationFrame(animation.current);
    animation.current = 0;
    if (g.moved && !cancelled) {
      g.cursor = { x: e.clientX, y: e.clientY };
      update(g);
      if (g.next) save(g.next);
    }
    if (g.moved || cancelled) pendingGroup.current = null;
    suppressClick.current = g.moved || cancelled;
    gesture.current = null;
    setPreview(null);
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
        point: { x: Math.max(0, p.x + dir.x * amount), y: Math.max(0, p.y + dir.y * amount) },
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
  return (
    <>
      <div
        className="workflow-frame"
        ref={frame}
        style={size ?? undefined}
        onPointerMove={move}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
      >
        <div
          ref={scroller}
          className="workflow-scroll"
          role="region"
          aria-label="按月份排列的关系图，可滚动"
          tabIndex={0}
        >
          <div className="workflow-sheet" style={{ width: width + wireGutter }}>
            <div className="workflow-months">
              {graph.headers.map((h) => (
                <div
                  key={h.month}
                  data-workflow-month={h.month}
                  style={{ left: h.x + wireGutter, width: h.width }}
                >
                  <time dateTime={h.month}>{h.month}</time>
                </div>
              ))}
            </div>
            <div className="workflow-map" ref={map} style={{ height, marginLeft: wireGutter }}>
              <svg
                className="workflow-lines"
                width={width}
                height={height}
                role="group"
                aria-label="有向关联"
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
                {graph.edges.map((edge) => {
                  const a = positions.get(edge.from),
                    b = positions.get(edge.to);
                  if (!a || !b) return null;
                  return (
                    <g
                      key={edge.from + '/' + edge.to}
                      data-from={edge.from}
                      data-to={edge.to}
                      role="img"
                      aria-label={edge.label}
                      className={
                        selectedKey && selectedKey !== edge.from && selectedKey !== edge.to
                          ? 'workflow-muted'
                          : undefined
                      }
                    >
                      <title>{edge.label}</title>
                      <path
                        className={'workflow-edge ' + edge.kind}
                        d={edgePath(a, b)}
                        markerEnd={'url(#' + marker + edge.kind + ')'}
                      />
                    </g>
                  );
                })}
              </svg>
              {[...positions].map(([key, p]) => {
                const { node } = p;
                const dragging = preview?.kind === 'node' && preview.key === key;
                return (
                  <Fragment key={key}>
                    <button
                      type="button"
                      data-workflow-node={key}
                      className={`workflow-node ${node.kind}${selectedKey && selectedKey !== key && !neighbors.has(key) ? ' workflow-muted' : ''}${dragging ? ' is-dragging' : ''}`}
                      aria-pressed={selectedKey === key}
                      aria-label={`${nodeLabels[node.kind]} ${node.title} · ${node.month} · ${node.status}`}
                      style={{ left: p.x, top: p.y, width: cardWidth, height: cardHeight }}
                      onPointerDown={(e) => begin(e, key)}
                      onKeyDown={(e) => keyMove(e, key)}
                      onClick={(e) => {
                        if (!e.detail || !suppressClick.current) {
                          if (node.kind === 'group' && onOpenGroup)
                            activateGroup(node.id, e.detail === 0);
                          else onSelect(selectedKey === key ? null : key);
                        }
                        suppressClick.current = false;
                      }}
                    >
                      <span className="workflow-type">
                        {nodeLabels[node.kind]} <time dateTime={node.month}>{node.month}</time>
                      </span>
                      <strong title={node.title}>{node.title}</strong>
                      <span className="workflow-status">{node.status}</span>
                    </button>
                    <div
                      className="workflow-node-menu"
                      ref={menuKey === key ? menu : undefined}
                      style={{ left: p.x + cardWidth - 32, top: p.y + 2 }}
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
                        title="节点布局"
                        aria-label={`${node.title}布局选项`}
                        aria-expanded={menuKey === key}
                        onClick={() => {
                          window.clearTimeout(pendingGroup.current?.timer);
                          pendingGroup.current = null;
                          setMenuKey(menuKey === key ? null : key);
                        }}
                      >
                        ⋯
                      </button>
                      {menuKey === key && (
                        <div
                          className="workflow-node-options"
                          role="group"
                          aria-label={`${node.title}的位置`}
                        >
                          <button
                            type="button"
                            title="保存此节点的位置"
                            onClick={() => {
                              save({ kind: 'setNodeBaseline', key, point: { x: p.x, y: p.y } });
                              closeNodeMenu();
                            }}
                          >
                            修改
                          </button>
                          <button
                            type="button"
                            title="恢复此节点的位置"
                            onClick={() => {
                              save({ kind: 'restoreNode', key });
                              closeNodeMenu();
                            }}
                          >
                            恢复
                          </button>
                        </div>
                      )}
                    </div>
                    {node.kind === 'group' && onGroupDetails && (
                      <button
                        type="button"
                        className="workflow-detail-button"
                        aria-label={`查看${node.title}详情`}
                        style={{ left: p.x + cardWidth - 48, top: p.y + cardHeight - 25 }}
                        onClick={() => {
                          window.clearTimeout(pendingGroup.current?.timer);
                          pendingGroup.current = null;
                          onGroupDetails(node.id);
                        }}
                      >
                        详情
                      </button>
                    )}
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>
        <div className="workflow-grip-bar">
          <button
            className="workflow-grip"
            aria-label="调整画布大小"
            title="拖动调整大小，或使用方向键"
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
          title="将当前位置保存为布局基准"
          onClick={() => save('setBaseline')}
        >
          修改
        </button>
        <button
          className="text-button"
          title="恢复到保存的布局基准"
          disabled={!dirty}
          onClick={() => save('restore')}
        >
          恢复
        </button>
        <button
          className="text-button"
          disabled={!layout.size}
          onClick={() => save({ kind: 'size', size: null })}
        >
          默认尺寸
        </button>
        {storageFailed && <span role="status">浏览器无法保存布局，本页内仍可调整。</span>}
      </div>
    </>
  );
}
