/**
 * 给本地 Agent（MCP）用的读接口：纯函数，输入一份快照，输出精简过的 JSON。
 * 应用内（运行时）和 MCP 桥（应用没开时读数据库）共用这一份代码。
 *
 * 能算好的结论（逾期天数、阶段超期、顺延次数、子步骤进度）都在这里算好再给，
 * 助手不用自己推算，也不容易算错。写操作的参数校验在 agentWrite.ts。
 */
import { PROJECT_STATUS_LABEL, type Deliverable, type NoteItem, type Project, type SandglassSnapshot, type Task, type TimerSnapshot } from './types';
import { phaseTaskCounts, runningFocusMinutes } from './telemetry';
import { focusFacts } from './focusFacts';
import { page, projectFacts, queryTasks, taskFactsFor, type PageOptions, type TaskFact } from './workFacts';
import { isTodayTodo, liveTasks, personalTodos } from './projectStatus';
import { phaseCode, phaseName, phaseOverdueDays } from './phase';
import { latestHandoff } from './resume';
import { matchNote, noteLinks } from './noteFacts';
import { deliverableMaterials, deliverableNotes, isNoteEvidence } from './deliverables';
import { currentDeliverables, deliveryConfirmations } from './delivery';
import { isoDateOfTs, shiftIso, todayIso } from '../utils/date';
import { computeWeeklyReport, weekStartOf, weeklyReportMarkdown } from '../utils/weeklyReport';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';

export class AgentInputError extends Error {}

/** 应用内读时可以多给的东西（应用没开时没有） */
export interface AgentReadExtras {
  timer?: TimerSnapshot;
}

/* ---------------- 共用的小工具 ---------------- */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function str(v: unknown, name: string, { required = false, max = 500, trim = true } = {}): string | undefined {
  if (v === undefined || v === null || v === '') {
    if (required) throw new AgentInputError(`缺少参数 ${name}`);
    return undefined;
  }
  if (typeof v !== 'string') throw new AgentInputError(`${name} 必须是字符串`);
  const t = trim ? v.trim() : v;
  if (required && !t.trim()) throw new AgentInputError(`缺少参数 ${name}`);
  if (t.length > max) throw new AgentInputError(`${name} 太长（最多 ${max} 字）`);
  return t;
}
export function bool(v: unknown, name: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new AgentInputError(`${name} 要是 true 或 false`);
  return v;
}
export function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[]): T | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (!allowed.includes(String(v) as T)) throw new AgentInputError(`${name} 只能是 ${allowed.join(' / ')}`);
  return String(v) as T;
}

export function date(v: unknown, name: string): string | undefined {
  const t = str(v, name, { max: 10 });
  if (t === undefined) return t;
  // 格式对、而且是真实存在的日期（拒绝 2026-02-30 这类会被 Date 顺延的值）
  const d = ISO.test(t) ? new Date(`${t}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t)
    throw new AgentInputError(`${name} 要用 YYYY-MM-DD 格式，并且是存在的日期`);
  return t;
}
/** 可选的整数参数：给了就必须是 min–max 之间的数 */
export function int(v: unknown, name: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) throw new AgentInputError(`${name} 要是 ${min}–${max} 之间的数`);
  return Math.round(n);
}
/** 按 id 或完整名称找项目；名称撞车时要求改用 id */
export function findProject(s: SandglassSnapshot, ref: string): Project {
  const byId = s.projects.find((x) => x.id === ref);
  if (byId) return byId;
  const byTitle = s.projects.filter((x) => x.title === ref);
  if (byTitle.length > 1)
    throw new AgentInputError(`有 ${byTitle.length} 个项目都叫「${ref}」，请改用 id：${byTitle.map((p) => p.id).join('、')}`);
  if (!byTitle[0]) throw new AgentInputError(`找不到项目：${ref}（先用 list_projects 查 id）`);
  return byTitle[0];
}
/** 在项目里按 id 或阶段名称找阶段 */
export function findPhase(p: Project, ref: string) {
  const byId = p.milestones.find((m) => m.id === ref);
  if (byId) return byId;
  const matches = p.milestones.filter((m) => phaseName(m.title) === ref || m.title === ref);
  if (matches.length > 1) throw new AgentInputError(`「${ref}」对应多个阶段，请用阶段 id：${matches.map((m) => m.id).join('、')}`);
  if (!matches[0]) throw new AgentInputError(`项目「${p.title}」里没有阶段：${ref}（用 get_project 查阶段 id）`);
  return matches[0];
}
export function findTask(s: SandglassSnapshot, id: string): Task {
  const t = s.tasks.find((x) => x.id === id);
  if (!t) throw new AgentInputError(`找不到任务：${id}（先用 get_today 或 get_project 查 id）`);
  return t;
}

const phaseLabel = (p: Project | undefined, milestoneId: string | null) => {
  if (!p || !milestoneId) return null;
  const idx = p.milestones.findIndex((m) => m.id === milestoneId);
  return idx < 0 ? null : `${phaseCode(idx)} ${phaseName(p.milestones[idx].title)}`;
};

/** 任务的摘要：列表里用 */
function taskBrief(t: Task, p: Project | undefined, fact: TaskFact) {
  return {
    id: t.id,
    title: t.title,
    project: fact.project,
    projectId: fact.projectId,
    projectStatus: fact.projectStatus,
    pinnedProject: p?.pinned || undefined,
    phase: phaseLabel(p, fact.phaseId),
    phaseId: fact.phaseId,
    deliverableId: t.deliverableId,
    board: fact.board,
    done: fact.done,
    priority: t.priority,
    dueDate: t.dueDate,
    overdueDays: fact.overdueDays,
    todayPick: t.isFocus || undefined,
    waiting_on: fact.waitingOn ? { kind: fact.waitingOn.kind, id: fact.waitingOn.id, project_id: fact.waitingOn.projectId } : null,
    waitingFor: fact.waitingFor,
    followUpDate: t.waitingFor ? t.followUpDate || undefined : undefined,
    scheduledDate: t.scheduledDate,
    ...(t.scheduledEndDate && { scheduledEndDate: t.scheduledEndDate }),
    scheduledTime: t.scheduledStart ? `${t.scheduledStart}${t.scheduledEnd ? `-${t.scheduledEnd}` : ''}` : null,
    estimatedMinutes: t.estimatedMinutes || undefined,
    deferCount: t.deferCount || undefined,
    subtasks: t.subtasks.length ? `${t.subtasks.filter((x) => x.done).length}/${t.subtasks.length}` : undefined,
    recurring: t.recurrence !== 'none' ? t.recurrence : undefined,
  };
}

const projectMap = (s: SandglassSnapshot) => new Map(s.projects.map((p) => [p.id, p]));

function pageOptions(args: Record<string, unknown>): PageOptions {
  return { limit: int(args.limit, 'limit', 1, 100), offset: int(args.offset, 'offset', 0, Number.MAX_SAFE_INTEGER) };
}

function phaseInfo(p: Project, tasks: Task[], today: string, phases: Project['milestones'], offset: number) {
  const current = p.milestones.find((m) => !m.done);
  return phases.map((m, i) => {
    const c = phaseTaskCounts(tasks, m.id);
    return {
      id: m.id,
      code: phaseCode(offset + i),
      title: phaseName(m.title),
      start: m.startDate,
      end: m.date,
      done: m.done,
      current: m === current || undefined,
      overdueDays: phaseOverdueDays(m, today) || undefined,
      tasks: `${c.done}/${c.total}`,
      goal: m.goal || undefined,
      summary: m.summary || undefined,
      scheduleLinks: m.scheduleLinks,
    };
  });
}

/* ---------------- 读 ---------------- */

export function listProjects(s: SandglassSnapshot, opts: { includeArchived?: boolean } = {}, now = new Date()) {
  const today = todayIso(now);
  return projectFacts(s, now, opts.includeArchived).map(h => projectSummary(s, h, today));
}

function projectSummary(s: SandglassSnapshot, h: ReturnType<typeof projectFacts>[number], today: string) {
  const { project: p, current, currentIndex: idx, overduePhases: late } = h;
  return {
    id: p.id,
    title: p.title,
    status: p.status,
    statusLabel: PROJECT_STATUS_LABEL[p.status],
    blockedReason: p.status === 'blocked' ? p.blockedReason : undefined,
    blockedFollowUpDate: p.status === 'blocked' ? p.blockedFollowUpDate || undefined : undefined,
    pinned: p.pinned || undefined,
    completedAt: p.completedAt ? isoDateOfTs(p.completedAt) : undefined,
    tag: p.tag || null,
    groupName: p.groupName,
    stakeholder: p.stakeholder || null,
    start: p.startDate,
    deadline: p.deadline,
    daysLeft: h.daysLeft,
    progress: `${h.progress.label} · ${h.progressPercent}%`,
    currentPhase: current
      ? { id: current.id, code: phaseCode(idx), title: phaseName(current.title), start: current.startDate, end: current.date, overdueDays: phaseOverdueDays(current, today) || undefined }
      : null,
    overduePhases: late.length ? late.map((m) => ({ id: m.id, title: phaseName(m.title), overdueDays: phaseOverdueDays(m, today) })) : undefined,
    openTasks: h.open.length,
    overdueTasks: h.overdueTasks || undefined,
    stagnantDays: h.stagnant ? h.daysSinceActivity : undefined,
    focusHours: Math.round((h.totalFocusMinutes / 60) * 10) / 10,
    resumeNote: p.resumeNote || null,
    resumeTaskId: p.resumeTaskId,
    resumeDeliverableId: p.resumeDeliverableId,
    resumeNoteId: s.notes.some(n => n.private && n.id === p.resumeNoteId) ? null : p.resumeNoteId,
    latestHandoff: latestHandoff(s, p.id),
  };
}

export function getProject(s: SandglassSnapshot, projectId: string, now = new Date(),
  options: PageOptions & { confirmedFrom?: string; confirmedTo?: string } = {}) {
  const today = todayIso(now);
  const p = findProject(s, projectId);
  const facts = projectFacts({ ...s, projects: [p] }, now, true)[0];
  const summary = projectSummary(s, facts, today);
  const describe = taskFactsFor(s, today);
  const tasks = facts.tasks;
  const since = now.getTime() - 7 * 86_400_000;
  const phases = page(p.milestones, options);
  const late = page(summary.overduePhases ?? [], options);
  const deliverables = page(p.deliverables, options);
  const confirmations = options.confirmedFrom || options.confirmedTo
    ? page(deliveryConfirmations(p, now, options), options) : undefined;
  const open = page(facts.open, options);
  const done = page(tasks.filter((t) => t.done && t.completedAt && t.completedAt >= since)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)), options);
  const notes = page(s.notes.filter((n) => !n.private && n.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt), options);
  const links = page(p.links, options);
  const localPaths = page(p.localPaths, options);
  return {
    ...summary,
    overduePhases: late.items.length ? late.items : undefined,
    description: p.description || null,
    scheduleLinks: p.scheduleLinks,
    phases: phaseInfo(p, tasks, today, phases.items, options.offset ?? 0),
    deliverables: deliverables.items.map((d) => ({
      ...deliverableResult(s, p, d),
      overdue: d.status !== 'delivered' && !!d.targetDate && d.targetDate < today ? true : undefined,
    })),
    ...(confirmations && {
      confirmations: confirmations.items.map(({ card, record, version, date, confirmedAt }) => ({
        projectId: p.id, deliverableId: card.id, title: card.title, phaseId: card.milestoneId,
        currentStatus: card.status, recordId: record.id, version, date, confirmedAt,
      })),
    }),
    openTasks: open.items.map(t => taskBrief(t, p, describe(t))),
    doneLast7Days: done.items.map((t) => ({ id: t.id, title: t.title, deliverableId: t.deliverableId, completedOn: isoDateOfTs(t.completedAt!) })),
    notes: notes.items.map((n) => ({ id: n.id, title: n.title || '无标题', purpose: n.purpose, updatedOn: isoDateOfTs(n.updatedAt) })),
    links: links.items.map((l) => ({ label: l.label, url: l.url })),
    localPaths: localPaths.items.map((l) => ({ label: l.label, path: l.path })),
    paging: {
      phases: phases.meta, overduePhases: late.meta, deliverables: deliverables.meta, openTasks: open.meta,
      ...(confirmations && { confirmations: confirmations.meta }),
      doneLast7Days: done.meta, notes: notes.meta, links: links.meta, localPaths: localPaths.meta,
    },
  };
}

function searchTasks(s: SandglassSnapshot, a: Record<string, unknown>, now: Date) {
  const ref = str(a.project_id, 'project_id', { max: 200 });
  const project = ref ? findProject(s, ref) : undefined;
  const phase = str(a.phase_id, 'phase_id', { max: 200 });
  const noPhase = bool(a.no_phase, 'no_phase');
  if (phase && noPhase !== undefined) throw new AgentInputError('phase_id 与 no_phase 不能同时指定');
  if (phase && !project) throw new AgentInputError('指定 phase_id 时也要给 project_id');
  const board = oneOf(str(a.board_status, 'board_status'), 'board_status', ['todo', 'doing', 'review', 'done'] as const);
  const field = oneOf(str(a.date_field, 'date_field'), 'date_field', ['scheduled', 'due', 'completed'] as const);
  const from = date(a.date_from, 'date_from');
  const to = date(a.date_to, 'date_to');
  if ((from || to) && !field) throw new AgentInputError('指定日期时需要 date_field');
  if (field && !from && !to) throw new AgentInputError('请指定 date_from 或 date_to');
  if (from && to && from > to) throw new AgentInputError('date_to 不能早于 date_from');
  const { items, meta } = queryTasks(s, {
    query: str(a.query, 'query'), projectId: project?.id,
    phaseId: phase && project ? findPhase(project, phase).id : noPhase ? null : undefined,
    boards: board && [board], done: bool(a.done, 'done'), waiting: bool(a.waiting, 'waiting'),
    includeArchived: bool(a.include_archived, 'include_archived'),
    date: field && { field, from: from ?? '0000-01-01', to: to ?? '9999-12-31' },
  }, todayIso(now), pageOptions(a));
  return { items, paging: meta };
}

export function getTask(s: SandglassSnapshot, taskId: string, now = new Date()) {
  const today = todayIso(now);
  const t = findTask(s, taskId);
  const projects = projectMap(s);
  const p = t.projectId ? projects.get(t.projectId) : undefined;
  const ms = p?.milestones.find((m) => m.id === t.milestoneId);
  const fact = taskFactsFor(s, today)(t);
  const link = fact.fromStep;
  return {
    ...taskBrief(t, p, fact),
    notes: t.notes || null,
    fromStep: link && { taskId: link.taskId, stepId: link.stepId, index: link.index },
    subtaskList: t.subtasks.map(({ id, title, done }) => ({ id, title, done })),
    phaseDates: ms ? { start: ms.startDate, end: ms.date, overdueDays: phaseOverdueDays(ms, today) || undefined } : undefined,
    deliverable: fact.deliverable,
    actualMinutes: t.actualMinutes || undefined,
    createdOn: isoDateOfTs(t.createdAt),
    completedOn: t.completedAt ? isoDateOfTs(t.completedAt) : undefined,
    relatedNotes: s.notes
      .filter((n) => !n.private && n.refs.some((r) => r.kind === 'task' && r.id === t.id))
      .map((n) => ({ id: n.id, title: n.title || '无标题' })),
  };
}

export function getToday(s: SandglassSnapshot, now = new Date(), extras: AgentReadExtras = {}, options: PageOptions = {}) {
  const today = todayIso(now);
  const projects = projectMap(s);
  const describe = taskFactsFor(s, today);
  const live = liveTasks(s.tasks, s.projects);
  const eligible = live
    .filter((t) => isTodayTodo(t, today))
    .map(t => taskBrief(t, t.projectId ? projects.get(t.projectId) : undefined, describe(t)))
    .sort((a, b) => (b.overdueDays ?? 0) - (a.overdueDays ?? 0) || (a.scheduledTime ?? '99').localeCompare(b.scheduledTime ?? '99'));
  const todo = page(eligible, options);
  const doneToday = page(s.tasks.filter((t) => !t.personalTodoLane && t.done && t.completedAt && isoDateOfTs(t.completedAt) === today), options);
  // 和界面上的「今日专注」同一口径：加上正在计时这一轮已过的整分钟
  const focusMinutes =
    focusFacts(s.focusSessions, [today], 'ended').totalSeconds / 60 +
    runningFocusMinutes(extras.timer, now.getTime());
  const mine = personalTodos(s.tasks, today).pending;
  const review = s.dailyReviews.find((r) => r.date === today) ?? null;
  const lateStages = page(s.projects
    .filter((p) => p.status === 'active' || p.status === 'blocked')
    .flatMap((p) => p.milestones.filter((m) => phaseOverdueDays(m, today) > 0).map((m) => ({ project: p.title, projectId: p.id, phaseId: m.id, title: phaseName(m.title), end: m.date, overdueDays: phaseOverdueDays(m, today) }))), options);
  const blocked = page(s.projects.filter((p) => p.status === 'blocked'), options);
  const timer = extras.timer;
  const timerState = timer?.running ? 'running' : timer && (timer.startedAt !== null || timer.accumulatedMs > 0) ? 'paused' : 'idle';
  const timerTask = timer?.taskId ? s.tasks.find((t) => t.id === timer.taskId) : undefined;
  return {
    date: today,
    now: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    focusMinutes,
    dailyGoalHours: s.settings.dailyGoalHours,
    pinnedProjects: s.projects.filter((p) => p.pinned && p.status !== 'done').map((p) => p.title),
    blockedProjects: blocked.items.map((p) => ({ title: p.title, reason: p.blockedReason, followUpDate: p.blockedFollowUpDate || undefined })),
    todo: todo.items,
    personalTodos: mine.length ? mine.map((t) => ({ id: t.id, title: t.title })) : undefined,
    overdueCount: eligible.filter((t) => t.overdueDays).length,
    lateStages: lateStages.items,
    doneToday: doneToday.items.map((t) => ({ id: t.id, title: t.title, project: projects.get(t.projectId ?? '')?.title ?? null, unplanned: t.isQuickWin || undefined })),
    paging: { todo: todo.meta, doneToday: doneToday.meta, lateStages: lateStages.meta, blockedProjects: blocked.meta },
    timer: timer
      ? {
          state: timerState,
          mode: timer.mode,
          task: timerTask ? { id: timerTask.id, title: timerTask.title } : null,
          elapsedMinutes: Math.floor((timer.accumulatedMs + (timer.running && timer.resumedAt ? now.getTime() - timer.resumedAt : 0)) / 60000),
          targetMinutes: timer.mode === 'pomodoro'
            ? timerState === 'idle' ? s.settings.pomodoroMinutes : Math.round(timer.targetSeconds / 60)
            : undefined,
        }
      : undefined,
    review: review ? { win: review.winNote, blocker: review.blockerNote, next: review.nextStepNote, mood: review.mood, emotions: review.emotions } : null,
  };
}

export function deliverableResult(s: Pick<SandglassSnapshot, 'notes' | 'tasks'>, project: Project, d: Deliverable) {
  const relatedNotes = deliverableNotes(s.notes, project.id, d.id).filter(n => !n.private);
  return {
    id: d.id, title: d.title, status: d.status, phaseId: d.milestoneId, targetDate: d.targetDate,
    outcomeNote: d.outcomeNote || null,
    materials: deliverableMaterials(project, d),
    criteria: d.criteria,
    relatedTaskIds: s.tasks.filter(t => t.projectId === project.id && t.deliverableId === d.id).map(t => t.id),
    relatedNoteIds: relatedNotes.map(n => n.id),
    evidenceNoteIds: relatedNotes.filter(n => isNoteEvidence(n, d.id)).map(n => n.id),
    statusHistory: d.statusHistory,
  };
}

export function listDeliverables(s: SandglassSnapshot, opts: { withinDays?: number } = {}, now = new Date()) {
  const today = todayIso(now);
  const horizon = opts.withinDays !== undefined ? shiftIso(today, opts.withinDays) : null;
  return s.projects
    .filter((p) => p.status !== 'done')
    .flatMap((p) =>
      currentDeliverables(p, { openOnly: true })
        .filter((d) => !horizon || (!!d.targetDate && d.targetDate <= horizon))
        .map((d) => ({
          ...deliverableResult(s, p, d),
          project: p.title,
          projectId: p.id,
          phase: phaseLabel(p, d.milestoneId),
          overdue: !!d.targetDate && d.targetDate < today,
        })),
    )
    .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999'));
}

export function focusStats(s: SandglassSnapshot, opts: { days?: number } = {}, now = new Date()) {
  const days = Math.min(90, Math.max(1, Math.round(opts.days ?? 7)));
  const today = todayIso(now);
  const start = shiftIso(today, -(days - 1));
  const titles = new Map(s.projects.map((p) => [p.id, p.title]));
  const dates = Array.from({ length: days }, (_, i) => shiftIso(start, i));
  const facts = focusFacts(s.focusSessions, dates, 'ended');
  const daily = facts.daily.map(({ date, seconds }) => ({ date, minutes: seconds / 60 }));
  const completed = s.tasks.filter((t) => !t.personalTodoLane && t.done && t.completedAt && isoDateOfTs(t.completedAt) >= start).length;
  return {
    from: start,
    to: today,
    totalMinutes: facts.totalSeconds / 60,
    activeDays: daily.filter((d) => d.minutes > 0).length,
    completedTasks: completed,
    daily,
    byProject: facts.byProject.map(({ projectId, seconds }) => ({
      projectId, project: titles.get(projectId ?? '') ?? '（无项目）', minutes: seconds / 60,
    })),
  };
}

function noteRefs(s: SandglassSnapshot, n: NoteItem) {
  const p = n.projectId ? s.projects.find((x) => x.id === n.projectId) : undefined;
  return noteLinks(n, p, s.tasks);
}

export function searchNotes(s: SandglassSnapshot, opts: { query?: string; projectId?: string; limit?: number; purpose?: unknown }) {
  const { purpose } = opts;
  if (purpose !== undefined && purpose !== 'all' && purpose !== 'normal' && purpose !== 'handoff')
    throw new AgentInputError('purpose 只能是 all / normal / handoff');
  const q = opts.query?.toLowerCase();
  const pid = opts.projectId ? findProject(s, opts.projectId).id : undefined;
  const titles = new Map(s.projects.map((p) => [p.id, p.title]));
  return s.notes
    .filter(n => !n.private)
    .filter(n => !purpose || purpose === 'all' || (n.purpose ?? 'normal') === purpose)
    .filter((n) => (!pid || n.projectId === pid) && (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, opts.limit ?? 20)
    .map((n) => {
      const { snippet } = matchNote(n.title, n.content, q ?? '', 160)!;
      return {
        id: n.id,
        title: n.title || '无标题',
        project: titles.get(n.projectId ?? '') ?? null,
        template: n.template,
        purpose: n.purpose,
        updatedOn: isoDateOfTs(n.updatedAt),
        snippet,
      };
    });
}

export function getNote(s: SandglassSnapshot, noteId: string) {
  const n = s.notes.find((x) => !x.private && x.id === noteId);
  if (!n) throw new AgentInputError(`找不到笔记：${noteId}（先用 search_notes 查 id）`);
  return {
    id: n.id,
    title: n.title || '无标题',
    project: s.projects.find((p) => p.id === n.projectId)?.title ?? null,
    projectId: n.projectId,
    template: n.template,
    purpose: n.purpose,
    refs: noteRefs(s, n),
    createdOn: isoDateOfTs(n.createdAt),
    updatedOn: isoDateOfTs(n.updatedAt),
    content: n.content,
  };
}

export function getReport(s: SandglassSnapshot, a: Record<string, unknown>, now = new Date()) {
  const today = todayIso(now);
  const notes = s.notes.filter(n => !n.private);
  if (a.kind === 'week') {
    const start = weekStartOf(date(a.week_start, 'week_start') ?? today, s.settings.weeklyReportEndDay);
    const r = computeWeeklyReport({ ...s, notes }, start, today);
    return { kind: 'week', weekStart: r.weekStart, markdown: weeklyReportMarkdown(r, { mood: s.settings.weeklyReportMood }) };
  }
  if (a.kind === 'project') {
    const p = findProject(s, str(a.project_id, 'project_id', { required: true, max: 200 })!);
    const phaseRef = str(a.phase_id, 'phase_id', { max: 200 });
    const ms = phaseRef ? findPhase(p, phaseRef) : null;
    if (a.include_links !== undefined && typeof a.include_links !== 'boolean') throw new AgentInputError('include_links 必须是布尔值');
    // 历史验收单另存了当时的笔记标题。只裁剪外发副本，保留本人汇报原样。
    const hidden = new Set(s.notes.filter(n => n.private).map(n => n.id));
    const deliverables = p.deliverables.map(d => ({
      ...d, records: d.records?.map(r => ({ ...r, notes: r.notes.filter(n => !hidden.has(n.id)) })),
    }));
    const markdown = buildProjectPhaseReportMarkdown({ ...p, deliverables }, s.tasks, s.focusSessions, ms?.id ?? null, notes, a.include_links === true);
    return { kind: 'project', project: p.title, phase: ms ? phaseName(ms.title) : null, markdown };
  }
  throw new AgentInputError('kind 只能是 week（周报）或 project（项目 / 阶段汇报）');
}

/** 读操作的统一入口（应用内和 MCP 桥共用） */
export function runAgentRead(s: SandglassSnapshot, method: string, a: Record<string, unknown>, now = new Date(), extras: AgentReadExtras = {}): unknown {
  switch (method) {
    case 'list_projects':
      return listProjects(s, { includeArchived: a.include_archived === true }, now);
    case 'get_project': {
      const project = str(a.project_id, 'project_id', { required: true, max: 200 })!;
      const confirmedFrom = date(a.confirmed_from, 'confirmed_from');
      const confirmedTo = date(a.confirmed_to, 'confirmed_to');
      if (confirmedFrom && confirmedTo && confirmedFrom > confirmedTo)
        throw new AgentInputError('confirmed_to 不能早于 confirmed_from');
      return getProject(s, project, now, { ...pageOptions(a), confirmedFrom, confirmedTo });
    }
    case 'search_tasks':
      return searchTasks(s, a, now);
    case 'get_task':
      return getTask(s, str(a.task_id, 'task_id', { required: true, max: 200 })!, now);
    case 'get_today':
      return getToday(s, now, extras, pageOptions(a));
    case 'list_deliverables':
      return listDeliverables(s, { withinDays: int(a.within_days, 'within_days', 0, 3650) }, now);
    case 'focus_stats':
      return focusStats(s, { days: int(a.days, 'days', 1, 90) }, now);
    case 'search_notes':
      return searchNotes(s, { purpose: a.purpose, query: str(a.query, 'query', { max: 200 }), projectId: str(a.project_id, 'project_id', { max: 200 }), limit: int(a.limit, 'limit', 1, 100) });
    case 'get_note':
      return getNote(s, str(a.note_id, 'note_id', { required: true, max: 200 })!);
    case 'get_report':
      return getReport(s, a, now);
    default:
      throw new AgentInputError(`未知的读操作：${method}`);
  }
}
