import {
  DELIVERABLE_STATUS_LABEL,
  type DailyReview,
  type Deliverable,
  type FocusSession,
  type NoteItem,
  type Project,
  type Task,
} from '../domain/types';
import { phaseCode, phaseName } from '../domain/phase';
import { archivedProjectIds, inArchivedProject, isOverdue } from '../domain/projectStatus';
import { isManualSession, phaseTaskCounts } from '../domain/telemetry';
import { formatHoursShort, getWeekDates, isoDateOfTs, isoWeekNumber, parseIsoDate, shiftIso, todayIso } from './date';

/** 周报按自然周（周一到周日）统计 */
export interface WeeklyReportInput {
  projects: Project[];
  tasks: Task[];
  focusSessions: FocusSession[];
  notes: NoteItem[];
  dailyReviews: DailyReview[];
}

export interface WeeklyProjectSection {
  project: Project;
  minutes: number;
  completed: Task[];
  /** 本周有交集的阶段：编号、名称、完成情况与任务进度 */
  phases: Array<{ label: string; done: boolean | null; doneTasks: number; totalTasks: number }>;
  /** 本周有更新或状态变动，或目标日落在本周 / 下周的交付物 */
  deliverables: Array<Omit<Deliverable, 'status'> & { status: Deliverable['status'] | null }>;
  notes: NoteItem[];
  /** 阻塞原因：只在包含「今天」的这一周给出（状态是当前状态，不回写到过去的周） */
  blockedReason: string | null;
}

export interface WeeklyReport {
  weekStart: string;
  weekEnd: string;
  weekNumber: number;
  focusMinutes: number;
  /** focusMinutes 里补记的部分（R4） */
  manualMinutes: number;
  prevFocusMinutes: number;
  completedCount: number;
  /** 有截止日的已完成任务里按时完成的比例；没有可比的任务时为 null */
  onTimeRate: number | null;
  activeDays: number;
  reviewDays: number;
  projects: WeeklyProjectSection[];
  /** 不属于任何项目的已完成事项（含计划外产出） */
  otherCompleted: Task[];
  upcomingDeliverables: Array<{ project: Project; deliverable: Deliverable }>;
  overdueTasks: Task[];
  reviews: DailyReview[];
  /** 生成时的「今天」 */
  today: string;
  /** 截止日早于此日期即为逾期 */
  asOf: string;
}

const inWeek = (day: string, start: string, end: string) => day >= start && day <= end;
const reviewHasText = (r: DailyReview) => [r.winNote, r.blockerNote, r.nextStepNote].some((s) => s.trim());

/** 给定日期所在周的周一 */
export const weekStartOf = (iso: string) => getWeekDates(iso)[0];

export function computeWeeklyReport(input: WeeklyReportInput, weekStart: string, today = todayIso()): WeeklyReport {
  const { projects, tasks, focusSessions, notes, dailyReviews } = input;
  const weekEnd = shiftIso(weekStart, 6);
  const prevStart = shiftIso(weekStart, -7);
  const prevEnd = shiftIso(weekStart, -1);
  const nextEnd = shiftIso(weekEnd, 7);

  const weekSessions = focusSessions.filter((s) => inWeek(isoDateOfTs(s.endedAt), weekStart, weekEnd));
  const prevFocusMinutes = focusSessions
    .filter((s) => inWeek(isoDateOfTs(s.endedAt), prevStart, prevEnd))
    .reduce((acc, s) => acc + s.durationMinutes, 0);
  const completed = tasks
    .filter((t) => !t.personalTodoLane && t.done && t.completedAt !== null && inWeek(isoDateOfTs(t.completedAt), weekStart, weekEnd))
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0));

  const withDue = completed.filter((t) => t.dueDate);
  const onTimeRate =
    withDue.length === 0
      ? null
      : Math.round((withDue.filter((t) => isoDateOfTs(t.completedAt!) <= t.dueDate!).length / withDue.length) * 100);

  const activeDates = new Set<string>([
    ...weekSessions.filter((s) => s.durationMinutes > 0).map((s) => isoDateOfTs(s.endedAt)),
    ...completed.map((t) => isoDateOfTs(t.completedAt!)),
  ]);
  const reviews = dailyReviews
    .filter((r) => inWeek(r.date, weekStart, weekEnd) && reviewHasText(r))
    .sort((a, b) => a.date.localeCompare(b.date));

  const weekStartTs = parseIsoDate(weekStart).getTime();
  const nextWeekStart = shiftIso(weekEnd, 1);
  const weekEndTs = parseIsoDate(nextWeekStart).getTime();
  const touchedThisWeek = (ts: number) => ts >= weekStartTs && ts < weekEndTs;
  const ended = weekEnd < today;
  const asOf = ended ? nextWeekStart : today;
  const reportTasks = ended
    ? tasks.filter((t) => t.createdAt < weekEndTs).map((t) => {
        const done = t.completedAt !== null && t.completedAt < weekEndTs;
        return { ...t, done, completedAt: done ? t.completedAt : null };
      })
    : tasks;
  const archived = archivedProjectIds(
    ended ? projects.filter((p) => p.completedAt !== null && p.completedAt < weekEndTs) : projects,
  );
  const deliveryActivity = (d: Pick<Deliverable, 'updatedAt' | 'statusHistory' | 'reportHistory'>) => touchedThisWeek(d.updatedAt)
    || d.statusHistory.some(change => inWeek(change.date, weekStart, weekEnd))
    || d.reportHistory?.some(change => inWeek(change.date, weekStart, weekEnd));
  const atWeekEnd = (d: Deliverable) => {
    if (!ended || (d.updatedAt > 0 && d.updatedAt < weekEndTs)) return d;
    const fields = d.reportHistory?.slice().reverse().find(entry => entry.date <= weekEnd);
    let status = fields?.status ?? null;
    // 同一天可多次改状态，按记录顺序取最后一次。旧卡没有历史时保留未知。
    for (let i = d.statusHistory.length - 1; i >= 0; i--) {
      const change = d.statusHistory[i];
      if (change.date <= weekEnd) {
        if (!fields || change.date > fields.date) status = change.status;
        break;
      }
    }
    return { ...d, title: fields?.title ?? '名称未记录', status, targetDate: fields?.targetDate ?? null, outcomeNote: fields?.outcomeNote ?? '' };
  };

  const sections: WeeklyProjectSection[] = [];
  const upcomingDeliverables: WeeklyReport['upcomingDeliverables'] = [];
  for (const project of projects) {
    const minutes = weekSessions.filter((s) => s.projectId === project.id).reduce((acc, s) => acc + s.durationMinutes, 0);
    const projCompleted = completed.filter((t) => t.projectId === project.id);
    const projTasks = reportTasks.filter((t) => t.projectId === project.id);
    const phases = project.milestones
      .map((m, idx) => ({ m, idx }))
      .filter(({ m }) => m.startDate <= weekEnd && m.date >= weekStart)
      .map(({ m, idx }) => {
        const counts = phaseTaskCounts(projTasks, m.id);
        return {
          label: `${phaseCode(idx)} · ${phaseName(m.title)}`,
          done: ended && m.done ? null : m.done,
          doneTasks: counts.done,
          totalTasks: counts.total,
        };
      });
    const weekEndCards = project.deliverables.map(atWeekEnd);
    const deliverables = weekEndCards.filter(d => deliveryActivity(d) || (d.targetDate && inWeek(d.targetDate, weekStart, nextEnd)));
    if (!archived.has(project.id)) {
      for (const d of weekEndCards) {
        if (d.status && d.status !== 'delivered' && d.targetDate && d.targetDate <= nextEnd) {
          upcomingDeliverables.push({ project, deliverable: { ...d, status: d.status } });
        }
      }
    }
    const projNotes = notes
      .filter((n) => n.projectId === project.id && touchedThisWeek(n.updatedAt))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    // 本周没有任何动静的项目不写进周报；阻塞中的项目和本周完成的项目例外
    const blocked =
      project.status === 'blocked' && inWeek(today, weekStart, weekEnd) && project.createdAt < weekEndTs;
    const finishedThisWeek = project.status === 'done' && !!project.completedAt && touchedThisWeek(project.completedAt);
    if (!blocked && !finishedThisWeek && minutes === 0 && projCompleted.length === 0 && projNotes.length === 0 && !project.deliverables.some(deliveryActivity)) {
      continue;
    }
    sections.push({
      project,
      minutes,
      completed: projCompleted,
      phases,
      deliverables,
      notes: projNotes,
      blockedReason: blocked ? project.blockedReason || '未写原因' : null,
    });
  }
  sections.sort((a, b) => b.minutes - a.minutes || b.completed.length - a.completed.length);

  upcomingDeliverables.sort((a, b) => a.deliverable.targetDate!.localeCompare(b.deliverable.targetDate!));

  return {
    weekStart,
    weekEnd,
    weekNumber: isoWeekNumber(parseIsoDate(weekStart)),
    focusMinutes: weekSessions.reduce((acc, s) => acc + s.durationMinutes, 0),
    manualMinutes: weekSessions.reduce((acc, s) => acc + (isManualSession(s) ? s.durationMinutes : 0), 0),
    prevFocusMinutes,
    completedCount: completed.length,
    onTimeRate,
    activeDays: activeDates.size,
    reviewDays: reviews.length,
    projects: sections,
    otherCompleted: completed.filter((t) => !t.projectId || !projects.some((p) => p.id === t.projectId)),
    upcomingDeliverables,
    // 截止日没有修改历史，后来改期的任务只能按当前截止日判断。
    overdueTasks: reportTasks
      .filter((t) => !t.personalTodoLane && !inArchivedProject(t, archived) && isOverdue(t, asOf))
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)),
    reviews,
    today,
    asOf,
  };
}

const md = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 拼接成一句时去掉每段末尾的句号，避免「。；」 */
const clause = (s: string) => md(s).replace(/[。．.；;，,]+$/, '');
const mmdd = (iso: string) => iso.slice(5);

export function weeklyReportMarkdown(r: WeeklyReport): string {
  const delta = r.focusMinutes - r.prevFocusMinutes;
  const deltaText =
    r.prevFocusMinutes === 0 ? '' : `（上周 ${formatHoursShort(r.prevFocusMinutes)}，${delta >= 0 ? '+' : '−'}${formatHoursShort(Math.abs(delta))}）`;
  const lines: string[] = [
    `# 周报 · 第 ${r.weekNumber} 周（${r.weekStart} ~ ${r.weekEnd}）`,
    '',
    `- **专注投入**：${formatHoursShort(r.focusMinutes)}${r.manualMinutes > 0 ? `（含补记 ${formatHoursShort(r.manualMinutes)}）` : ''}${deltaText}`,
    `- **完成任务**：${r.completedCount} 项${r.onTimeRate === null ? '' : `，按时 ${r.onTimeRate}%`}`,
    `- **活跃天数**：${r.activeDays} / 7 天 · 写复盘 ${r.reviewDays} 天`,
  ];

  if (r.projects.length > 0) {
    lines.push('', '## 各项目进展');
    for (const s of r.projects) {
      lines.push('', `### ${s.project.title} · ${formatHoursShort(s.minutes)}`);
      if (s.blockedReason) lines.push(`- **阻塞**：${md(s.blockedReason)}`);
      // 回看已结束的周时，周末之后才归档的项目不写「已完成」
      if (s.project.status === 'done' && s.project.completedAt && s.project.completedAt < parseIsoDate(shiftIso(r.weekEnd, 1)).getTime()) lines.push(`- **项目已完成**（${mmdd(isoDateOfTs(s.project.completedAt))}）`);
      for (const ph of s.phases) {
        const details = [];
        if (ph.done !== null) details.push(ph.done ? '已完成' : '推进中');
        if (ph.totalTasks > 0 || ph.done === null) details.push(`任务 ${ph.doneTasks}/${ph.totalTasks}`);
        lines.push(`- **${ph.label}**（${details.join('，')}）`);
      }
      if (s.completed.length > 0) {
        lines.push('- 本周完成：');
        for (const t of s.completed) lines.push(`  - ${md(t.title)}`);
      }
      for (const d of s.deliverables) {
        const status = d.status === null ? '' : `— ${DELIVERABLE_STATUS_LABEL[d.status]}`;
        const due = d.targetDate ? ` · 目标 ${mmdd(d.targetDate)}` : '';
        const note = d.outcomeNote.trim() ? `：${md(d.outcomeNote)}` : '';
        lines.push(`- 交付物「${md(d.title)}」${status}${due}${note}`);
      }
      if (s.notes.length > 0) {
        lines.push(`- 笔记：${s.notes.map((n) => `${md(n.title || '未命名笔记')}（${mmdd(isoDateOfTs(n.updatedAt))}）`).join('；')}`);
      }
    }
  }

  if (r.otherCompleted.length > 0) {
    lines.push('', '## 其他完成 / 计划外产出');
    for (const t of r.otherCompleted) lines.push(`- ${md(t.title)}${t.isQuickWin ? '（计划外）' : ''}`);
  }

  if (r.upcomingDeliverables.length > 0 || r.overdueTasks.length > 0) {
    lines.push('', '## 下周关注');
    for (const { project, deliverable: d } of r.upcomingDeliverables) {
      const overdue = d.targetDate! < r.asOf ? '（已逾期）' : '';
      lines.push(`- ${mmdd(d.targetDate!)} 交付「${md(d.title)}」${overdue} — ${project.title} · ${DELIVERABLE_STATUS_LABEL[d.status]}`);
    }
    if (r.overdueTasks.length > 0) {
      const names = r.overdueTasks.slice(0, 5).map((t) => md(t.title)).join('、');
      lines.push(`- 已逾期未完成的任务 ${r.overdueTasks.length} 项：${names}${r.overdueTasks.length > 5 ? ' 等' : ''}`);
    }
  }

  if (r.reviews.length > 0) {
    lines.push('', '## 每日复盘摘录');
    for (const rv of r.reviews) {
      const parts = [
        rv.winNote.trim() && `进展：${clause(rv.winNote)}`,
        rv.blockerNote.trim() && `卡点：${clause(rv.blockerNote)}`,
        rv.nextStepNote.trim() && `下一步：${clause(rv.nextStepNote)}`,
      ].filter(Boolean);
      lines.push(`- **${mmdd(rv.date)}** ${parts.join('；')}`);
    }
  }

  return lines.join('\n');
}
