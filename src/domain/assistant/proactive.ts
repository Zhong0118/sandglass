import { isoDateOfTs, todayIso } from '../../utils/date';
import { computeAttention, type AttentionKind } from '../attention';
import { reviewWritten } from '../dailyReview';
import { inRemindWindow } from '../dueItems';
import type { PendingDelivery } from '../intake';
import { endDayPending, isOverdue, liveTasks, needsFollowUp } from '../projectStatus';
import { computeProjectHealth } from '../telemetry';
import type { SandglassSnapshot } from '../types';

export const proactiveTitles = {
  startDay: '开工建议', followUp: '跟进提醒', afterFocus: '专注结束汇总', endDay: '收工建议',
};
export type ProactiveKind = keyof typeof proactiveTitles;
export type ProactivePrefs = { enabled: boolean } & Record<ProactiveKind, boolean>;
export const defaultProactivePrefs: ProactivePrefs = {
  enabled: false, startDay: true, followUp: true, afterFocus: true, endDay: true,
};
export type ProactiveSuggestion = {
  kind: ProactiveKind;
  date: string;
  fingerprint: string;
  title: string;
  summary: string;
  count: number;
  actionLabel: string;
  action: { type: 'assistant'; question: string } | { type: 'today' } | { type: 'review'; date: string } | { type: 'due' };
};

type Data = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'notes' | 'settings' | 'dueItems' | 'dailyReviews' | 'focusSessions'> &
  { pendingDeliveries: PendingDelivery[] };

const labels: Record<AttentionKind, string> = {
  rework: '需返工', phase_overdue: '阶段超期', deliverable_overdue: '交付逾期', blocked: '阻塞',
  deliverable_due: '交付临期', review: '待验收', task_review: '待核验', pending: '待确认',
  revisit: '待回看', stale: '久未推进',
};

// 标识只取来源、ID 和状态。持久化稍后汇总时也不需要保存标题、原文或请求内容。
function digest(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

type Item = { id: string; label: string; due?: boolean; start?: boolean; follow?: boolean };

export function proactiveItems(data: Data, now: Date): Item[] {
  const date = todayIso(now);
  const tasks = liveTasks(data.tasks, data.projects);
  const health = computeProjectHealth(data.projects, tasks, data.focusSessions, now);
  const items: Item[] = [];
  const reviews = new Set<string>();
  const pending = new Set(data.pendingDeliveries.map(r => JSON.stringify([r.projectId, r.id])));
  for (const { health: { project }, reasons } of computeAttention(health, tasks, date, data.settings.deliverableLookaheadDays)) {
    for (const r of reasons) {
      // 同一张卡片已经待确认时，不再另算临期或待验收。
      if (r.deliverableId && pending.has(JSON.stringify([project.id, r.deliverableId]))) continue;
      if (r.taskId) reviews.add(r.taskId);
      const follow = r.kind === 'revisit';
      const id = digest(JSON.stringify([r.kind, project.id, r.taskId, r.deliverableId, r.milestoneId, follow && project.attentionPause?.reviewDate]));
      items.push({ id, label: labels[r.kind], start: true, follow });
    }
  }
  for (const task of tasks) {
    if (task.done) continue;
    // 首页从次日算超期，轻提醒在约定跟进的当天就提示。
    if (task.waitingFor && (task.followUpDate === date || needsFollowUp(task.followUpDate, date))) {
      items.push({ id: digest('follow:' + task.id + ':' + task.followUpDate), label: '待跟进', follow: true });
    }
    if (reviews.has(task.id)) continue;
    if (task.boardStatus === 'review') items.push({ id: digest('review:' + task.id), label: '待核验', start: true });
    else if (isOverdue(task, date)) items.push({ id: digest('late:' + task.id), label: '任务逾期', start: true });
  }
  for (const item of data.dueItems) {
    if (!inRemindWindow(item, date)) continue;
    const label = item.dueDate === date ? '今天到期' : item.dueDate < date ? '已过期' : '临期';
    items.push({ id: digest(label + ':' + item.id + ':' + item.dueDate), label, due: true, start: item.dueDate === date });
  }
  for (const request of data.pendingDeliveries) {
    items.push({ id: digest('pending:' + request.pendingId), label: '待确认', start: true });
  }
  for (const note of data.notes) {
    if (!note.private && note.purpose === 'handoff') items.push({ id: digest('handoff:' + note.id), label: '外部交接' });
  }
  return items;
}

const morning = 6 * 60, evening = 17 * 60 + 30, morningEnd = 18 * 60, eveningEnd = 23 * 60 + 30;

export function nextProactiveCheck(now: Date, snoozes: number[]) {
  const boundaries = [morning, evening, morningEnd, eveningEnd, 24 * 60].map(m => new Date(now).setHours(0, m, 0, 0));
  return Math.min(...[...boundaries, ...snoozes].filter(t => t > +now));
}

function combined(kind: ProactiveKind, date: string, items: Item[]): ProactiveSuggestion {
  const groups = new Map<string, number>();
  for (const item of items) groups.set(item.label, (groups.get(item.label) ?? 0) + 1);
  const details = Array.from(groups, ([label, n]) => n + ' 项' + label);
  const prefix = kind === 'afterFocus' ? '专注期间新增' : kind === 'followUp' ? '今天需跟进或回看' : '今天需关注';
  const due = items.every(item => item.due);
  return {
    kind, date, title: proactiveTitles[kind], count: items.length,
    fingerprint: digest(items.map(item => item.id).sort().join(',')),
    summary: prefix + ' ' + items.length + ' 项 · ' + details.slice(0, 3).join('、') + (details.length > 3 ? '等' : ''),
    actionLabel: due ? '查看到期事项' : '去看看', action: { type: due ? 'due' : 'today' },
  };
}

export function proactiveSuggestions(data: Data, now: Date, prefs: ProactivePrefs, focusIds: string[]): ProactiveSuggestion[] {
  if (!prefs.enabled) return [];
  const date = todayIso(now);
  const minute = now.getHours() * 60 + now.getMinutes();
  const start = prefs.startDay && now.getDay() >= 1 && now.getDay() <= 5 && minute >= morning && minute < morningEnd;
  const items = start || prefs.followUp || focusIds.length ? proactiveItems(data, now) : [];
  const suggestions: ProactiveSuggestion[] = [];
  const delta = new Set(focusIds);
  const added = items.filter(item => delta.has(item.id));
  if (prefs.afterFocus && added.length) suggestions.push(combined('afterFocus', date, added));
  if (prefs.endDay && minute >= evening && minute < eveningEnd && !reviewWritten(data.dailyReviews.find(r => r.date === date))) {
    const minutes = data.focusSessions.reduce((n, s) => n + (isoDateOfTs(s.endedAt) === date ? s.durationMinutes : 0), 0);
    const done = data.tasks.filter(t => t.done && t.completedAt !== null && isoDateOfTs(t.completedAt) === date).length;
    const pending = endDayPending(data.tasks, data.projects, date).length;
    const progress = [minutes && '已专注 ' + minutes + ' 分钟', done && '完成 ' + done + ' 项', pending && pending + ' 项待收尾'].filter(Boolean);
    if (progress.length) suggestions.push({
      kind: 'endDay', date, title: proactiveTitles.endDay, count: done + pending || 1,
      fingerprint: digest(date + ':' + progress.join(',')), summary: '今天' + progress.join('，') + '，顺手写个复盘？',
      actionLabel: '查看复盘', action: { type: 'review', date },
    });
  }
  const follow = items.filter(item => item.follow);
  if (prefs.followUp && follow.length) suggestions.push(combined('followUp', date, follow));
  const work = items.filter(item => item.start);
  if (start && work.length) suggestions.push(combined('startDay', date, work));
  return suggestions;
}
