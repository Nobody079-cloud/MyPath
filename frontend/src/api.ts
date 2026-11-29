import type { State } from './types';
import { isMessage } from './i18n';
// Undefined before the first successful state load. Null means the server has no revision.
let storageRevision: string | null | undefined;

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
  const nextRevision = typeof body.storageRevision === 'string' ? body.storageRevision : null;
  if (storageRevision !== undefined && nextRevision !== storageRevision) {
    window.location.reload();
    throw new Error('数据库已更换，请刷新页面后重试。');
  }
  storageRevision = nextRevision;
  return body as State;
}
function postCommand(op: string, data: object) {
  return request('/api/command', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(typeof storageRevision === 'string'
        ? { 'X-Planner-Storage-Revision': storageRevision }
        : {}),
    },
    body: JSON.stringify({ op, data }),
  });
}
export function command(op: string, data: object): Promise<{ id: number }> {
  return postCommand(op, data);
}

export async function loadStorage(): Promise<{ path: string; configurable: boolean }> {
  const body: unknown = await request('/api/storage');
  if (
    !body ||
    typeof body !== 'object' ||
    !('path' in body) ||
    typeof body.path !== 'string' ||
    !('configurable' in body) ||
    typeof body.configurable !== 'boolean'
  )
    throw new Error('数据格式异常');
  return { path: body.path, configurable: body.configurable };
}

export async function chooseStorageFolder(): Promise<string | null> {
  const body: unknown = await postCommand('storage.choose', {});
  if (
    !body ||
    typeof body !== 'object' ||
    !('path' in body) ||
    (body.path !== null && typeof body.path !== 'string')
  )
    throw new Error('数据格式异常');
  return body.path;
}
