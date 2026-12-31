import { create } from 'zustand';
import { normalizeMemory, type AssistantMemory, type MemoryDraft } from '../domain/assistant/memory';
import { parseDateInput } from '../utils/date';

const key = 'sandglass.assistant.memories.v1';
export const memoryLimit = 60;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v === v.trim() && v.length <= 200;
const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function sanitize(value: unknown): AssistantMemory | undefined {
  if (!record(value) || !id(value.id) || typeof value.text !== 'string' || typeof value.enabled !== 'boolean' ||
    !time(value.createdAt) || !time(value.updatedAt) || value.updatedAt < value.createdAt) return;
  const text = normalizeMemory(value.text);
  const { scope, source, expiresOn } = value;
  if (!text || text.length > 200 || !record(scope) || !record(source)) return;
  if (expiresOn !== undefined) {
    if (typeof expiresOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) return;
    const date = parseDateInput(expiresOn, expiresOn);
    if (!('value' in date) || date.value !== expiresOn) return;
  }
  let target: AssistantMemory['scope'];
  if (scope.kind === 'global' && scope.projectId === undefined) target = { kind: 'global' };
  else if (scope.kind === 'project' && id(scope.projectId)) target = { kind: 'project', projectId: scope.projectId };
  else return;
  let origin: AssistantMemory['source'];
  if (source.kind === 'manual') origin = { kind: 'manual' };
  else if (source.kind === 'conversation' && typeof source.quote === 'string' && source.quote.trim() &&
    source.quote.length <= 4000 && (source.topicId === undefined || id(source.topicId))) {
    origin = { kind: 'conversation', quote: source.quote, topicId: source.topicId };
  } else return;
  return { id: value.id, text, enabled: value.enabled, expiresOn, scope: target, source: origin,
    createdAt: value.createdAt, updatedAt: value.updatedAt };
}

export function readMemories() {
  const rows: AssistantMemory[] = [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!record(saved) || saved.version !== 1 || !Array.isArray(saved.memories)) return [];
    for (const item of saved.memories) {
      const m = sanitize(item);
      if (m && !rows.some(row => row.id === m.id)) rows.push(m);
      if (rows.length === memoryLimit) break;
    }
  } catch { /* 存储不可用时仍可使用助理。 */ }
  return rows;
}

type State = {
  memories: AssistantMemory[];
  addMemory: (draft: MemoryDraft) => boolean;
  updateMemory: (id: string, patch: Partial<Pick<AssistantMemory, 'text' | 'scope' | 'expiresOn' | 'enabled'>>) => boolean;
  toggleMemory: (id: string) => boolean;
  removeMemory: (id: string) => boolean;
  restoreMemory: (memory: AssistantMemory, index?: number) => boolean;
  clearMemories: () => boolean;
  pruneMissingProjects: (existingProjectIds: string[]) => boolean;
};

export const useMemoryStore = create<State>((set, get) => {
  function save(memories: AssistantMemory[]) {
    try { localStorage.setItem(key, JSON.stringify({ version: 1, memories })); }
    catch { return false; }
    set({ memories });
    return true;
  }
  return {
    memories: readMemories(),
    addMemory(draft) {
      const now = Date.now();
      const m = sanitize({ ...draft, id: crypto.randomUUID(), enabled: true, createdAt: now, updatedAt: now });
      return !!m && get().memories.length < memoryLimit && save([m, ...get().memories]);
    },
    updateMemory(id, patch) {
      const old = get().memories.find(m => m.id === id);
      if (!old) return false;
      const next = sanitize({ ...old, ...patch, updatedAt: Math.max(Date.now(), old.updatedAt + 1) });
      return !!next && save(get().memories.map(m => m === old ? next : m));
    },
    toggleMemory(id) {
      const old = get().memories.find(m => m.id === id);
      return !!old && get().updateMemory(id, { enabled: !old.enabled });
    },
    removeMemory: id => save(get().memories.filter(m => m.id !== id)),
    restoreMemory(memory, index = 0) {
      const current = get().memories;
      const m = sanitize(memory);
      if (!m || current.length >= memoryLimit || current.some(row => row.id === m.id)) return false;
      const at = Math.max(0, Math.min(index, current.length));
      return save([...current.slice(0, at), m, ...current.slice(at)]);
    },
    clearMemories: () => save([]),
    pruneMissingProjects: ids => save(get().memories.filter(m => m.scope.kind === 'global' || ids.includes(m.scope.projectId))),
  };
});
