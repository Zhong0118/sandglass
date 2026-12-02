import { useEffect, useMemo, useState } from 'react';
import { computeTodayStats, runningFocusMinutes, type TodayStats } from '../domain/telemetry';
import { timerElapsedMs } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { todayIso } from '../utils/date';

/**
 * 今日统计（S8）：各处「今日专注」、完成数、投入分层和评级都从这里拿，正在计时的这一轮按整分钟算进去。
 * 计时中只在跨过整分钟时刷新一次，不随秒重渲染。
 */
export function useTodayStats(): TodayStats {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const sessions = useSandglassStore((s) => s.focusSessions);
  const goal = useSandglassStore((s) => s.settings.dailyGoalHours);
  const timer = useSandglassStore((s) => s.timer);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!timer.running) return;
    let id = 0;
    const schedule = () => {
      const wait = 60_000 - (timerElapsedMs(timer) % 60_000) + 20;
      id = window.setTimeout(() => {
        setTick((n) => n + 1);
        schedule();
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(id);
  }, [timer]);

  const minute = runningFocusMinutes(timer);
  const today = todayIso();
  return useMemo(
    () => computeTodayStats(tasks, projects, sessions, goal, new Date(), timer),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 跨过整分钟或跨天时需要重新计算
    [tasks, projects, sessions, goal, timer, minute, today],
  );
}
