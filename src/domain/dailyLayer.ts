import { deliverableTouched } from './deliverables';
import type { TodayStats } from './telemetry';
import { DELIVERABLE_STATUS_LABEL, type DayGrade, type FocusSession, type Project } from './types';
import { isoDateOfTs, shiftIso } from '../utils/date';

/**
 * 界面和导出卡共用同一份项目分钟、目标刻度和四项统计。
 * stats 是那一天的统计（过去的日子按那天的记录算）；grade 今天是实时评级，过去取日结，没有日结为 null。
 */
export function dailyLayer(
  stats: TodayStats,
  projects: Project[],
  goalHours: number,
  day: { sessions: FocusSession[]; grade: DayGrade | null; today: boolean },
) {
  const date = stats.todayDate;
  // 过去的日子按那天日结里的目标画，之后改了每日目标也不变
  const goalMinutes = !day.today && day.grade ? day.grade.goalMinutes : Math.max(60, Math.round(goalHours * 60));
  const scale = Math.max(stats.focusMinutes, goalMinutes);
  const strata = stats.strata.filter((s) => s.minutes > 0).map((s) => ({ ...s, width: s.minutes / scale }));
  const touched = new Set([...strata, ...stats.completedToday].map((s) => s.projectId));
  // 这天换过状态、勾过验收条件或改过的交付物；状态取到这天为止的最后一条记录
  const changed = projects.flatMap((p) => {
    const updated = p.deliverables.filter((d) => deliverableTouched(d, date, date)).map((d) => {
      const upTo = d.statusHistory.filter((h) => h.date <= date);
      return { ...d, status: upTo.length ? upTo[upTo.length - 1].status : d.status };
    });
    if (updated.length) touched.add(p.id);
    return updated;
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const projectCount = projects.filter((p) => touched.has(p.id)).length;

  const before = shiftIso(date, -7);
  const average = Math.round(day.sessions
    .filter((s) => { const d = isoDateOfTs(s.endedAt); return d >= before && d < date; })
    .reduce((sum, s) => sum + s.durationMinutes, 0) / 7);
  const diff = stats.focusMinutes - average;
  const compare = !stats.focusMinutes ? ''
    : !average ? `专注 ${stats.focusMinutes} 分钟`
    : Math.abs(diff) < 10 ? '专注和前 7 天平均差不多'
    : `专注比前 7 天平均${diff > 0 ? '多' : '少'} ${Math.abs(diff)} 分钟`;
  const did = [projectCount && `推进了 ${projectCount} 个项目`, stats.doneCount && `完成 ${stats.doneCount} 项`].filter(Boolean).join('、');
  const summary = [did, compare].filter(Boolean).join('；') || `${day.today ? '今天' : '这天'}没有记录投入或成果`;

  const metrics = [
    { label: '专注', value: `${stats.focusMinutes} 分钟`, detail: stats.manualMinutes ? `含补记 ${stats.manualMinutes} 分钟` : '' },
    { label: '完成', value: `${stats.doneCount} 项`, detail: '' },
    { label: '推进的项目', value: `${projectCount} 个`, detail: '' },
    // 过去的日子只记到日期，分不出先后，不说「最近」
    { label: '交付变化', value: `${changed.length} 项`, detail: !changed.length ? ''
      : day.today ? `最近更新「${changed[0].title}」· ${DELIVERABLE_STATUS_LABEL[changed[0].status]}`
      : `「${changed[0].title}」· ${DELIVERABLE_STATUS_LABEL[changed[0].status]}${changed.length > 1 ? `，还有 ${changed.length - 1} 项` : ''}` },
  ];
  return { date, today: day.today, grade: day.grade, goalMinutes, strata, summary, metrics };
}
