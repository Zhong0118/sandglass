import { resolveScope } from '../domain/assistant/scope';
import { taskLabels } from '../domain/assistant/context';
import { queryTasks } from '../domain/workFacts';
import { DELIVERABLE_STATUS_LABEL, type TaskBoardStatus, type DeliverableStatus, type DueCategory, type SandglassSnapshot } from '../domain/types';
import { currentDeliverables, deliveryConfirmations } from '../domain/delivery';
import { DUE_CATEGORIES, dueRelative, inRemindWindow } from '../domain/dueItems';
import { daysFromToday, formatTimeHHMM, isoDateOfTs, parseDateInput, parseIsoDate, shiftIso, shiftMonthIso, todayIso } from '../utils/date';
import { dateList, duration, summarize, type Scope as Unit } from '../views/screenTime/model';
import { compareScreen, screenHistory } from '../views/screenTime/compare';
import type { DeviceDay } from '../platform/screenTime';
import type { Scope } from './state';

export type Query = {
  kind: 'due' | 'deadlines' | 'focus' | 'screen' | 'completed' | 'confirmed' | 'notes' | 'deliveries' | 'tasks';
  boards?: TaskBoardStatus[]; waiting?: boolean; scheduled?: boolean; unphased?: boolean;
  statuses?: DeliverableStatus[]; targets?: Row['kind'][];
  date: string; unit: Unit; rolling?: number; projectIds?: string[]; target?: Row['kind']; window?: 'late' | 'soon' | 'all' | 'remind'; renew?: boolean; category?: DueCategory;
};
type Row = { label: string; meta?: string; value: string; size?: number; id?: string; project?: string; kind?: 'project' | 'phase' | 'task' | 'due' | 'delivery' | 'note' };
export type Report = {
  title: string; detail: string; rows: Row[]; unavailable?: boolean; summary?: Record<string, number>; bars?: { label: string; seconds: number }[];
};

const deliveryStatuses = Object.keys(DELIVERABLE_STATUS_LABEL) as DeliverableStatus[];
const latePattern = /逾期|过期|超时|超期|超过截止|过了截止/;

export function insightQuery(text: string, last?: Query, today = todayIso()): Query | undefined {
  const q = text.replace(/\s/g, '');
  if (/^\/|^(?:请)?(?:帮我)?(?:新建|创建|添加|修改|删除|安排|写)/.test(q)) return;
  const kinds = { 项目: 'project', 任务: 'task', 阶段: 'phase', 交付物: 'delivery' } as const;
  const matches = (Object.keys(kinds) as (keyof typeof kinds)[]).filter(k => q.includes(k));
  const targets = matches.filter(k => k !== '项目' || matches.length === 1 || /项目[、和与及或,，]/.test(q)).map(k => kinds[k]);
  const calendar = targets.length > 0;
  if (/超时/.test(q) && !calendar && !/事项|工作|待办|单独|哪些|有没有|^超时/.test(q)) return;
  const statuses = deliveryStatuses.filter(key => q.includes(DELIVERABLE_STATUS_LABEL[key]) ||
    key === 'rework' && q.includes('返工') || key === 'not_started' && q.includes('未开始') ||
    key === 'in_progress' && q.includes('进行中'));
  if (/等我验收|等着验收|等我来验收|需要我验收/.test(q) && !statuses.includes('review')) statuses.push('review');
  const delivery = q.includes('交付物') || q.includes('交付') && statuses.length > 0 ||
    last?.kind === 'deliveries' && (/那|其中|呢/.test(q) || statuses.length > 0);
  const statusQuestion = delivery && !/为什么|为何|怎么做|原因|设计交付物|规划|建议|历史|如何处理|怎么处理/.test(q) &&
    (statuses.length || /状态|清单|进度|多少|有哪些|列出|看看|全部|所有|^交付物[？?]?$/.test(q));
  const boards = (Object.keys(taskLabels) as TaskBoardStatus[]).filter(key => q.includes(taskLabels[key]));
  const waiting = /在等|等待中|等待跟进/.test(q);
  const scheduled = /排了|已排|排在|排期|安排的/.test(q);
  const unphased = /无阶段|没有阶段|未分阶段|未关联阶段/.test(q);
  const taskList = q.includes('任务') && !/建议|怎么|如何|为什么|原因|笔记|交付物|规划|调整|顺延|拆解/.test(q) &&
    (boards.length > 0 || waiting || scheduled || unphased || /任务.*(?:状态|清单)/.test(q));
  const category = DUE_CATEGORIES.find(c => c.key !== 'other' && q.includes(c.label))?.key;
  const kind = /屏幕(?:使用|时长|时间|统计)|用电脑|电脑用|电脑使用|亮屏|用屏|哪个应用用|最常用的?应用|应用使用时间|应用时长|软件用得最多|哪些应用|应用用时|用得最久的应用/.test(q) ? 'screen' :
    /(?:确认了|已确认|验收[了过]|已验收|交付了).{0,8}(?:交付物|成果|哪些|几项)|交付物.{0,8}(?:验收时间|何时验收|验收过)|哪些.{0,8}验收过/.test(q) ? 'confirmed' :
    /(?:完成了|已完成|做完了|已做完).{0,7}任务|任务.{0,6}(?:完成时间|何时完成|什么时候完成的)/.test(q) ? 'completed' :
    /(?:新建了?|新增了?|写了|创建了).{0,6}笔记|笔记.{0,5}(?:创建时间|何时新建)/.test(q) ? 'notes' :
    /到期事项|续费|账单|到期提醒/.test(q) || (category && /到期|到哪天|逾期|过期|提醒|哪些|多少/.test(q)) ? 'due' :
    (latePattern.test(q) || /到期|哪些.*截止|截止.*有哪些/.test(q) || calendar && /截止日期|截止时间|何时截止|几号截止|什么时候截止/.test(q))
      ? (calendar || /超时|超期|超过截止|过了截止|工作|待办/.test(q) || last?.kind === 'deadlines' || last?.kind === 'deliveries' ? 'deadlines' : 'due') :
    taskList ? 'tasks' : statusQuestion ? 'deliveries' :
    /专注(?:呢|了|在哪|记录|总计|多[久长少]|时长|时间|投入|统计|时数|分布)|(?:多少|多久|时长|时间|分析|统计).*专注|投入(?:了|时间|时长|分布|多[久少])|各项目.*(?:用时|耗时|时间|投入)|时间(?:都)?去哪|时间分配|工时统计|花了多少时间|用了多少时间|花了多久|花在哪/.test(q) ? 'focus' :
    /^(?:那|换成|看看)?(?:今[天日]|昨天|明天|[上本这下]个?[周月]|近(?:7|七|30|三十)天|逾期的?|续费的?)(?:呢|怎么样|如何)?[?？]?$/.test(q) ? last?.kind : undefined;
  if (!kind) return;
  const fixed = q.match(/(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}/)?.[0];
  const parsed = fixed && parseDateInput(fixed.replace(/[年月]/g, '-'), today);
  const explicit = parsed && 'value' in parsed && parsed.value;
  const recent = q.match(/近(7|七|30|三十)天/);
  const rolling = recent && kind !== 'due' && kind !== 'deadlines' ? (/7|七/.test(recent[1]) ? 7 : 30) : undefined;
  const dates = /今天|今日|昨天|昨日|明天|[上本这下]个?[月周]|这星期|本星期|最近|未来/.test(q) || !!explicit || !!rolling;
  const carry = last && !dates && /那|呢|其中|续费的|逾期的/.test(q) &&
    (last.kind === kind || (last.kind === 'screen' || last.kind === 'focus') && (kind === 'screen' || kind === 'focus'));
  const unit = carry ? last.unit : rolling ? (rolling === 7 ? 'week' : 'month') : /[上本这下]个?月/.test(q) ? 'month' : /[上本这下]周|这星期|本星期/.test(q) ? 'week' : 'day';
  const date = explicit || (carry ? last.date : /上个?月/.test(q) ? shiftMonthIso(today, -1) : /下个?月/.test(q) ? shiftMonthIso(today, 1)
    : shiftIso(today, q.includes('上周') ? -7 : q.includes('下周') ? 7 : /昨天|昨日/.test(q) ? -1 : q.includes('明天') ? 1 : 0));
  const window = latePattern.test(q) ? 'late' : /所有|全部|截止日期|截止时间|何时截止|什么时候截止|几号截止/.test(q) && !dates ? 'all' :
    /提醒/.test(q) && !dates ? 'remind' : !dates && carry ? last.window :
      /最近|未来/.test(q) || !dates ? 'soon' : undefined;
  const taskFilter = kind === 'tasks' && !taskList && last
    ? { boards: last.boards, scheduled: last.scheduled, waiting: last.waiting, unphased: last.unphased }
    : { boards: boards.length ? boards : undefined, scheduled, waiting: waiting || undefined, unphased };
  return { kind, unit, date, rolling: carry ? last.rolling : rolling,
    ...(kind === 'tasks' || kind === 'deadlines' && q.includes('任务') ? taskFilter : {}),
    targets: kind === 'deadlines' ? calendar ? targets : last?.kind === 'deliveries' ? ['delivery'] : last?.kind === kind ? last.targets : undefined : undefined,
    statuses: kind === 'confirmed' && statuses.includes('review') ? ['review'] :
      (kind === 'deliveries' || kind === 'deadlines' && delivery) && statuses.length ? statuses : undefined,
    window: kind === 'due' || kind === 'deadlines' ? window : undefined,
    category: kind === 'due' ? category ?? (last?.kind === 'due' && !/到期事项|账单|全部|所有|续费/.test(q) ? last.category : undefined) : undefined,
    renew: kind === 'due' && !category && (/续费/.test(q) || (!!last?.renew && !/到期|逾期|账单/.test(q))) };
}

export function periods(query: Query, endDay: number) {
  if (query.rolling) {
    const length = query.rolling === 7 ? 7 : 30;
    const dates = Array.from({ length }, (_,i) => shiftIso(query.date, i + 1 - length));
    return { dates, previous: dates.map(d => shiftIso(d, -length)) };
  }
  const dates = dateList(query.unit, query.date, endDay);
  const previous = dateList(query.unit, shiftIso(dates[0], -1), endDay);
  return { dates, previous };
}

export function rangeTitle(q: Query, days: string[]) {
  if (q.kind === 'deliveries' || q.kind === 'tasks' && !q.scheduled) return '当前状态';
  return q.window === 'soon' ? '逾期及未来 7 天' : q.window === 'late' ? '已逾期' :
    q.window === 'all' ? '全部未结束' : q.window === 'remind' ? '提醒期内' :
    days.length === 1 ? days[0] : days[0] + ' 至 ' + days.at(-1);
}

type Data = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'focusSessions' | 'dueItems' | 'notes'>;
export function reportFor(input: Data, scope: Scope, query: Query, endDay: number, device?: DeviceDay[], now = new Date()): Report {
  const today = todayIso(now);
  const { dates, previous } = periods(query, endDay);
  const data = resolveScope(input, scope, query.projectIds);
  const unrestricted = data.mode === 'all';
  if (data.mode === 'none' || (!unrestricted && (query.kind === 'screen' || query.kind === 'due'))) {
    return { title: '当前范围内没有可用的记录', detail: '请重新选择引用范围。', rows: [], unavailable: true };
  }
  const projects = unrestricted ? [] : data.projects.map(p => p.id);
  const tasks = data.tasks;
  const inPeriod = (d: string) => query.window === 'all' || (query.window === 'late' ? d < today :
    query.window === 'soon' ? daysFromToday(d, today) <= 7 : dates.includes(d));
  function currentReport(): Report {
    const rows: Row[] = [];
    const summary: Record<string, number> = {};
    for (const p of data.projects) {
      if ((unrestricted && p.status === 'done') || scope.taskId) continue;
      const phases = new Map(p.milestones.map(m => [m.id, m.title]));
      for (const d of currentDeliverables(p, { phaseId: scope.phaseId, statuses: query.statuses })) {
        const label = DELIVERABLE_STATUS_LABEL[d.status];
        summary[label] = (summary[label] ?? 0) + 1;
        const due = d.targetDate && d.status !== 'delivered' ? ' · ' + dueRelative(daysFromToday(d.targetDate, today)) : '';
        rows.push({ kind: 'delivery', id: d.id, project: p.id, label: d.title, value: label + due,
          meta: [p.title, d.milestoneId && phases.get(d.milestoneId), d.targetDate && '目标 ' + d.targetDate].filter(Boolean).join(' · ') });
      }
    }
    return { title: rows.length ? rows.length + ' 项交付物' : '没有匹配的交付物',
      detail: scope.taskId ? '交付物挂在阶段下，请移除任务引用后查看。' :
        deliveryStatuses.map(k => DELIVERABLE_STATUS_LABEL[k]).filter(k => summary[k]).map(k => k + ' ' + summary[k]).join(' · '),
      rows, summary: rows.length ? summary : undefined };
  }
  if (query.kind === 'deliveries') return currentReport();
  if (query.kind === 'tasks') {
    const { items } = queryTasks(data, {
      boards: query.boards, waiting: query.waiting, phaseId: query.unphased ? null : undefined,
      date: query.scheduled ? { field: 'scheduled', from: dates[0], to: dates.at(-1)! } : undefined,
    }, today, { limit: tasks.length });
    const rows = items.map(t => ({
      kind: 'task' as const, id: t.id, project: t.projectId ?? undefined, label: t.title,
      value: taskLabels[t.board] + (t.waiting && !t.done ? ' · 等待跟进' : ''),
      meta: [t.project ?? '未关联项目', t.phase ?? '无阶段',
        t.scheduledDate && '安排 ' + t.scheduledDate + (t.scheduledEndDate ? ' 至 ' + t.scheduledEndDate : ''),
        t.dueDate && '截止 ' + t.dueDate, t.fromStep && '转出自「' + t.fromStep.title + '」',
        t.deliverable && '支撑「' + t.deliverable.title + '」'].filter(Boolean).join(' · '),
    }));
    return { title: rows.length ? rows.length + ' 项任务' : '没有匹配的任务',
      detail: query.scheduled ? '按安排日期统计，跨天任务只列一次。' : '',
      rows, summary: rows.length ? { 任务数: rows.length } : undefined };
  }
  if (query.kind === 'due' || query.kind === 'deadlines') {
    const records: (Row & { date: string; waiting?: boolean })[] = [];
    const add = (kind: Row['kind'], id: string, label: string, date: string | null, project?: string, meta?: string, waiting = false) => {
      if ((query.target && query.target !== kind) || (query.targets && !query.targets.includes(kind))) return;
      if (!date || (!inPeriod(date) && query.window !== 'remind')) return;
      records.push({ kind, id, project, label, meta, date, waiting, value: date.slice(5) + ' · ' +
        (waiting && date < today ? '等待跟进' : dueRelative(daysFromToday(date, today))) });
    };
    if (query.kind === 'due') {
      for (const item of input.dueItems) {
        if (item.endedAt || (item.autoRenew && item.dueDate < today) || (query.window === 'remind' && !inRemindWindow(item, today))) continue;
        if (query.category && query.category !== item.category) continue;
        if (query.renew && !(item.autoRenew || item.category === 'subscription' || item.category === 'member')) continue;
        add('due', item.id, item.title, item.dueDate);
      }
    } else {
      for (const p of data.projects) {
        if (p.status === 'done') continue;
        if (!scope.phaseId && !scope.taskId) add('project', p.id, p.title, p.deadline, p.id, '项目');
        if (scope.taskId) continue;
        for (const m of p.milestones) if (!m.done && (!scope.phaseId || m.id === scope.phaseId)) add('phase', m.id, m.title, m.date, p.id, p.title + ' · 阶段');
        for (const d of currentDeliverables(p, { phaseId: scope.phaseId, statuses: query.statuses, openOnly: true })) {
          add('delivery', d.id, d.title, d.targetDate, p.id, p.title + ' · 交付物 · ' + DELIVERABLE_STATUS_LABEL[d.status]);
        }
      }
      const due = queryTasks(data, { done: false, boards: query.boards, waiting: query.waiting, phaseId: query.unphased ? null : undefined,
        date: !query.window ? { field: 'due', from: dates[0], to: dates.at(-1)! } : undefined }, today, { limit: tasks.length });
      for (const t of due.items) {
        if (query.window === 'late' && !t.overdueDays) continue;
        add('task', t.id, t.title, t.dueDate, t.projectId ?? undefined,
          (t.project ?? '未关联项目') + ' · 任务 · ' + (t.waiting ? '等待跟进' : taskLabels[t.board]), t.waiting);
      }
    }
    records.sort((a, b) => a.date.localeCompare(b.date));
    const late = records.filter(r => !r.waiting && r.date < today).length;
    const label = query.kind === 'due' ? query.renew ? '续费事项' : '到期事项' : '工作截止记录';
    return { title: records.length ? records.length + ' 项' + label : '这段时间没有待处理的' + label,
      rows: records, detail: late ? '其中 ' + late + ' 项已逾期。' : records.length ? '按到期日从早到晚排列。' : '',
      summary: records.length ? { 待处理数: records.length, 已逾期数: late, 今天到期数: records.filter(r => r.date === today).length } : undefined };
  }
  if (query.kind === 'completed' || query.kind === 'confirmed' || query.kind === 'notes') {
    const events: (Row & { time: number })[] = [];
    const add = (kind: Row['kind'], id: string, label: string, time: number | null, project?: string) => {
      if (!time || !dates.includes(isoDateOfTs(time))) return;
      events.push({ kind, id, label, project, time, value: isoDateOfTs(time).slice(5) + ' · ' + formatTimeHHMM(time) });
    };
    if (query.kind === 'completed') {
      const done = queryTasks(data, { includeArchived: true,
        date: { field: 'completed', from: dates[0], to: dates.at(-1)! } }, today, { limit: tasks.length });
      for (const task of done.items) add('task', task.id, task.title, task.completedAt, task.projectId ?? undefined);
    } else if (query.kind === 'confirmed' && !scope.taskId) {
      for (const project of data.projects) {
        const range = { phaseId: scope.phaseId, confirmedFrom: dates[0], confirmedTo: dates.at(-1) };
        for (const { card, record, version, date, confirmedAt } of deliveryConfirmations(project, now, range)) {
          events.push({ kind: 'delivery', id: card.id, label: record.title || card.title, project: project.id, time: confirmedAt,
            value: date.slice(5) + ' · ' + formatTimeHHMM(confirmedAt),
            meta: project.title + ' · 第 ' + version + ' 版 · 当前' + DELIVERABLE_STATUS_LABEL[card.status] });
        }
      }
    } else if (query.kind === 'notes') {
      // 本机全局新建统计只读取标题和时间，不把正文交给问答或模型。
      for (const note of unrestricted ? input.notes : data.notes) {
        add('note', note.id, note.title || '无标题笔记', note.createdAt);
      }
    }
    const metric = { completed: '完成任务', confirmed: '确认交付', notes: '新增笔记' }[query.kind];
    const count = events.length;
    events.sort((a,b) => b.time - a.time);
    if (query.kind === 'confirmed' && query.statuses?.includes('review') && !scope.taskId) {
      const pending = currentReport().rows;
      return { title: '当前待验收 ' + pending.length + ' 项 · 期间确认交付 ' + count + ' 次',
        detail: '先列当前待验收的交付物，再按确认时间列出这段时间验收过的版本。',
        rows: [...pending, ...events], summary: { 当前待验收数: pending.length, 确认交付数: count } };
    }
    return { title: count ? metric + ' · ' + count + (query.kind === 'notes' ? ' 篇' : query.kind === 'confirmed' ? ' 次' : ' 项') : '这段时间没有' + metric + '记录',
      detail: query.kind === 'confirmed' ? '仅统计有确认时间的验收记录。' : '',
      rows: events, summary: count ? { [metric + '数']: count, 有记录天数: new Set(events.map(r => isoDateOfTs(r.time))).size } : undefined };
  }
  const matched = data.focusSessions;
  const byDay = new Map(device?.map(d => [d.date, d]));
  const current = dates.map(date => byDay.get(date) ?? { date, apps: {}, keys: [], clicks: [], scroll: [], travel: [],
    keyHeat: {}, combos: {}, keyboardUnavailable: false, mouseUnavailable: false, keymapUnavailable: false });
  const totals = summarize(current, matched);
  const completed = tasks.filter(t => t.done && t.completedAt && dates.includes(isoDateOfTs(t.completedAt)));
  const scopeName = scope.taskId ? '这项任务' : scope.phaseId ? '这个阶段' : projects.length === 1 ? (data.projects.find(p => p.id === projects[0])?.title ?? '所选项目') + ' · ' : projects.length ? '所选项目' : '';
  if (query.kind === 'screen') {
    if (!device || !totals.screenDays) return { title: '这段时间还没有屏幕记录', detail: '未记录的时段不会按零时长计算。', rows: [] };
    const comparison = !query.rolling && dates.includes(today) && previous.every(d => byDay.has(d))
      ? compareScreen(query.unit, current, screenHistory(previous.map(d => byDay.get(d)!)), now) : undefined;
    const peak = totals.bins.reduce((a,b) => a.seconds >= b.seconds ? a : b);
    const top = totals.apps[0];
    return { title: '屏幕使用 ' + duration(totals.seconds),
      detail: [top && '用得最久的是 ' + top[0] + '，占 ' + Math.round(top[1] * 100 / totals.seconds) + '%。', totals.focus ? scopeName + '专注 ' + duration(totals.focus) + '，屏幕与专注时间可能重叠。' : '没有对应的专注记录。', comparison && comparison.available !== false && [comparison.text, comparison.basis].filter(Boolean).join(' · ')].filter(Boolean).join(' '),
      bars: totals.bins.map(({ label, seconds }) => ({ label, seconds })),
      rows: totals.apps.map(([label, size]) => ({ label, size, value: duration(size) })),
      summary: { 屏幕秒数: totals.seconds, 有记录天数: totals.screenDays, 应用数: totals.apps.length, 最长单个应用秒数: totals.apps[0]?.[1] ?? 0,
        峰值时段秒数: peak.seconds, 专注秒数: totals.focus, 完成任务数: completed.length } };
  }
  const rows: Row[] = Object.entries(totals.projectFocus).sort((a,b) => b[1] - a[1]).map(([id,size]) => {
    const p = data.projects.find(p => p.id === id);
    return { kind: 'project', id: p?.id, label: p?.title ?? '原项目已移除', size, value: duration(size) };
  });
  const unassigned = totals.focus - rows.reduce((sum, row) => sum + row.size!, 0);
  if (unassigned > 0) rows.push({ label: '未关联项目', size: unassigned, value: duration(unassigned) });
  rows.sort((a,b) => b.size! - a.size!);
  const best = rows[0]?.id ? rows[0] : undefined;
  const start = +parseIsoDate(dates[0]);
  const end = +parseIsoDate(shiftIso(dates.at(-1)!, 1));
  let longest = 0, crossesBoundary = false;
  const bars = totals.bins.map(b => ({ label: b.label, seconds: 0 }));
  const edges = dates.length > 1 ? [...dates.map(date => +parseIsoDate(date)), end]
    : [...bars.map((_,i) => parseIsoDate(dates[0]).setHours(i)), end];
  for (const f of matched) {
    const span = f.endedAt - f.startedAt;
    if (span <= 0 || f.endedAt <= start || f.startedAt >= end) continue;
    // 补记专注的起止时刻是估计，不能据此推断一天中的专注高峰。
    if (f.startedAt < start || f.endedAt >= end) crossesBoundary = true;
    const seconds = (a: number, b: number) =>
      Math.max(0, Math.min(b, f.endedAt) - Math.max(a, f.startedAt)) / span * f.durationMinutes * 60;
    longest = Math.max(longest, Math.round(seconds(start, end)));
    if (dates.length === 1 && f.source === 'manual') continue;
    bars.forEach((b,i) => { b.seconds += Math.round(seconds(edges[i], edges[i+1])); });
  }
  const peak = bars.reduce((a,b) => a.seconds >= b.seconds ? a : b);
  return { title: totals.focus ? scopeName + '专注 ' + duration(totals.focus) : '这段时间没有专注记录',
    detail: [crossesBoundary && '跨天专注只算所选时段内的部分，复盘按结束日整轮计入。', best && rows.length > 1 ? '投入最多的是「' + best.label + '」。' : '', '完成了 ' + completed.length + ' 项任务。',
      longest && '最长一轮 ' + duration(longest) + '。', peak.seconds && '专注最多的' + (dates.length > 1 ? '一天是 ' : '时段是 ') + peak.label + '。'].filter(Boolean).join(''),
    rows, bars: peak.seconds ? bars : undefined,
    summary: totals.focus || completed.length ? { 专注秒数: totals.focus, 最长单次秒数: longest, 完成任务数: completed.length, 项目数: Object.keys(totals.projectFocus).length } : undefined };
}
