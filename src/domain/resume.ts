import type { FocusSession, NoteItem, Project, SandglassSnapshot, Task } from './types';

/** 每份交接以新建时为准，用户编辑旧稿不会改变交接顺序或来源。 */
export function latestHandoff(data: Pick<SandglassSnapshot, 'notes' | 'activity'>, projectId: string) {
  let note: NoteItem | undefined;
  for (const n of data.notes) {
    if (n.projectId === projectId && n.purpose === 'handoff' && (!note || n.createdAt > note.createdAt)) note = n;
  }
  if (!note) return null;
  const { id, title, updatedAt, refs } = note;
  const source = data.activity?.find(e => e.object === 'note' && e.objectId === id && e.projectId === projectId && e.action === 'create');
  return { id, title, updatedAt, refs, agent: source?.agent ?? null, at: source?.at ?? note.createdAt };
}

export function pickResumeTaskId(
  projectId: string, tasks: Task[], focusSessions: FocusSession[], runningTaskId: string | null,
): string | null {
  const available = new Set(tasks.filter((t) => t.projectId === projectId && !t.done).map((t) => t.id));
  if (runningTaskId !== null && available.has(runningTaskId)) return runningTaskId;

  let latest: FocusSession | null = null;
  for (const session of focusSessions) {
    if (session.source || session.projectId !== projectId || session.taskId === null || !available.has(session.taskId)) continue;
    if (!latest || session.endedAt > latest.endedAt) latest = session;
  }
  return latest?.taskId ?? null;
}

export function resumeTaskOf(project: Project, tasks: Task[], includeCompleted = false): Task | null {
  return tasks.find((t) => t.id === project.resumeTaskId && t.projectId === project.id && (includeCompleted || !t.done)) ?? null;
}

export type ResumeLinks = Pick<Project, 'resumeTaskId' | 'resumeNoteId' | 'resumeDeliverableId'>;
export type ResumeFocus = Pick<FocusSession, 'taskId' | 'projectId'>;

export const EMPTY_RESUME_LINKS: ResumeLinks = {
  resumeTaskId: null, resumeNoteId: null, resumeDeliverableId: null,
};

/** 在离开时固定对象，回来查看时按 ID 读取最新标题。 */
export function captureResumeLinks(
  project: Project, data: Pick<SandglassSnapshot, 'tasks' | 'notes' | 'focusSessions'>, focus: ResumeFocus | null,
): ResumeLinks {
  const current = focus?.projectId === project.id
    ? data.tasks.find(t => t.id === focus.taskId && t.projectId === project.id) : undefined;
  const taskId = current?.id ?? pickResumeTaskId(project.id, data.tasks, data.focusSessions, null);
  const task = current ?? data.tasks.find(t => t.id === taskId);
  let note: NoteItem | null = null;
  for (const item of data.notes) {
    if (item.purpose !== 'handoff' && item.projectId === project.id && (!note || item.updatedAt > note.updatedAt)) note = item;
  }
  const delivery = project.deliverables.find(d => d.id === task?.deliverableId)
    ?? note?.refs.find(ref => ref.kind === 'deliverable' && project.deliverables.some(d => d.id === ref.id));
  return { resumeTaskId: taskId, resumeNoteId: note?.id ?? null, resumeDeliverableId: delivery?.id ?? null };
}
