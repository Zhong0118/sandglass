import type { FocusSession } from './types';
import { isoDateOfTs, parseIsoDate, shiftIso } from '../utils/date';

export type FocusBasis = 'ended' | 'elapsed';

// 用累计秒数之差拆分，避免午夜或整点两侧分别四舍五入，多算或少算一秒。
export function focusSecondsIn(f: FocusSession, from: number, to: number) {
  const span = f.endedAt - f.startedAt;
  if (span <= 0 || f.endedAt <= from || f.startedAt >= to || from >= to) return 0;
  const seconds = (time: number) => Math.round((time - f.startedAt) * f.durationMinutes * 60 / span);
  return seconds(Math.min(to, f.endedAt)) - seconds(Math.max(from, f.startedAt));
}

/** sessions 已由入口限定范围。结束日用于复盘，实际时段用于时间分布。 */
export function focusFacts(sessions: FocusSession[], dates: string[], basis: FocusBasis) {
  const days = new Map(dates.map(date => [date, 0]));
  const intervals = basis === 'elapsed' ? [...days.keys()].map(date => ({
    date, start: +parseIsoDate(date), end: +parseIsoDate(shiftIso(date, 1)),
  })) : [];
  const projects = new Map<string | null, number>();
  const sessionIds: string[] = [];
  let totalSeconds = 0, manualSeconds = 0;
  for (const f of sessions) {
    if (!(f.durationMinutes > 0)) continue;
    let seconds = 0;
    if (basis === 'ended') {
      const date = isoDateOfTs(f.endedAt);
      if (!days.has(date)) continue;
      seconds = f.durationMinutes * 60;
      days.set(date, days.get(date)! + seconds);
    } else {
      for (const { date, start, end } of intervals) {
        const part = focusSecondsIn(f, start, end);
        if (!part) continue;
        days.set(date, days.get(date)! + part);
        seconds += part;
      }
    }
    if (!seconds) continue;
    totalSeconds += seconds;
    if (f.source === 'manual') manualSeconds += seconds;
    projects.set(f.projectId, (projects.get(f.projectId) ?? 0) + seconds);
    sessionIds.push(f.id);
  }
  return {
    basis, totalSeconds, manualSeconds, sessionIds,
    daily: [...days].map(([date, seconds]) => ({ date, seconds })),
    byProject: [...projects].map(([projectId, seconds]) => ({ projectId, seconds })).sort((a,b) => b.seconds - a.seconds),
  };
}
