import { needsFollowUp } from '../domain/projectStatus';
import { Layers, SquareCheck } from 'lucide-react';
import type { Project, Task } from '../domain/types';

export function WaitingChip({ task, today, projects, currentProjectId }: { task: Task; today: string; projects?: Project[]; currentProjectId?: string | null }) {
  if (!task.waitingFor || task.done) return null;
  const on = task.waitingOn;
  const Icon = on?.kind === 'task' ? SquareCheck : Layers;
  const project = on && currentProjectId !== undefined && on.projectId !== currentProjectId && projects?.find(p => p.id === on.projectId);
  const due = needsFollowUp(task.followUpDate, today);
  return <span className="sg-chip max-w-full" title={task.waitingFor} style={{
    color: due ? 'var(--warning)' : 'var(--ink-muted)', background: due ? 'var(--warning-soft)' : 'var(--badge-bg)',
  }}>{on && <Icon size={11} className="shrink-0" />}<span className="min-w-0 truncate">等 · {task.waitingFor}{project && ' · ' + project.title}</span>
    {task.followUpDate && <span className="shrink-0">{due ? '待跟进' : `${task.followUpDate.slice(5)} 再问`}</span>}
  </span>;
}
