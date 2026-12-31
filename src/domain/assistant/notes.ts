import { matchNote, noteLinks } from '../noteFacts';
import { sameRef } from '../noteRefs';
import { NOTE_TEMPLATE_LABEL, type NoteItem, type NoteRef, type NoteTemplate, type SandglassSnapshot } from '../types';
import { page, type PageOptions } from '../workFacts';
import { isoDateOfTs } from '../../utils/date';
import { answerList, brief, clean, response, source } from './context';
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

// 目录单独投影，不能把 NoteItem 或正文授权带给调用方。
export function catalogNotes(data: Records, scope: Scope, projectIds?: string[]) {
  const view = resolveScope(data, scope);
  const projects = new Map(view.projects.map(p => [p.id, p]));
  if (view.mode === 'none' || view.mode === 'selected' && !projects.size ||
      projectIds && (!projectIds.length || projectIds.some(id => !projects.has(id)))) {
    return { status: 'unauthorized' as const };
  }
  return data.notes.flatMap(n => {
    if (n.private) return [];
    const project = n.projectId ? projects.get(n.projectId) : undefined;
    if (projectIds ? !project || !projectIds.includes(project.id) : view.mode === 'selected' && !project) return [];
    const links = project ? noteLinks(n, project, view.tasks)
      .filter(r => !scope.taskId || r.kind === 'task' && r.id === scope.taskId) : [];
    // resolveScope 已将任务、阶段和交付物裁到当前阶段。
    if ((scope.taskId || scope.phaseId) && !links.length) return [];
    return [{
      id: n.id, title: brief(noteText(n.title)) || '无标题笔记', projectId: n.projectId ?? undefined,
      project: project && brief(noteText(project.title)), template: n.template,
      purpose: n.purpose === 'handoff' ? '外部交接' : undefined, pinned: !!n.pinned, updatedAt: n.updatedAt,
      refs: links.slice(0, 5).map(r => ({ ...r, label: brief(noteText(r.label)) })),
    }];
  });
}

type CatalogFilter = {
  projectId?: string; template?: NoteTemplate; pinned?: 'true' | 'false'; query?: string; offset?: number;
};

export function queryNoteCatalog(data: Records | undefined, scope: Scope, filter: CatalogFilter, options: PageOptions = {}) {
  if (!data) return { status: 'unavailable' as const };
  const notes = catalogNotes(data, scope, filter.projectId === undefined ? undefined : [filter.projectId]);
  if (!Array.isArray(notes)) return notes;
  const query = filter.query?.trim().toLowerCase();
  const hits = notes.filter(n => (!filter.template || n.template === filter.template) &&
    (filter.pinned === undefined || n.pinned === (filter.pinned === 'true')) &&
    (!query || n.title.toLowerCase().includes(query))).sort((a, b) => b.updatedAt - a.updatedAt);
  const rows = page(hits, { limit: 8, offset: filter.offset, ...options });
  const items = rows.items.map(n => ({ ...n, template: NOTE_TEMPLATE_LABEL[n.template], updatedAt: isoDateOfTs(n.updatedAt) }));
  return { status: 'ok' as const, items, meta: rows.meta };
}

export function noteCatalogAnswer(data: Records, scope: Scope, question: string) {
  const q = question.replace(/\s/g, '');
  if (!/^(?:请|帮我)?(?:(?:你能看到)?我?(?:现在|目前)?有哪些|列出(?:我的)?|看看(?:我的)?)(?:置顶的?)?笔记(?:标题|目录|清单)?[吗呢]?[?？。]?$/.test(q)) return;
  const pinned = q.includes('置顶');
  const rows = queryNoteCatalog(data, scope, { pinned: pinned ? 'true' : undefined });
  if (rows.status !== 'ok') return response('当前范围未开放笔记目录。');
  const sources = rows.items.map(n => source('note', n, n.projectId,
    [n.pinned && '置顶', n.project, n.template, n.updatedAt].filter(Boolean).join(' · ')));
  const heading = '当前范围共 ' + rows.meta.total + ' 篇' + (pinned ? '置顶' : '') + '非隐私笔记' +
    (rows.meta.nextOffset ? '，按更新时间列出最近 ' + sources.length + ' 篇' : '');
  return answerList(heading, sources, '仅列非隐私笔记标题。查正文请用 @/+ 引用笔记，或选中项目后开启「按需检索关联笔记」。');
}
