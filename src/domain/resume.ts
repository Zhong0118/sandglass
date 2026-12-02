import type { FocusSession, Project, Task } from './types';

export function pickResumeTaskId(
  projectId: string, tasks: Task[], focusSessions: FocusSession[], runningTaskId: string | null,
): string | null {
  const available = new Set(tasks.filter((t) => t.projectId === projectId && !t.done).map((t) => t.id));
  if (runningTaskId !== null && available.has(runningTaskId)) return runningTaskId;

  let latest: FocusSession | null = null;
  for (const session of focusSessions) {
    if (session.projectId !== projectId || session.taskId === null || !available.has(session.taskId)) continue;
    if (!latest || session.endedAt > latest.endedAt) latest = session;
  }
  return latest?.taskId ?? null;
}

export function resumeTaskOf(project: Project, tasks: Task[]): Task | null {
  return tasks.find((t) => t.id === project.resumeTaskId && t.projectId === project.id && !t.done) ?? null;
}
