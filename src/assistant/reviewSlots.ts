import { namedProjects } from '../domain/assistant/context';
import { gaps, slots } from '../domain/assistant/planning';
import { resolveScope, type Scope } from '../domain/assistant/scope';
import { toHHMM, toMinutes } from '../domain/calendar';
import { currentDeliverables } from '../domain/delivery';
import { buildTask, uid } from '../domain/taskPatch';
import type { Deliverable, SandglassSnapshot, Task } from '../domain/types';
import { shiftIso, todayIso } from '../utils/date';

type Data = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'notes' | 'focusSessions'>;
type Candidate = { projectId: string; project: string; card: Deliverable };
type Time = { date: string; start: string };
export type ReviewSlot = Candidate & Time & { selected: boolean; taskId: string };
const minutes = 30;
export const slotEnd = (start: string) => start ? toHHMM(toMinutes(start) + minutes) : '';

function pending(data: Data, scope: Scope) {
  const view = resolveScope(data, scope);
  return view.projects.filter(p => p.status !== 'done').flatMap(p =>
    currentDeliverables(p, { statuses: ['review'] }).map(card => ({ projectId: p.id, project: p.title, card })))
    .sort((a, b) => (a.card.targetDate || '9999').localeCompare(b.card.targetDate || '9999'));
}

// 日历只在本机扣除忙时，不把其他项目或日程内容装进草案、提示词。
function freeTimes(tasks: Task[], reserved: Time[], now: Date) {
  const times: Time[] = [];
  for (let i = 0; i < 7 && times.length < 2; i++) {
    const date = shiftIso(todayIso(now), i);
    const busy = slots(tasks, date).map(({ start, end }) => ({ start, end }));
    for (const r of reserved) if (r.date === date && r.start) {
      const start = toMinutes(r.start);
      busy.push({ start, end: start + minutes });
    }
    busy.sort((a, b) => a.start - b.start);
    const earliest = i ? 0 : now.getHours() * 60 + now.getMinutes() + 1;
    for (const [from, to] of [[540, 720], [840, 1080]]) {
      for (const gap of gaps(busy, Math.max(from, earliest), to)) {
        for (let start = Math.ceil(gap.start / 15) * 15; start + minutes <= gap.end; start += minutes) {
          times.push({ date, start: toHHMM(start) });
          if (times.length === 2) return times;
        }
      }
    }
  }
  return times;
}

export function proposeReviews(data: Data, scope: Scope, question = '', now = new Date()) {
  const mentioned = namedProjects(data.projects, question);
  const cards = pending(data, scope).filter(r => !mentioned.length || mentioned.some(p => p.id === r.projectId));
  const times = cards.length ? freeTimes(data.tasks, [], now) : [];
  const rows: ReviewSlot[] = times.map((time, i) => ({ ...time, ...(cards[i] ?? cards[0]),
    selected: i < cards.length, taskId: uid('task') }));
  return { count: cards.length, rows };
}

function current(data: Data, scope: Scope, row: ReviewSlot) {
  return pending(data, scope).find(r => r.projectId === row.projectId && r.card.id === row.card.id);
}

function unavailable(tasks: Task[], row: ReviewSlot, others: ReviewSlot[], now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || shiftIso(row.date, 0) !== row.date ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.start) || toMinutes(row.start) + minutes >= 1440 ||
      !(new Date(row.date + 'T' + row.start) > now)) return '请选能留出 30 分钟的未来时段';
  const start = toMinutes(row.start);
  if (others.some(r => r.date === row.date && Math.abs(toMinutes(r.start) - start) < minutes) ||
      slots(tasks, row.date).some(s => s.start < start + minutes && s.end > start)) return '与已排时段重叠';
}

export function reviewIssue(data: Data, scope: Scope, rows: ReviewSlot[], row: ReviewSlot, now = new Date()) {
  const live = current(data, scope, row);
  if (!live) return '已不在当前待验收范围，请取消勾选';
  if (live.card !== row.card || live.project !== row.project) return '交付物或项目有变化';
  if (data.tasks.some(t => t.id === row.taskId)) return '这项安排已经写入';
  const others = rows.filter(r => r !== row && r.selected);
  if (others.some(r => r.card === row.card)) return '同一交付物只选一个时段';
  return unavailable(data.tasks, row, others, now);
}

export function refreshReview(data: Data, scope: Scope, rows: ReviewSlot[], row: ReviewSlot, now = new Date()) {
  const live = current(data, scope, row);
  if (!live) throw new Error('已不在当前待验收范围，请取消勾选');
  const others = rows.filter(r => r !== row && r.selected);
  const time = unavailable(data.tasks, row, others, now) ? freeTimes(data.tasks, others, now)[0] : row;
  if (!time) throw new Error('未来 7 天没有空档，请手动指定日期和时间');
  return rows.map(r => r === row ? { ...row, ...time, ...live } : r);
}

export function applyReviews(data: Data, scope: Scope, rows: ReviewSlot[], now = new Date()) {
  const chosen = rows.filter(r => r.selected);
  if (!chosen.length) throw new Error('请先选择时段');
  const tasks = chosen.map(row => {
    const issue = reviewIssue(data, scope, rows, row, now);
    if (issue) throw new Error(issue);
    return buildTask({ title: '验收 · ' + row.card.title, projectId: row.projectId, milestoneId: row.card.milestoneId,
      deliverableId: row.card.id, scheduledDate: row.date, scheduledStart: row.start, scheduledEnd: slotEnd(row.start),
      estimatedMinutes: minutes }, row.taskId, +now);
  });
  return { tasks: [...tasks, ...data.tasks] };
}
