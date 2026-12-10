import { DELIVERABLE_STATUS_LABEL, type DayGrade, type DeliverableStatus, type GradeLetter, type Project, type Task, type TaskPriority } from './types';
import { formatHoursShort } from '../utils/date';

/*
 * 推进评级（F22）：投入 40% + 完成 35% + 推进 25%，每项 0–1 封顶。
 * 今天没排任务时「完成」不算，比重分给另外两项；什么都没有就是休息，不评级。
 * 当天的结果每次保存时记成一条日结（dayGrades），过去的日子只读日结。
 */

const PRIORITY_WEIGHT: Record<TaskPriority, number> = { high: 2, medium: 1, low: 0.5 };
/** 交付物往前走一步：名次变大。返工和推进中同级，从待验收退回返工不算 */
const STATUS_RANK: Record<DeliverableStatus, number> = { not_started: 0, in_progress: 1, rework: 1, review: 2, delivered: 3 };
const WEIGHTS = { effort: 0.4, completion: 0.35, progress: 0.25 };
/** 「完成」的分母至少按 3 件中优先级算：排 1 件做 1 件拿不满 */
const MIN_PLANNED_WEIGHT = 3;

export const GRADE_THRESHOLDS = 'S ≥ 85 · A ≥ 65 · B ≥ 40 · 其余 C';

const letterOf = (score: number): GradeLetter => (score >= 85 ? 'S' : score >= 65 ? 'A' : score >= 40 ? 'B' : 'C');
const weightOf = (tasks: Task[]) => tasks.reduce((sum, t) => sum + PRIORITY_WEIGHT[t.priority], 0);

/** 今天推进了什么：交付物往前走、勾掉验收条件、完成主推任务都是一整格；只完成了阶段里的任务算半格 */
function progressOf(date: string, done: Task[], projects: Project[]): Pick<DayGrade, 'progress' | 'progressNote'> {
  for (const p of projects) {
    for (const d of p.deliverables) {
      const moved = d.statusHistory.find((h, i) => i > 0 && h.date === date && STATUS_RANK[h.status] > STATUS_RANK[d.statusHistory[i - 1].status]);
      if (moved) return { progress: 1, progressNote: moved.status === 'delivered' ? `交付「${d.title}」已交付` : `交付「${d.title}」进入${DELIVERABLE_STATUS_LABEL[moved.status]}` };
    }
  }
  for (const p of projects) {
    for (const d of p.deliverables) {
      const checked = d.criteria.find((c) => c.checkedOn === date);
      if (checked) return { progress: 1, progressNote: `勾掉验收条件「${checked.title}」` };
    }
  }
  const focus = done.find((t) => t.isFocus);
  if (focus) return { progress: 1, progressNote: `完成主推任务「${focus.title}」` };
  const phased = done.find((t) => t.milestoneId);
  if (phased) return { progress: 0.5, progressNote: `完成阶段任务「${phased.title}」` };
  return { progress: 0, progressNote: '' };
}

/** 一天的评级。done = 这天完成的项目任务，open = 这天要做还没完成的 */
export function gradeDay(input: {
  date: string;
  done: Task[];
  open: Task[];
  projects: Project[];
  focusMinutes: number;
  manualMinutes: number;
  goalMinutes: number;
}): DayGrade {
  const { date, done, open, projects, focusMinutes, manualMinutes, goalMinutes } = input;
  const planned = done.length + open.length;
  const doneWeight = weightOf(done);
  const plannedWeight = Math.max(MIN_PLANNED_WEIGHT, doneWeight + weightOf(open));
  const { progress, progressNote } = progressOf(date, done, projects);
  const effort = Math.min(1, focusMinutes / goalMinutes);
  const base = { date, focusMinutes, manualMinutes, goalMinutes, planned, done: done.length, plannedWeight, doneWeight, progress, progressNote };
  if (planned === 0 && focusMinutes === 0 && progress === 0) return { ...base, grade: null, score: 0 };
  const sum = planned > 0
    ? WEIGHTS.effort * effort + WEIGHTS.completion * (doneWeight / plannedWeight) + WEIGHTS.progress * progress
    : (WEIGHTS.effort * effort + WEIGHTS.progress * progress) / (WEIGHTS.effort + WEIGHTS.progress);
  const score = Math.round(sum * 100);
  return { ...base, grade: letterOf(score), score };
}

export interface GradeTerm {
  key: 'effort' | 'completion' | 'progress';
  label: string;
  /** 这一项占的比重（%）；不算时为 null */
  weight: number | null;
  /** 0–1，满格是这一项拿满 */
  value: number;
  text: string;
  detail: string;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** 拆解弹层、沙层卡、导出卡和日报共用的三行说明 */
export function gradeTerms(g: DayGrade): GradeTerm[] {
  const counted = g.planned > 0;
  const share = (w: number) => Math.round((counted ? w : w / (WEIGHTS.effort + WEIGHTS.progress)) * 100);
  const weighted = g.plannedWeight !== g.planned || g.doneWeight !== g.done;
  return [
    {
      key: 'effort',
      label: '投入',
      weight: share(WEIGHTS.effort),
      value: Math.min(1, g.focusMinutes / g.goalMinutes),
      text: `${formatHoursShort(g.focusMinutes)} / 每日目标 ${formatHoursShort(g.goalMinutes)}`,
      detail: g.manualMinutes > 0 ? `含补记 ${g.manualMinutes} 分钟` : '',
    },
    counted
      ? {
          key: 'completion',
          label: '完成',
          weight: share(WEIGHTS.completion),
          value: g.doneWeight / g.plannedWeight,
          text: `今天要做 ${g.planned} 项，完成 ${g.done} 项`,
          detail: weighted ? `按优先级折算 ${fmt(g.doneWeight)} / ${fmt(g.plannedWeight)}：高算 2 项、低算半项，不足 3 项按 3 项` : '',
        }
      : { key: 'completion', label: '完成', weight: null, value: 0, text: '今天没排任务，这项不算，比重分给另外两项', detail: '' },
    {
      key: 'progress',
      label: '推进',
      weight: share(WEIGHTS.progress),
      value: g.progress,
      text: g.progressNote || '还没有推进交付物、勾验收条件或完成主推任务',
      detail: '',
    },
  ];
}

/** 记日结：今天的那条换成最新的，过去的不动 */
export function withDayGrade(list: DayGrade[], today: DayGrade): DayGrade[] {
  const i = list.findIndex((g) => g.date === today.date);
  if (i === -1) return [...list, today];
  if (JSON.stringify(list[i]) === JSON.stringify(today)) return list;
  return list.map((g, j) => (j === i ? today : g));
}
