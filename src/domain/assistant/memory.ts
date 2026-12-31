import { namedProjects } from './context';
import { resolveScope, type Scope } from './scope';
import type { Project } from '../types';

export type AssistantMemory = {
  id: string;
  text: string;
  scope: { kind: 'global' } | { kind: 'project'; projectId: string };
  enabled: boolean;
  expiresOn?: string;
  source: { kind: 'manual' } | { kind: 'conversation'; topicId?: string; quote: string };
  createdAt: number;
  updatedAt: number;
};
export type MemoryDraft = Pick<AssistantMemory, 'text' | 'scope' | 'expiresOn' | 'source'>;
type Records = Parameters<typeof resolveScope>[0];

export const normalizeMemory = (text: string) => text.trim().replace(/\s+/g, ' ');
// 名称只供展示或建议范围，保存和读取都使用 ID。
export function memoryProjectLabel(projects: Project[], id: string) {
  const p = projects.find(item => item.id === id);
  if (!p) return '已删除项目';
  return projects.some(other => other.id !== id && other.title === p.title)
    ? [p.title, p.groupName, id.slice(-6)].filter(Boolean).join(' · ') : p.title;
}

export const isMemoryExpired = (m: AssistantMemory, today: string) => !!m.expiresOn && m.expiresOn < today;

export function memoryStatus(m: AssistantMemory, projects: Pick<Project, 'id'>[], today: string) {
  const { scope } = m;
  if (scope.kind === 'project' && !projects.some(p => p.id === scope.projectId)) return 'missing_project';
  if (!m.enabled) return 'disabled';
  return isMemoryExpired(m, today) ? 'expired' : 'active';
}

// 仅发送完整条目，保持用户在设置里看到的顺序。
export function selectMemories(memories: AssistantMemory[], projectIds: string[], today: string) {
  const result: AssistantMemory[] = [];
  let space = 1200;
  for (const m of memories) {
    if (!m.enabled || isMemoryExpired(m, today) || m.text.length > space ||
      (m.scope.kind === 'project' && !projectIds.includes(m.scope.projectId))) continue;
    result.push(m);
    space -= m.text.length;
    if (result.length === 12) break;
  }
  return result;
}

export function resolveMemories(memories: AssistantMemory[], data: Records, scope: Scope, today: string) {
  if (!memories.length || scope.skipMemories) return [];
  const view = resolveScope(data, scope);
  if (view.stale || view.mode === 'none') return [];
  return selectMemories(memories, view.mode === 'selected' ? view.projects.map(p => p.id) : [], today);
}

// 话题只保存版本指纹，不保存约定或出处。空集兼容尚无约定的旧话题。
export function memoryDigest(active: AssistantMemory[]) {
  if (!active.length) return;
  const raw = JSON.stringify(active.map(m => [m.id, m.updatedAt, m.text, m.scope.kind === 'project' && m.scope.projectId, m.expiresOn]));
  let a = 2166136261, b = 5381;
  for (let i = 0; i < raw.length; i++) {
    a = Math.imul(a ^ raw.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ raw.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

export function memoryMaterials(active: AssistantMemory[]) {
  return active.length ? active.map(({ text, scope }) => ({
    约定: text, 范围: scope.kind === 'global' ? '全局' : { projectId: scope.projectId },
  })) : undefined;
}

const signal = /记住|记一下|以后|平时|默认|长期|每[天日周月]|工作日|习惯|尽量不要|固定|一直|周报只|汇报只|偏好/;
const command = /^(?:以后)?(?:请)?(?:帮我)?记(?:住|一下)[：:，,\s]*/;

export function detectMemoryProposal(question: string, data: Records, scope: Scope, existing: AssistantMemory[], today: string): MemoryDraft | undefined {
  const quote = normalizeMemory(question);
  if (!signal.test(quote) || /(?:别|不要|不用|无需)记(?:住|一下)/.test(quote)) return;
  if (!/^(?:以后)?(?:请)?(?:帮我)?记(?:住|一下)\s*[:：]/.test(quote) &&
    /[?？]|[吗呢][。！!]*$|是否|能不能|能否|可不可以|什么|怎么|如何|哪[些个天里]|多少|几[点次天]/.test(quote)) return;
  const text = quote.replace(command, '');
  if (!text || text.length > 200) return;
  const view = resolveScope(data, scope);
  if (view.stale) return;
  const matches = view.mode === 'selected' && view.projects.length === 1 ? view.projects : namedProjects(view.projects, quote);
  const id = !/全局|所有项目|全部项目/.test(quote) && matches.length === 1 ? matches[0].id : undefined;
  if (existing.some(m => m.enabled && !isMemoryExpired(m, today) && normalizeMemory(m.text) === text &&
    (m.scope.kind === 'global' ? !id : m.scope.projectId === id))) return;
  return { text, scope: id ? { kind: 'project', projectId: id } : { kind: 'global' }, source: { kind: 'conversation', quote } };
}
