import { Flag, Folder, Package } from 'lucide-react';
import type { CalendarMark } from '../../domain/calendar';
import { phaseName } from '../../domain/phase';
import type { Project } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';

export function CalendarMarkLink({ mark, project, onPhase }: {
  mark: CalendarMark;
  project: Project;
  onPhase?: (projectId: string, id: string) => void;
}) {
  const { kind, id } = mark;
  const Icon = kind === 'phase' ? Flag : kind === 'deliverable' ? Package : Folder;
  const phase = kind === 'deliverable' && project.milestones.find((m) => m.id === mark.phaseId);
  const label = [project.title, phase && phaseName(phase.title), mark.label].filter(Boolean).join(' › ');
  return (
    <button type="button" title={label} aria-label={label}
      className="flex w-full min-w-0 items-center gap-1 rounded-[var(--radius-sm)] px-1 py-0.5 text-left text-[11px] hover:bg-[var(--bg-hover)]"
      style={{ color: mark.overdue ? 'var(--danger)' : 'var(--ink-secondary)', background: kind === 'deliverable' ? 'var(--badge-bg)' : undefined }}
      onClick={() => {
        const { openProject, openDeliverable } = useSandglassStore.getState();
        if (kind === 'phase') onPhase?.(project.id, id);
        else if (kind === 'deliverable') openDeliverable(project.id, id);
        else openProject(project.id);
      }}>
      <i aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: kind === 'phase' ? 'transparent' : project.color, border: `1px solid ${project.color}` }} />
      <Icon size={12} className="shrink-0" style={{ color: kind === 'deliverable' ? undefined : project.color }} />
      <span className="truncate">{mark.label}</span>
    </button>
  );
}
