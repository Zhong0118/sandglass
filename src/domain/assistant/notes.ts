import { matchNote, noteLinks } from '../noteFacts';
import { sameRef } from '../noteRefs';
import type { NoteItem, NoteRef, SandglassSnapshot } from '../types';
import { page, type PageOptions } from '../workFacts';
import { brief, clean } from './context';
import { resolveScope, type Scope } from './scope';

// 先剔除图片、链接和路径，再匹配关键词。保留换行，来源可以定位到原文。
export function noteText(text: string) {
  return text.split(/\r\n?|\n/).map(line => clean(line
    .replace(/!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>|data:image\/\S+/gi, '〔图片〕')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))).join('\n');
}

function noteExcerpt(n: NoteItem, term: string) {
  const title = brief(noteText(n.title)) || '无标题笔记';
  const match = matchNote(title, noteText(n.content), term, 120);
  return match && { ...match, title };
}

type Records = Pick<SandglassSnapshot, 'projects' | 'notes' | 'tasks' | 'focusSessions'>;
type NoteQuery = { query?: string; projectIds?: string[]; noteId?: string; ref?: NoteRef };

export function queryNotes(data: Records | undefined, scope: Scope, filter: NoteQuery, options: PageOptions = {}) {
  if (!data) return { status: 'unavailable' as const };
  const view = resolveScope(data, scope, filter.projectIds);
  const linked = scope.linkedNotes && scope.projects.length && view.projects.length;
  if (!view.notes.length && !linked) return { status: 'unauthorized' as const };
  const { ref } = filter;
  const hits = view.notes.flatMap(n => {
    if (filter.noteId !== undefined && n.id !== filter.noteId) return [];
    const project = view.projects.find(p => p.id === n.projectId);
    const refs = project ? noteLinks(n, project, view.tasks)
      .filter(r => !scope.taskId || r.kind === 'task' && r.id === scope.taskId) : [];
    if (ref && !refs.some(r => sameRef(r, ref))) return [];
    const hit = noteExcerpt(n, filter.query?.trim() ?? '');
    if (!hit) return [];
    return [{ id: n.id, projectId: project?.id, title: hit.title, snippet: hit.snippet, line: hit.line,
      updatedAt: n.updatedAt, refs: refs.map(r => ({ ...r, label: brief(noteText(r.label)) })) }];
  });
  hits.sort((a, b) => b.updatedAt - a.updatedAt);
  return { status: 'ok' as const, ...page(hits, { limit: 5, ...options }) };
}
