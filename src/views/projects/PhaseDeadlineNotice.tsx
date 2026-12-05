import { TriangleAlert } from 'lucide-react';
import { daysFromToday } from '../../utils/date';

export function PhaseDeadlineNotice({ end, deadline }: { end?: string; deadline: string | null }) {
  if (!end || !deadline || end <= deadline) return null;
  return (
    <p role="status" className="flex items-start gap-2 rounded-[var(--radius-sm)] bg-[var(--warning-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-primary)]">
      <TriangleAlert size={14} className="mt-0.5 shrink-0 text-[var(--warning)]" />
      阶段结束日晚于项目截止日 {deadline}，相差 {daysFromToday(end, deadline)} 天。可以按此日期保存阶段。
    </p>
  );
}
