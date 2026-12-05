import type { TodayStats } from './telemetry';
import { DELIVERABLE_STATUS_LABEL, type Project } from './types';
import { isoDateOfTs } from '../utils/date';

/** 界面和导出卡共用同一份项目分钟、目标刻度和四项统计。 */
export function dailyLayer(stats: TodayStats, projects: Project[], goalHours: number) {
  const goalMinutes = Math.max(60, Math.round(goalHours * 60));
  const scale = Math.max(stats.focusMinutes, goalMinutes);
  const strata = stats.strata.filter((s) => s.minutes > 0).map((s) => ({ ...s, width: s.minutes / scale }));
  const touched = new Set([...strata, ...stats.completedToday].map((s) => s.projectId));
  const changed = projects.flatMap((p) => {
    const updated = p.deliverables.filter((d) => isoDateOfTs(d.updatedAt) === stats.todayDate);
    if (updated.length) touched.add(p.id);
    return updated;
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const projectCount = projects.filter((p) => touched.has(p.id)).length;
  const top = strata[0];
  const summary = top ? `今天投入最多的是「${top.label}」，共 ${top.minutes} 分钟。`
    : stats.doneCount ? `今天完成了 ${stats.doneCount} 项任务。`
    : changed.length ? `今天更新了 ${changed.length} 项交付物。` : '今天还没有记录投入或成果。';
  const metrics = [
    { label: '专注', value: `${stats.focusMinutes} 分钟`, detail: stats.manualMinutes ? `含补记 ${stats.manualMinutes} 分钟` : '' },
    { label: '完成', value: `${stats.doneCount} 项`, detail: '' },
    { label: '推进的项目', value: `${projectCount} 个`, detail: '' },
    { label: '交付变化', value: `${changed.length} 项`, detail: changed.length ? `最近更新「${changed[0].title}」· ${DELIVERABLE_STATUS_LABEL[changed[0].status]}` : '' },
  ];
  return { date: stats.todayDate, grade: stats.grade, goalMinutes, strata, summary, metrics };
}
