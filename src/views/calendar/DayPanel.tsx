import { useMemo } from 'react';
import { ArrowRight, Check, CircleAlert, Flag, ListTodo, Plus, X } from 'lucide-react';
import { calendarDate, deadlineMarks, scheduledAfterDue, taskSlot } from '../../domain/calendar';
import { liveTasks } from '../../domain/projectStatus';
import { EmptyState } from '../../components/EmptyState';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatFriendlyDate, todayIso } from '../../utils/date';
import { hhmm } from './useScheduleDrag';

/** 日历右侧：那天排了什么、完成了什么；底部跳到那天的复盘。这里不显示评级和心情 */
export function DayPanel({ date, onClose }: { date: string; onClose: () => void }) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const setReviewTab = useSandglassStore((s) => s.setReviewTab);
  const openReview = useSandglassStore((s) => s.openReview);
  const jumpTo = useSandglassStore((s) => s.jumpTo);

  const today = todayIso();
  const colorOf = useMemo(() => new Map(projects.map((p) => [p.id, p.color])), [projects]);
  const list = useMemo(
    () => liveTasks(tasks, projects)
      .filter((t) => calendarDate(t) === date)
      .map((t) => ({ task: t, slot: taskSlot(t) }))
      .sort((a, b) => (a.slot?.start ?? Infinity) - (b.slot?.start ?? Infinity)),
    [date, projects, tasks],
  );
  const marks = useMemo(() => deadlineMarks(projects, today).get(date) ?? [], [date, projects, today]);
  const done = list.filter((x) => x.task.done).length;

  return (
    <aside
      aria-label={`${formatFriendlyDate(date)}的安排`}
      className="sticky top-1 flex max-h-[calc(100vh-7.5rem)] w-[280px] shrink-0 flex-col overflow-hidden rounded-[var(--radius-lg)]"
      style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)', boxShadow: 'var(--shadow-card)' }}
    >
      <div className="flex items-start gap-2 px-4 pb-2.5 pt-3.5" style={{ borderBottom: '1px solid var(--hairline)' }}>
        <div className="min-w-0 flex-1">
          <div className="sg-display text-[15px] font-semibold">{formatFriendlyDate(date)}</div>
          <div className="mt-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
            {date === today ? '今天 · ' : ''}排了 {list.length} 项 · 完成 {done}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭这天的安排"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-1.5">
        {marks.map((m) => (
          <div key={m.key} className="flex items-center gap-1.5 py-1.5 text-xs" style={{ color: m.overdue ? 'var(--danger)' : 'var(--ink-secondary)' }}>
            <Flag size={11} className="shrink-0" />
            <span className="truncate">{m.label}</span>
          </div>
        ))}
        {list.length === 0 && <EmptyState icon={ListTodo} className="py-3">这天没有排任务</EmptyState>}
        {list.map(({ task: t, slot }) => (
          <div key={t.id} className="flex items-center gap-2 py-1.5 text-xs" style={{ borderTop: '1px solid var(--hairline)' }}>
            <button
              type="button"
              onClick={() => void toggleTaskDone(t.id)}
              aria-label={t.done ? `取消完成：${t.title}` : `完成：${t.title}`}
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border"
              style={{
                borderColor: t.done ? 'var(--success)' : 'var(--hairline-strong)',
                background: t.done ? 'var(--success)' : 'transparent',
                color: 'var(--on-accent)',
              }}
            >
              {t.done && <Check size={9} strokeWidth={3} />}
            </button>
            <span className="font-mono-num w-9 shrink-0 text-[10.5px]" style={{ color: 'var(--ink-muted)' }}>
              {slot ? hhmm(slot.start) : '未定时'}
            </span>
            <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: colorOf.get(t.projectId ?? '') ?? 'var(--accent)' }} />
            <button
              type="button"
              onClick={() => openTaskDialog({ taskId: t.id })}
              className={`min-w-0 flex-1 truncate text-left hover:text-[var(--accent-ink)] ${t.done ? 'line-through' : 'font-medium'}`}
              style={{ color: t.done ? 'var(--ink-muted)' : undefined }}
              title={t.title}
            >
              {t.title}
            </button>
            {scheduledAfterDue(t, date) && <CircleAlert size={11} className="shrink-0" style={{ color: 'var(--danger)' }} aria-label={`晚于截止 ${t.dueDate?.slice(5)}`} />}
          </div>
        ))}
        <button
          type="button"
          onClick={() => openTaskDialog({ defaultScheduledDate: date })}
          className="mt-1 flex items-center gap-1 self-start rounded-[var(--radius-sm)] px-1 py-1 text-xs hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <Plus size={12} />
          在这天新建任务
        </button>
      </div>

      <button
        type="button"
        onClick={() => {
          setReviewTab('day');
          openReview('day', date);
          jumpTo('telemetry');
        }}
        className="flex items-center gap-1 px-4 py-2.5 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
        style={{ borderTop: '1px solid var(--hairline)', color: 'var(--accent-ink)' }}
      >
        看这天的复盘
        <ArrowRight size={12} />
      </button>
    </aside>
  );
}
