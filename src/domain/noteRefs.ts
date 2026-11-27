import type { NoteItem, NoteRef, Project, Task } from './types';
import { phaseCode, phaseName } from './phase';

export interface ResolvedNoteRef {
  ref: NoteRef;
  label: string;
}

/** 把关联解析成可展示的文字；目标已被删除或不属于该项目时返回 null（展示时直接忽略） */
export function resolveNoteRef(ref: NoteRef, project: Project | undefined, tasks: Task[]): ResolvedNoteRef | null {
  if (!project) return null;
  if (ref.kind === 'milestone') {
    const idx = project.milestones.findIndex((m) => m.id === ref.id);
    return idx < 0 ? null : { ref, label: `${phaseCode(idx)} · ${phaseName(project.milestones[idx].title)}` };
  }
  if (ref.kind === 'deliverable') {
    const d = project.deliverables.find((x) => x.id === ref.id);
    return d ? { ref, label: d.title } : null;
  }
  const t = tasks.find((x) => x.id === ref.id && x.projectId === project.id);
  return t ? { ref, label: t.title } : null;
}

export const sameRef = (a: NoteRef, b: NoteRef) => a.kind === b.kind && a.id === b.id;

/** 直接关联到某个任务 / 交付物 / 阶段的笔记 */
export function notesLinkedTo(notes: NoteItem[], ref: NoteRef): NoteItem[] {
  return notes.filter((n) => n.refs.some((r) => sameRef(r, ref)));
}

/**
 * 某个阶段的「相关笔记」：直接关联到该阶段，或关联到该阶段下的交付物 / 任务。
 * 按最近编辑排序。
 */
export function notesForPhase(notes: NoteItem[], project: Project, tasks: Task[], milestoneId: string): NoteItem[] {
  const deliverableIds = new Set(project.deliverables.filter((d) => d.milestoneId === milestoneId).map((d) => d.id));
  const taskIds = new Set(tasks.filter((t) => t.projectId === project.id && t.milestoneId === milestoneId).map((t) => t.id));
  return notes
    .filter(
      (n) =>
        n.projectId === project.id &&
        n.refs.some(
          (r) =>
            (r.kind === 'milestone' && r.id === milestoneId) ||
            (r.kind === 'deliverable' && deliverableIds.has(r.id)) ||
            (r.kind === 'task' && taskIds.has(r.id)),
        ),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
