export type QueuedMutation = {
  id: string;
  createdAt: string;
  path: string;
  method: string;
  body: unknown;
};

const KEY = 'pos_offline_queue_v1';

function read(): QueuedMutation[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as QueuedMutation[]; } catch { return []; }
}
function write(items: QueuedMutation[]) { localStorage.setItem(KEY, JSON.stringify(items)); }

export function enqueue(path: string, method: string, body: unknown): QueuedMutation {
  const item: QueuedMutation = { id: `q_${Date.now()}_${Math.random().toString(36).slice(2,8)}`, createdAt: new Date().toISOString(), path, method, body };
  const items = read(); items.push(item); write(items);
  return item;
}
export function listQueue(): QueuedMutation[] { return read(); }
export function removeQueued(id: string) { write(read().filter((x) => x.id !== id)); }
export function clearQueue() { write([]); }
