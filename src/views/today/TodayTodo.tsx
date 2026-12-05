import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { EndDayDialog } from '../../components/EndDayDialog';
import { motion } from 'framer-motion';
import { Plus, CalendarCheck, Star } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { WaitingChip } from '../../components/WaitingChip';
import { useToday } from '../../hooks/useToday';
import { daysFromToday } from '../../utils/date';
import { archivedProjectIds, inArchivedProject, needsFollowUp, isTodayTodo, personalTodos } from '../../domain/projectStatus';
import { AssignToProject } from '../../components/AssignToProject';
import { EmptyState } from '../../components/EmptyState';
import type { HomeModel } from './useHomeModel';

/* ---------------- 今天要做：今日主推 + 逾期 + 今天截止 + 排在今天的任务（「每日待办」就是这张表，不是另一种东西） ---------------- */
export function TodayTodo({ m }: { m: HomeModel }) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const applyPersonalTodoAction = useSandglassStore((s) => s.applyPersonalTodoAction);
  const tm = m.motion;
  const today = useToday();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const list = useMemo(() => {
    const archived = archivedProjectIds(projects);
    const rows = tasks
      .filter((t) => isTodayTodo(t, today) && !inArchivedProject(t, archived))
      .map((t) => {
        const overdue = !!t.dueDate && t.dueDate < today;
        // 主推成组排在最上面，其次逾期、排在今天、今天截止
        const rank = t.isFocus ? 0 : overdue ? 1 : t.scheduledDate === today ? 2 : 3;
        return { t, overdue, rank, personal: false };
      });
    // 临时待办排在项目任务之后：先推进项目，再顺手清掉零碎
    const personal = personalTodos(tasks, today).pending.map((t) => ({ t, overdue: false, rank: 4, personal: true }));
    rows.sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.t.scheduledStart ?? '99:99').localeCompare(b.t.scheduledStart ?? '99:99') ||
        (a.t.dueDate ?? '').localeCompare(b.t.dueDate ?? ''),
    );
    return [...rows, ...personal];
  }, [projects, tasks, today]);
  const [expanded, setExpanded] = useState(false);
  const [capture, setCapture] = useState('');
  const [closingDay, setClosingDay] = useState(false);
  const waiting = list.filter(({ t }) => t.waitingFor && !t.personalTodoLane);
  const regular = list.filter(({ t, personal }) => !t.waitingFor || personal);
  const dueToFollow = waiting.filter(({ t }) => needsFollowUp(t.followUpDate, today)).length;
  const shown = expanded ? regular : regular.slice(0, 5);
  const overdueCount = regular.filter((r) => r.overdue).length;
  const setTriageOpen = useSandglassStore((s) => s.setTriageOpen);

  const renderRow = ({ t, overdue, personal }: (typeof list)[number]) => {
    const proj = t.projectId ? projectById.get(t.projectId) : undefined;
    const meta = t.waitingFor ? (t.dueDate ? `截止 ${t.dueDate.slice(5)}` : null) : personal
      ? null
      : overdue
        ? `逾期 ${-daysFromToday(t.dueDate!, today)} 天`
        : t.scheduledDate === today && t.scheduledStart
          ? `${t.scheduledStart}${t.scheduledEnd ? `–${t.scheduledEnd}` : ''}`
          : t.dueDate === today
            ? '今天截止'
            : t.scheduledDate === today
              ? '今天'
              : null;
    return (
      <div key={t.id} className="sg-row group flex items-center gap-2.5 py-2">
        <button
          type="button"
          onClick={() => void toggleTaskDone(t.id)}
          aria-label={`完成任务：${t.title}`}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px] transition-colors hover:bg-[var(--accent-soft)]"
          style={{
            borderColor: overdue && !t.waitingFor ? 'var(--danger)' : 'var(--hairline-strong)',
            borderStyle: personal ? 'dashed' : undefined,
          }}
        />
        {personal ? (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px]" title={t.title}>{t.title}</span>
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>临时待办 · 还没归入项目</span>
          </span>
        ) : (
          <button type="button" onClick={() => openTaskDialog({ taskId: t.id })} className="min-w-0 flex-1 text-left">
            <span className="flex min-w-0 items-center gap-1 text-[12.5px] hover:text-[var(--accent-ink)]">
              {t.isFocus && <Star size={11} fill="currentColor" className="shrink-0 text-[var(--accent)]" role="img" aria-label="今日主推" />}
              <span className="truncate">{t.title}</span>
            </span>
            <WaitingChip task={t} today={today} />
            {proj && (
              <span className="flex min-w-0 items-center gap-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: proj.color }} />
                <span className="truncate">{proj.title}</span>
              </span>
            )}
          </button>
        )}
        {personal ? (
          <AssignToProject taskId={t.id} title={t.title} />
        ) : (
          <span
            className="font-mono-num shrink-0 text-[11px]"
            style={{ color: overdue && !t.waitingFor ? 'var(--danger)' : 'var(--ink-muted)' }}
          >
            {meta}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="mb-6">
      <div className="mb-1 flex items-baseline justify-between">
        <motion.h2 variants={tm.item} className="sg-section-title flex items-baseline gap-1.5">
          今天要做
          <span className="font-mono-num text-[14px]" style={{ color: 'var(--ink-muted)' }}>
            {list.length}
          </span>
        </motion.h2>
        {overdueCount > 0 ? (
          <motion.button
            variants={tm.item}
            type="button"
            onClick={() => setTriageOpen(true)}
            className="rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold hover:bg-[var(--danger-soft)]"
            style={{ color: 'var(--danger)' }}
            title="一次把逾期的任务改到今天、明天或某天，或去掉截止日"
          >
            整理逾期 {overdueCount} →
          </motion.button>
        ) : (
          <motion.span variants={tm.item} className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            主推 · 逾期 · 今天截止 · 排在今天 · 临时待办
          </motion.span>
        )}
      </div>
      <motion.div variants={tm.item}>
        {list.length === 0 ? (
          <EmptyState icon={CalendarCheck}>
            今天没有主推、到期或排期的任务。把任务标为今日主推，或给它设「截止」「排期」日期，它就会出现在这里；零碎的事在下面记一句就行。
          </EmptyState>
        ) : (
          shown.map(renderRow)
        )}
        {regular.length > 5 && (
          <button type="button" onClick={() => setExpanded((v) => !v)} className="sg-link mt-1.5">
            {expanded ? '收起' : `还有 ${regular.length - 5} 项 →`}
          </button>
        )}
        {waiting.length > 0 && (
          <details className="mt-2 border-t border-[var(--hairline)] pt-2">
            <summary className="cursor-pointer text-xs text-[var(--ink-secondary)]">
              <span>在等 {waiting.length}</span>{dueToFollow > 0 && <span className="ml-2 text-[var(--warning)]">待跟进 {dueToFollow}</span>}
            </summary>
            {waiting.map(renderRow)}
          </details>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const title = capture.trim();
            if (!title) return;
            void applyPersonalTodoAction({ kind: 'add', title });
            setCapture('');
          }}
          className="mt-2 flex items-center gap-2 rounded-[var(--radius-sm)] px-0.5 py-1"
        >
          <Plus size={13} style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          <input
            value={capture}
            onChange={(e) => setCapture(e.target.value)}
            aria-label="记一条临时待办"
            placeholder="记一条临时待办，回车保存；之后可以归入项目"
            className="flex-1 bg-transparent text-xs outline-none"
            style={{ color: 'var(--ink-primary)' }}
          />
        </form>
        <div className="mt-2 flex justify-end"><button type="button" className="sg-link" onClick={() => setClosingDay(true)}>收工</button></div>
        {closingDay && createPortal(<EndDayDialog onClose={() => setClosingDay(false)} />, document.body)}
      </motion.div>
    </div>
  );
}
