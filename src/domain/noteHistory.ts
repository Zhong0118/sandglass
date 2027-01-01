import { uid } from './taskPatch';
import { notePapers, type NoteItem, type NoteVersion } from './types';
import { unlinkNote } from './noteLinks';

// 旧快照没有这些字段。关闭时移除键，交接始终可供外部读取。
export function normalizeNoteFlags({ paper, pinned, private: hidden, ...note }: NoteItem): NoteItem {
  return { ...note, ...(paper && notePapers.includes(paper) && { paper }), ...(pinned === true && { pinned }), ...(hidden === true && note.purpose !== 'handoff' && { private: true }) };
}

const edits = new WeakMap<NoteItem, number>();
export const finishNoteEdit = (note: NoteItem) => { edits.delete(note); };
const same = (a: NoteVersion, b: NoteItem) => a.content === b.content && a.title === b.title && a.projectId === b.projectId;

export function versionsFor(note: NoteItem, now: number, name?: string): NoteVersion[] {
  const { title, content, projectId } = note;
  const versions = note.versions ?? [];
  if (versions[0] && same(versions[0], note) && !name) return versions;
  const version = { id: uid('revision'), at: now, name, title, content, projectId };
  let automatic = 0;
  return [version, ...versions].filter(v => v.name || ++automatic <= 20);
}

// 当前正文始终随笔记保存。一次连续编辑只保存开头，下一次编辑再留住这次的结果。
export function editNote(note: NoteItem, patch: Partial<NoteItem>, now: number, separate = false): NoteItem {
  const next = normalizeNoteFlags({ ...note, ...patch, updatedAt: now });
  if (next.projectId !== note.projectId) { next.refs = []; next.content = unlinkNote(next.content); }
  const start = edits.get(note);
  // 仅换纸色保留最近编辑时间及正在进行的连续编辑。
  if ('paper' in patch && Object.keys(patch).length === 1) {
    next.updatedAt = note.updatedAt;
    if (start != null) edits.set(next, start);
    return next;
  }
  if (patch.versions || (next.title === note.title && next.content === note.content)) return next;
  const continued = start != null && !separate && now >= note.updatedAt && now - note.updatedAt < 60_000 && now - start < 300_000;
  if (!continued && (note.title || note.content)) next.versions = versionsFor(note, now);
  if (!separate) edits.set(next, continued ? start : now);
  return next;
}

export function restoreNoteVersion(note: NoteItem, version: NoteVersion, now: number) {
  const content = version.projectId === note.projectId ? version.content : unlinkNote(version.content);
  const restored = { ...note, title: version.title, content, versions: versionsFor(note, now) };
  return { title: version.title, content, versions: versionsFor(restored, now) };
}

export function validNoteVersions(value: unknown): NoteVersion[] {
  if (!Array.isArray(value)) return [];
  return value.filter(v => v && typeof v.id === 'string' && Number.isFinite(v.at) && (!v.name || typeof v.name === 'string') &&
    typeof v.title === 'string' && typeof v.content === 'string' && (v.projectId === null || typeof v.projectId === 'string'));
}
