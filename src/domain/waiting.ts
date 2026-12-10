import type { Project, Task } from './types';

type Kind = NonNullable<Task['waitingOn']>['kind'];
export interface WaitCandidate {
  kind: Kind;
  id: string;
  projectId: string;
  title: string;
  projectTitle: string;
  status: string;
  done: boolean;
}

export function waitCandidates(tasks: Task[], projects: Project[], currentProjectId: string | null, query: string): WaitCandidate[] {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.done || !task.projectId) continue;
    const group = groups.get(task.projectId);
    if (group) group.push(task);
    else groups.set(task.projectId, [task]);
  }
  return projects.filter(p => p.status !== 'done')
    .sort((a, b) => Number(b.id === currentProjectId) - Number(a.id === currentProjectId) || b.updatedAt - a.updatedAt)
    .flatMap(p => {
      const common = { projectId: p.id, projectTitle: p.title, done: false };
      return [
        ...(groups.get(p.id) ?? []).map(t => ({ ...common, kind: 'task' as const, id: t.id, title: t.title, status: t.boardStatus })),
        ...p.deliverables.filter(d => d.status !== 'delivered').map(d => ({ ...common, kind: 'deliverable' as const, id: d.id, title: d.title, status: d.status })),
      ];
    }).filter(row => row.title.toLowerCase().includes(needle));
}

export function waitTarget(on: Task['waitingOn'], tasks: Task[], projects: Project[]) {
  if (!on) return null;
  const p = projects.find(p => p.id === on.projectId);
  if (!p) return null;
  const target = on.kind === 'task' ? tasks.find(t => t.id === on.id && t.projectId === p.id) : p.deliverables.find(d => d.id === on.id);
  if (!target) return null;
  return { title: target.title, projectTitle: p.title, projectId: p.id, done: 'done' in target ? target.done : target.status === 'delivered' };
}

export function waitersOf(kind: Kind, id: string, tasks: Task[], projectId?: string): Task[] {
  return tasks.filter(t => !t.done && t.waitingOn?.kind === kind && t.waitingOn.id === id && (!projectId || t.waitingOn.projectId === projectId));
}

export function releaseWaiters(kind: Kind, id: string, tasks: Task[], projectId?: string): Task[] {
  return waitersOf(kind, id, tasks, projectId).map(t => ({ ...t, waitingOn: null, waitingFor: null, followUpDate: null }));
}

export function orphanWaiters(kind: Kind, id: string, tasks: Task[], projectId?: string) {
  return waitersOf(kind, id, tasks, projectId).map(t => ({ id: t.id, waitingFor: t.waitingFor ?? '', waitingOn: null }));
}

export function patchWaiters(tasks: Task[], patches: Array<Partial<Task> & { id: string }>, now = Date.now()): Task[] {
  if (!patches.length) return tasks;
  const byId = new Map(patches.map(p => [p.id, p]));
  return tasks.map(t => byId.has(t.id) ? { ...t, ...byId.get(t.id), updatedAt: now } : t);
}

export function releasedMessage(title: string, event: string, released: Task[]) {
  if (!released.length) return null;
  return `「${title}」${event}，${released.length === 1 ? released[0].title + ' 可以开始了' : released.length + ' 项不用再等了'}`;
}
