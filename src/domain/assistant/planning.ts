import { calendarDate, DAY_MINUTES, taskSlot, toHHMM, toMinutes } from '../calendar';
import { compareTodayTasks } from '../projectStatus';
import { pickResumeTaskId, resumeTaskOf } from '../resume';
import { planTaskIndex, timePlan } from '../timePlan';
import { parseDateInput, shiftIso } from '../../utils/date';
import type { Task } from '../types';
import { answerList, brief, estimated, response, source, waiting, type Context } from './context';

type Slot = { start: number; end: number };
const clock = (min: number) => min === DAY_MINUTES ? '24:00' : toHHMM(min);
const slotLabel = (s: Slot) => clock(s.start) + '–' + clock(s.end);
export const minuteNow = (c: Context) => c.now.getHours() * 60 + c.now.getMinutes();
export const calendarScope = (c: Context) => c.partial
  ? '仅按授权项目在流沙的日程，其他项目冲突未核实。' : '仅按流沙已排日程。';

// 同一个人的时间轴只扣一次。固定时段按日历的规则展开，包括没有手填结束时间的日程。
export function slots(tasks: Task[], date: string) {
  return tasks.flatMap(task => {
    const slot = calendarDate(task) === date ? taskSlot(task) : null;
    return slot ? [{ ...slot, task }] : [];
  }).sort((a, b) => a.start - b.start);
}
export function gaps(busy: Slot[], start: number, end: number) {
  const free: Slot[] = [];
  let cursor = start;
  for (const s of busy) {
    if (s.start >= end) break;
    if (cursor < s.start) free.push({ start: cursor, end: s.start });
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < end) free.push({ start: cursor, end });
  return free;
}

export function calendarAnswer(c: Context) {
  const dateText = c.question.match(/明天|今天|\d{4}-\d{1,2}-\d{1,2}/)?.[0];
  const date = parseDateInput(dateText || '今天', c.today);
  if ('error' in date) return response('请给出有效日期。');
  const weekday = /(?:周|星期)([一二三四五六日天])/.exec(c.question);
  const day = weekday ? shiftIso(c.today,
    ('日一二三四五六'.indexOf(weekday[1].replace('天', '日')) - c.now.getDay() + 7) % 7) : date.value;
  const range = /(\d{1,2}:\d{2})\s*[-~—–至到]\s*(\d{1,2}:\d{2})/.exec(c.question);
  if (!range) {
    const days = /这周|本周|七天|7天|哪天/.test(c.question) ? 7 : 1;
    const lines = Array.from({ length: days }, (_, i) => {
      const d = shiftIso(day, i);
      const scheduled = slots(c.calendar, d).map(slotLabel);
      return d + (scheduled.length ? ' 已排 ' + scheduled.join('、') : ' 没有固定时段');
    });
    return response([...lines, '请给出可用时段，例如 14:00–16:00，才能核算连续空档。', calendarScope(c)].join('\n'));
  }
  const start = toMinutes(range[1]), end = toMinutes(range[2]);
  if (start >= end || end > DAY_MINUTES || /:[6-9]/.test(range[0])) return response('请选择同一天内有效的起止时间。');
  const buffer = Number(/(?:前后各留|前后各|缓冲)\s*(\d{1,3})\s*分钟/.exec(c.question)?.[1] ?? 0);
  const busy = slots(c.calendar, day).map(s => ({ start: s.start - buffer, end: s.end + buffer }));
  const free = gaps(busy, start, end);
  const lengths = free.map(s => s.end - s.start);
  const total = lengths.reduce((a, b) => a + b, 0);
  return response(`${day} ${slotLabel({ start, end })} 共空出 ${total} 分钟，最长连续 ${Math.max(0, ...lengths)} 分钟。` +
    (free.length ? '\n可用时段 ' + free.map(slotLabel).join('、') : '') + '\n' + calendarScope(c));
}

export function duration(question: string) {
  if (/半个?小时|半钟头/.test(question)) return 30;
  if (/一刻钟/.test(question)) return 15;
  const match = /(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个)?(分钟|分(?!享|配)|小时|钟头|min|h\b)/i.exec(question);
  if (!match) return;
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'));
  const parts = match[1].split('十');
  const n = /\d/.test(match[1]) ? Number(match[1]) : parts.length === 1 ? digit(parts[0]) :
    (digit(parts[0]) || 1) * 10 + digit(parts[1]);
  return n * (/小时|钟头|h/i.test(match[2]) ? 60 : 1);
}

export function choices(c: Context, budget = duration(c.constraints.find(r => r.startsWith('可用 ')) ?? '') ?? 30,
  day = c.today, start = minuteNow(c)) {
  const busy = day === c.today ? slots(c.calendar, day) : [];
  const active = busy.filter(s => s.start <= start && s.end > start);
  const until = Math.min(DAY_MINUTES, start + budget, active[0]?.end ?? DAY_MINUTES,
    busy.find(s => s.start > start)?.start ?? DAY_MINUTES);
  const available = until - start;
  const byId = new Map(c.projects.map(p => [p.id, p]));
  const unique = planTaskIndex(c.tasks);
  const resumeIds = new Set(c.projects.map(p =>
    resumeTaskOf(p, c.tasks)?.id ?? pickResumeTaskId(p.id, c.tasks, c.focusSessions, null)));
  const ready = c.tasks.filter(t => {
    const p = byId.get(t.projectId ?? '');
    if (/能做完|能完成|只要能做完/.test(c.question) && (!estimated(t) || t.estimatedMinutes > available)) return false;
    if (t.done || waiting(t) || unique.get(t.id) !== t || t.boardStatus === 'done' ||
      (c.task && t !== c.task) || (c.phase && t.milestoneId !== c.phase.id) ||
      (p && (p.status === 'blocked' || p.status === 'done' || p.attentionPause || p.startDate > day)) ||
      (t.projectId && !p) || (t.scheduledDate && t.scheduledDate > day) ||
      (c.constraints.includes('只看有估时的任务') && !estimated(t))) return false;
    const phase = p?.milestones.find(m => m.id === t.milestoneId);
    if (phase && (phase.done || phase.startDate > day)) return false;
    if (active.length) return active.length === 1 && active[0].task === t;
    return day !== c.today || calendarDate(t) !== day || (taskSlot(t)?.start ?? 0) <= start;
  });
  // 复用今日主推、截止、等待方和现场的排位。未列入今天的工作仍可作为备选，不提前挪动已有日程。
  const plan = timePlan([...ready, ...c.tasks.filter(waiting)], c.projects, c.focusSessions, day,
    Math.max(5, Math.min(180, available)), 'balance', null);
  const order = new Map([...plan.items, ...plan.risks].map((item, i) => [item.task, i]));
  const fit = (t: Task) => estimated(t) ? Number(t.estimatedMinutes > available) : 2;
  ready.sort((a, b) => fit(a) - fit(b) || (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) ||
    compareTodayTasks(a, b, day) || Number(resumeIds.has(b.id)) - Number(resumeIds.has(a.id)));
  const tip = active.length ? '当前已有日程。' : available < budget ? `到 ${clock(until)} 前连续可用 ${available} 分钟。` : '';
  const items = ready.map(t => {
    const p = byId.get(t.projectId ?? '');
    const minutes = Math.min(available, estimated(t) ? t.estimatedMinutes : 15);
    const step = t.subtasks.find(s => !s.done);
    const reason = [t.isFocus && '今日主推', t.dueDate && (t.dueDate === day ? '今天截止' :
      t.dueDate + (t.dueDate < day ? ' 已逾期' : ' 截止')),
    estimated(t) ? `预估 ${t.estimatedMinutes} 分钟` + (t.estimatedMinutes > available ? `，先做 ${minutes} 分钟，余下另排` : '') :
      `未估时，建议先做 ${minutes} 分钟`,
    p && resumeIds.has(t.id) && (p.resumeTaskId === t.id && p.resumeNote ? '上次停在「' + brief(p.resumeNote) + '」' : '上次现场'),
    step && '先做「' + brief(step.title) + '」',
    ].filter(Boolean).join('，');
    const detail = day === c.today ? reason : calendarDate(t) === day && t.scheduledStart ? '已排 ' + t.scheduledStart : undefined;
    const steps = t.subtasks.filter(s => !s.done).slice(0, 2).map(s => brief(s.title, 24));
    return { ...source('task', t, t.projectId, detail), action: step ? '先做「' + brief(step.title, 40) + '」。' : undefined,
      reason: step ? reason.split('，先做「')[0] + '。' : undefined, timing: tip || undefined, steps, focus: day === c.today, minutes: Math.min(minutes, 180),
      label: (p ? brief(p.title) + ' · ' : '') + brief(t.title) };
  });
  return { items, available, tip };
}

export function suggest(c: Context, budget: number) {
  if (!Number.isInteger(budget) || budget <= 0 || budget > DAY_MINUTES)
    return response('请给出一天内可用的分钟数。');
  const { items, tip } = choices(c, budget);
  const sources = items.slice(0, 3);
  const intro = `${c.today} ${clock(minuteNow(c))} · ${budget} 分钟。${tip}`;
  if (!sources.length) {
    const reasons = [c.projects.some(p => p.attentionPause) && '项目暂缓', c.projects.some(p => p.status === 'blocked') && '项目阻塞',
      c.tasks.some(t => !t.done && waiting(t)) && '任务在等待'].filter(Boolean);
    const empty = /能做完|能完成/.test(c.question) ? '没有明确估时能放进当前时段的任务。' : '现在没有可开始的任务。';
    return response([intro, empty + (reasons.length ? reasons.join('、') + '。' : '请核对排期和未完成任务。'),
      calendarScope(c)].join('\n'));
  }
  return answerList(intro + (sources.length > 1 ? '任选一项。' : ''), sources, calendarScope(c));
}
