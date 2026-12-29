import type { AssistantAnswer } from '../domain/assistant';
import type { Project } from '../domain/types';
import type { Scope } from './state';

export type Turn = AssistantAnswer & {
  report?: import('./insights').Query;
  analysisSummary?: string;
  question: string;
  scope: Scope;
  time: number;
  model?: string;
  local?: string;
};
export type Topic = {
  id: string;
  title: string;
  updated: number;
  pinned?: boolean;
  archived?: boolean;
  turns: Turn[];
};
export function extendTopic(topic: Topic | undefined, turn: Turn): Topic {
  return {
    ...(topic ?? { id: crypto.randomUUID(), title: turn.question.replace(/\s+/g, ' ').slice(0, 48) }),
    updated: turn.time, archived: false, turns: [...(topic?.turns ?? []), turn],
  };
}
// 临时授权只在当前引用下有效。检索片段也可能出现在本机答复正文里，不能写入话题历史。
export function endNoteSearch(topic: Topic): Topic {
  if (!topic.turns.some(t => t.scope.linkedNotes)) return topic;
  return { ...topic, turns: topic.turns.map(t => {
    if (!t.scope.linkedNotes) return t;
    const scope = { ...t.scope, linkedNotes: false };
    const excerpt = t.sources.some(s => s.kind === 'note' && !scope.notes.includes(s.id));
    if (!excerpt) return { ...t, scope };
    return { ...t, scope, sources: [], list: undefined, local: undefined,
      text: t.model ? t.text : '关联笔记片段已清除，可重新授权后查询。' };
  }) };
}
export function topicProjects(topic: Topic) {
  return [...new Set(topic.turns.flatMap(t => t.scope.projects))];
}
export type HistoryFilter = { query: string; project: string; tab: 'recent' | 'archive' | 'pin' };
export function findTopics(topics: Topic[], projects: Project[], filter: HistoryFilter) {
  const term = filter.query.trim().toLocaleLowerCase();
  const titles = new Map(projects.map(p => [p.id, p.title]));
  return topics.filter(t => filter.tab === 'archive' ? t.archived : !t.archived && (filter.tab !== 'pin' || t.pinned))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated)
    .flatMap(topic => {
      const ids = topicProjects(topic);
      if (filter.project === '-' ? ids.length : filter.project && !ids.includes(filter.project)) return [];
      const fields = [topic.title, ...ids.map(id => titles.get(id) ?? '')];
      let match = -1;
      let excerpt = '';
      if (term && !fields.some(t => t.toLocaleLowerCase().includes(term))) {
        match = topic.turns.findIndex(t => [t.question, t.text, t.local].some(s => s?.toLocaleLowerCase().includes(term)));
        if (match < 0) return [];
        const t = topic.turns[match];
        const body = [t.question, t.text, t.local].find(s => s?.toLocaleLowerCase().includes(term))!;
        const start = body.toLocaleLowerCase().indexOf(term);
        excerpt = (start > 16 ? '…' : '') + body.slice(Math.max(0, start - 16), start + term.length + 36);
      }
      return [{ topic, ids, match, excerpt }];
    });
}

// 每个话题单独提交，避免占用工作台 localStorage，也不进入备份或 MCP 快照。
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('sandglass-assistant', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('topics', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
}
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('topics', mode);
    const request = action(tx.objectStore('topics'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const saveTopic = (t: Topic) => transaction('readwrite', store => store.put(t));
export const removeTopic = (id: string) => transaction('readwrite', store => store.delete(id));
export const eraseTopics = async () => {
  if (typeof indexedDB !== 'undefined') await transaction('readwrite', store => store.clear());
};
export async function listTopics(): Promise<Topic[]> {
  const rows = await transaction('readonly', store => store.getAll());
  return rows.filter(t => typeof t?.title === 'string' && typeof t.id === 'string' && Array.isArray(t.turns) &&
    t.turns.length && t.turns.every((v: Turn) => typeof v?.text === 'string' && typeof v.question === 'string' &&
      Array.isArray(v.scope?.projects) && Array.isArray(v.scope?.notes) && Array.isArray(v.sources)));
}
