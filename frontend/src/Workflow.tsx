import { useLanguage } from './Language';
import { monthText } from './i18n';
import { useMemo, useState } from 'react';
import type { State } from './types';
import { WorkflowCanvas } from './WorkflowCanvas';
import { buildDiagram, nodeLabels } from './workflowGraph';
import './workflow.css';

export interface WorkflowProps {
  state: State;
  groupId?: number | null;
  busy: boolean;
  onDependency: (from: string, to: string, operation: 'save' | 'remove') => Promise<boolean>;
}

export function Workflow({ state, groupId = null, busy, onDependency }: WorkflowProps) {
  const { t, locale } = useLanguage();
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const graph = useMemo(
    () => buildDiagram(state, groupId, expanded, t),
    [state, groupId, expanded, t],
  );
  const groupNames = useMemo(
    () => new Map(state.groups.map((g) => [g.id, g.title])),
    [state.groups],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey === null ? undefined : graph.positions.get(selectedKey)?.node;
  const connections = selected
    ? graph.edges.filter((edge) => edge.from === selected.key || edge.to === selected.key)
    : [];
  return (
    <section className="workflow" aria-label={groupId === null ? t('规划工作流') : t('组内关系图')}>
      {graph.positions.size === 0 ? (
        <p className="workflow-empty">{groupId === null ? t('暂无规划') : t('暂无成员')}</p>
      ) : (
        groupId === null && (
          <div className="workflow-key">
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
          </div>
        )
      )}
      <WorkflowCanvas
        graph={graph}
        selectedKey={selected?.key ?? null}
        onSelect={setSelectedKey}
        scopeKey={groupId === null ? 'overview' : `group-${groupId}`}
        busy={busy}
        onLink={(from, to) => onDependency(from, to, 'save')}
        expanded={expanded}
        groupNames={groupNames}
        onOpenGroup={(id) =>
          setExpanded((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onGroupDetails={(id) => {
          window.location.hash = `groups/${id}/details`;
        }}
      />
      {selected && (
        <section className="workflow-inspector" aria-label={t('选中节点详情')}>
          <h3>{selected.title}</h3>
          <p>
            <time dateTime={selected.month}>{monthText(locale, selected.month)}</time> ·{' '}
            {t(nodeLabels[selected.kind])} · {selected.status}
          </p>
          {selected.kind === 'condition' && selected.result && (
            <p>
              {t('实际结果：')}
              {selected.result}
            </p>
          )}
          {connections.length > 0 && (
            <ul>
              {connections.map((edge) => (
                <li key={`${edge.from}/${edge.to}`}>
                  {edge.label}
                  {state.dependencies.some(
                    (link) => link.from === edge.from && link.to === edge.to,
                  ) && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => onDependency(edge.from, edge.to, 'remove')}
                    >
                      {t('移除连线')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
