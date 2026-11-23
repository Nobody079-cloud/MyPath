import type { State } from './types';
async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || '操作失败，请重试');
  return body;
}
export async function loadState(): Promise<State> {
  const body = await request('/api/state');
  if (
    !['goals', 'groups', 'actions', 'links', 'conditions', 'entries'].every((key) =>
      Array.isArray(body[key]),
    )
  )
    throw new Error('数据格式异常');
  // A running v3 server can serve the rebuilt frontend until the next restart.
  if (body.dependencies === undefined) body.dependencies = [];
  if (!Array.isArray(body.dependencies)) throw new Error('连线数据格式异常');
  return body as State;
}
export function command(op: string, data: object): Promise<{ id: number }> {
  return request('/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, data }),
  });
}
