import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { computeWeeklyReport, weekStartOf, weeklyReportMarkdown } from '../utils/weeklyReport';
import type { FocusSession, Task } from '../domain/types';

const ts = (iso: string, h = 10) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, h).getTime();
};

describe('周报', () => {
  it('周一是一周的开始（周日归上一周）', () => {
    expect(weekStartOf('2026-11-27')).toBe('2026-11-23'); // 周五
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23'); // 周日
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30'); // 周一
  });

  it('只统计本周内的专注与完成，并与上周对比', () => {
    const seed = createSeedSnapshot(new Date(2026, 10, 27, 12));
    const project = seed.projects[0];
    const session = (id: string, day: string, minutes: number): FocusSession => ({
      id,
      taskId: null,
      projectId: project.id,
      taskTitle: '',
      mode: 'pomodoro',
      durationMinutes: minutes,
      distractions: 0,
      distractionReasons: [],
      startedAt: ts(day) - minutes * 60_000,
      endedAt: ts(day),
    });
    const base = seed.tasks[0];
    const task = (id: string, day: string | null, due: string | null): Task => ({
      ...base,
      id,
      title: `任务 ${id}`,
      projectId: project.id,
      done: day !== null,
      completedAt: day ? ts(day) : null,
      dueDate: due,
    });
    const report = computeWeeklyReport(
      {
        projects: [project],
        tasks: [task('a', '2026-11-24', '2026-11-25'), task('b', '2026-11-26', '2026-11-25'), task('c', '2026-11-20', null)],
        focusSessions: [session('s1', '2026-11-24', 90), session('s2', '2026-11-29', 30), session('s3', '2026-11-18', 60)],
        notes: [],
        dailyReviews: [],
      },
      '2026-11-23',
      '2026-11-27',
    );
    expect(report.focusMinutes).toBe(120);
    expect(report.prevFocusMinutes).toBe(60);
    expect(report.completedCount).toBe(2);
    expect(report.onTimeRate).toBe(50);
    expect(report.activeDays).toBe(3); // 24、26、29
    expect(report.projects[0].minutes).toBe(120);

    const md = weeklyReportMarkdown(report);
    expect(md).toContain('# 周报 · 第 48 周（2026-11-23 ~ 2026-11-29）');
    expect(md).toContain('+1.0h');
    expect(md).not.toContain('任务 c');
  });

  it('示例数据能生成完整周报：项目、下周关注、复盘摘录且没有「。；」', () => {
    const seed = createSeedSnapshot(new Date(2026, 10, 27, 12));
    const report = computeWeeklyReport(seed, '2026-11-23', '2026-11-27');
    const md = weeklyReportMarkdown(report);
    expect(md).toContain('## 各项目进展');
    expect(md).toContain('## 下周关注');
    expect(md).not.toContain('。；');
  });
});
