import { resolveNoteRef } from './noteRefs';
import type { NoteItem, Project, Task } from './types';

export function noteLinks(n: NoteItem, project: Project | undefined, tasks: Task[]) {
  return n.refs.map(r => resolveNoteRef(r, project, tasks)).filter(r => r !== null)
    .map(({ ref, label }) => ({ kind: ref.kind, id: ref.id, label, ...(ref.kind === 'deliverable' && ref.evidence && { evidence: true }) }));
}

/** 先由调用方选择允许检索的文本。位置从 1 开始，按原始换行计数。 */
export function matchNote(title: string, content: string, term: string, limit: number) {
  const query = term.toLowerCase();
  const inTitle = !!query && title.toLowerCase().includes(query);
  const index = content.toLowerCase().indexOf(query);
  if (index < 0 && !inTitle) return;
  const at = Math.max(0, index);
  const line = 1 + (content.slice(0, at).match(/\n/g)?.length ?? 0);
  const body = content.replace(/\s+/g, ' ').trim();
  const start = Math.max(0, body.toLowerCase().indexOf(query) - Math.floor(limit / 4));
  const snippet = (start ? '…' : '') + body.slice(start, start + limit) + (body.length > start + limit ? '…' : '');
  return { snippet, line, inTitle, inText: index >= 0 && !!body };
}
