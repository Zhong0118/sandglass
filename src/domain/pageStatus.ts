import { daysFromToday } from '../utils/date';
import type { Project } from './types';

/**
 * 页头左边的「位置和状态」（DESIGN.md「信息架构」页头规范）：说现在在哪、什么状态，不介绍功能。
 */

/** 项目页名称后面那段：「第 2 阶段，还剩 6 天」；阶段顺序和界面编号一致（存储时已排好）。名称单独放，窄窗口只截名称 */
export function projectHeaderStatus(project: Project, today: string): string {
  if (project.status === 'done') return '已归档';
  const phases = project.milestones;
  if (phases.length === 0) return '';
  const idx = phases.findIndex((ph) => !ph.done);
  if (idx < 0) return `${phases.length} 个阶段都已完成`;
  const current = phases[idx];
  if (!current.date) return `第 ${idx + 1} 阶段`;
  const left = daysFromToday(current.date, today);
  const when = left > 0 ? `还剩 ${left} 天` : left === 0 ? '今天到期' : `超期 ${-left} 天`;
  return `第 ${idx + 1} 阶段，${when}`;
}

/** 时间轴：「11-21 → 12-18」；跨年时写全 */
export function dateRangeLabel(start: string, end: string): string {
  return start.slice(0, 4) === end.slice(0, 4) ? `${start.slice(5)} → ${end.slice(5)}` : `${start} → ${end}`;
}
