import type { State } from './types';
import { isMessage } from './i18n';
async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, init).catch(() => {
    throw new Error('无法连接服务器，请检查连接后重试。');
  });
  const body = await response.json().catch(() => {
    throw new Error(response.ok ? '数据格式异常' : '请求失败');
  });
  if (!response.ok) throw new Error(isMessage(body?.error) ? body.error : '请求失败');
  return body;
}
export async function loadState(): Promise<State> {
  const body = await request('/api/state');
  if (
    !body ||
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
