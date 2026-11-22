import { useMemo, useState } from 'react';
import type { State } from './types';
import { WorkflowCanvas } from './WorkflowCanvas';
import { buildDiagram, nodeLabels } from './workflowGraph';
import './workflow.css';

export function Workflow({ state, groupId = null }: { state: State; groupId?: number | null }) {
  const graph = useMemo(() => buildDiagram(state, groupId), [state, groupId]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey === null ? undefined : graph.positions.get(selectedKey)?.node;
  const connections = selected
    ? graph.edges.filter((edge) => edge.from === selected.key || edge.to === selected.key)
    : [];
  return (
    <section className="workflow" aria-label={groupId === null ? '规划工作流' : '组内关系图'}>
      {graph.positions.size === 0 ? (
        <p className="workflow-empty">{groupId === null ? '暂无规划' : '暂无成员'}</p>
      ) : (
        groupId === null && (
          <div className="workflow-key">
            <span>
              <i />
              行动贡献
            </span>
            <span>
              <i className="condition" />
              前置条件
            </span>
          </div>
        )
      )}
      <WorkflowCanvas
        graph={graph}
        selectedKey={selected?.key ?? null}
        onSelect={setSelectedKey}
        scopeKey={groupId === null ? 'overview' : `group-${groupId}`}
        onOpenGroup={(id) => {
          window.location.hash = `groups/${id}`;
        }}
        onGroupDetails={(id) => {
          window.location.hash = `groups/${id}/details`;
        }}
      />
      {selected && (
        <section className="workflow-inspector" aria-label="选中节点详情">
          <h3>{selected.title}</h3>
          <p>
            <time dateTime={selected.month}>{selected.month}</time> · {nodeLabels[selected.kind]} ·{' '}
            {selected.status}
          </p>
          {selected.kind === 'condition' && selected.result && <p>实际结果：{selected.result}</p>}
          {connections.length > 0 && (
            <ul>
              {connections.map((edge) => (
                <li key={`${edge.from}/${edge.to}`}>{edge.label}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
