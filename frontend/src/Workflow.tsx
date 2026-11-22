import { useMemo, useState } from 'react';
import type { State } from './types';
import { WorkflowCanvas } from './WorkflowCanvas';
import { buildDiagram, nodeLabels } from './workflowGraph';
import './workflow.css';

export function Workflow({ state }: { state: State }) {
  const graph = useMemo(() => buildDiagram(state), [state]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey === null ? undefined : graph.positions.get(selectedKey)?.node;
  const connections = selected
    ? graph.edges.filter(
        (edge) =>
          (edge.from === selected.key || edge.to === selected.key) &&
          !(selected.kind === 'group' && edge.kind === 'group'),
      )
    : [];
  return (
    <section className="workflow" aria-label="规划工作流">
      <div className="workflow-key">
        {graph.positions.size === 0 ? (
          <span>还没有规划记录。创建目标、任务组、行动或等待条件后，即可在这里排列。</span>
        ) : (
          <>
            <span>
              <i className="group" />
              组内行动
            </span>
            <span>
              <i />
              行动贡献
            </span>
            <span>
              <i className="condition" />
              前置条件
            </span>
          </>
        )}
      </div>
      <WorkflowCanvas graph={graph} selectedKey={selected?.key ?? null} onSelect={setSelectedKey} />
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
          {selected.kind === 'group' && selected.actions.length > 0 && (
            <details>
              <summary>查看这 {selected.actions.length} 项行动</summary>
              <ul>
                {selected.actions.map((a) => (
                  <li key={a.id}>
                    {a.scheduledMonth} · {a.done ? '已完成' : '待完成'} · {a.title}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </section>
  );
}
