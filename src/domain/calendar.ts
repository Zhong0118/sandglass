/**
 * 日历周 / 月视图用的纯函数：任务排在哪天、时段几点到几点、重叠的块怎么并排（F6）。
 */
import { phaseName } from './phase';
import { isArchived } from './projectStatus';
import type { Project, Task } from './types';

export const DAY_MINUTES = 24 * 60;
/** 拖动和改时长都按 15 分钟对齐 */
export const SNAP_MINUTES = 15;

export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
/** 24:00 存成 23:59，时间框不认 24:00 */
export const toHHMM = (minutes: number) => {
  const m = Math.min(minutes, DAY_MINUTES - 1);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** 最晚要留得下可保存的结束时间（23:59），包括一分钟的短时段。 */
export const clampSlotStart = (start: number, length: number) =>
  Math.max(0, Math.min(start, DAY_MINUTES - length, DAY_MINUTES - 2));

export const snapMinutes = (minutes: number) => Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;

/** 任务在日历上排在哪天：有排期看排期，没有就看截止日（和原来的「本周排期」一样） */
export const calendarDate = (t: Pick<Task, 'scheduledDate' | 'dueDate'>) => t.scheduledDate ?? t.dueDate;

/** 排期晚于截止日：卡片标「晚于截止」 */
export const scheduledAfterDue = (t: Pick<Task, 'done' | 'dueDate'>, date: string | null) =>
  !t.done && !!t.dueDate && !!date && date > t.dueDate;

/** 没有结束时间的，长度按「预估」，至少 15 分钟 */
export const plannedMinutes = (t: Pick<Task, 'estimatedMinutes'>) =>
  Math.max(SNAP_MINUTES, Math.ceil((t.estimatedMinutes || 45) / SNAP_MINUTES) * SNAP_MINUTES);

/** 任务的时段（从 0:00 算的分钟数）；没定时段返回 null */
export function taskSlot(t: Pick<Task, 'scheduledStart' | 'scheduledEnd' | 'estimatedMinutes'>): { start: number; end: number } | null {
  if (!t.scheduledStart) return null;
  const start = toMinutes(t.scheduledStart);
  const end = t.scheduledEnd ? toMinutes(t.scheduledEnd) : start + plannedMinutes(t);
  return { start, end: Math.min(DAY_MINUTES, end > start ? end : start + SNAP_MINUTES) };
}

/**
 * 同一天的时间块排版：互相重叠的一组并排，每块分到第几列、这一组共几列。
 * 不重叠的块各占整列宽。
 */
export function layoutDayBlocks(blocks: Array<{ id: string; start: number; end: number }>): Map<string, { col: number; cols: number }> {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = new Map<string, { col: number; cols: number }>();
  let group: Array<{ id: string; col: number }> = [];
  let colEnds: number[] = [];
  let groupEnd = -1;
  const flush = () => {
    for (const g of group) out.set(g.id, { col: g.col, cols: colEnds.length });
    group = [];
    colEnds = [];
  };
  for (const b of sorted) {
    if (b.start >= groupEnd) flush();
    let col = colEnds.findIndex((end) => end <= b.start);
    if (col === -1) col = colEnds.length;
    colEnds[col] = b.end;
    group.push({ id: b.id, col });
    groupEnd = Math.max(groupEnd, b.end);
  }
  flush();
  return out;
}

export interface DeadlineMark {
  key: string;
  projectId: string;
  label: string;
  /** 已过去还没完成：只有这种用红色 */
  overdue: boolean;
}

/** 月视图和当天面板里单独一行的截止：项目截止、阶段结束、交付物目标日（已完成的、已归档项目的不列） */
export function deadlineMarks(projects: Project[], today: string): Map<string, DeadlineMark[]> {
  const out = new Map<string, DeadlineMark[]>();
  const add = (date: string, mark: Omit<DeadlineMark, 'overdue'>) =>
    out.set(date, [...(out.get(date) ?? []), { ...mark, overdue: date < today }]);
  for (const p of projects) {
    if (isArchived(p)) continue;
    if (p.deadline) add(p.deadline, { key: p.id, projectId: p.id, label: `${p.title} 截止` });
    for (const m of p.milestones) if (!m.done) add(m.date, { key: m.id, projectId: p.id, label: `${phaseName(m.title)} 结束` });
    for (const d of p.deliverables) {
      if (d.status !== 'delivered' && d.targetDate) add(d.targetDate, { key: d.id, projectId: p.id, label: `「${d.title}」截止` });
    }
  }
  return out;
}
