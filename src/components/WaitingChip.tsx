import { needsFollowUp } from '../domain/projectStatus';
import type { Task } from '../domain/types';

export function WaitingChip({ task, today }: { task: Task; today: string }) {
  if (!task.waitingFor || task.done) return null;
  const due = needsFollowUp(task.followUpDate, today);
  return <span className="sg-chip max-w-full" title={task.waitingFor} style={{
    color: due ? 'var(--warning)' : 'var(--ink-muted)', background: due ? 'var(--warning-soft)' : 'var(--badge-bg)',
  }}><span className="min-w-0 truncate">等 · {task.waitingFor}</span>
    {task.followUpDate && <span className="shrink-0">{due ? '待跟进' : `${task.followUpDate.slice(5)} 再问`}</span>}
  </span>;
}
