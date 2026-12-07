import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { computeProjectHealth, computeProjectProgress } from '../domain/telemetry';
import type { Project, Task } from '../domain/types';
import { computeWeeklyReport, weeklyReportMarkdown } from '../utils/weeklyReport';

const now = new Date(2026, 10, 26, 13, 42, 0);
const seed = createSeedSnapshot(now);
const base = seed.projects[0];
const baseTask = seed.tasks[0];

function project(over: Partial<Project> = {}): Project {
  return {
    ...base,
    id: 'p1',
    status: 'active',
    blockedReason: '',
    completedAt: null,
    milestones: [
      { id: 'm1', title: '调研', startDate: '2026-11-01', date: '2026-11-07', done: true, goal: '', summary: '' },
      { id: 'm2', title: '实现', startDate: '2026-11-08', date: '2026-11-20', done: false, goal: '', summary: '' },
      { id: 'm3', title: '交付', startDate: '2026-11-21', date: '2026-11-30', done: false, goal: '', summary: '' },
    ],
    ...over,
  };
}

function task(id: string, over: Partial<Task>): Task {
  return { ...baseTask, id, projectId: 'p1', milestoneId: 'm2', done: false, recurrence: 'none', ...over };
}

describe('按阶段计算项目进度', () => {
  const tasks = [
    task('a', { done: true }),
    task('b', { done: true }),
    task('c', {}),
    task('d', {}),
    // 重复任务不计入
    task('r', { recurrence: 'daily', done: true }),
    task('r2', { recurrence: 'weekly' }),
    // 其他阶段的任务不影响当前阶段比例
    task('x', { milestoneId: 'm3' }),
  ];

  it('已完成阶段 + 当前阶段任务比例，按阶段平均折算', () => {
    const p = computeProjectProgress(project(), tasks);
    // (1 + 2/4) / 3 = 50%
    expect(p.percent).toBe(50);
    expect(p.phaseIndex).toBe(2);
    expect(p.phaseCount).toBe(3);
    expect(p.label).toBe('阶段 2/3 · 任务 2/4');
  });

  it('没有阶段时按非重复任务算', () => {
    const p = computeProjectProgress(project({ milestones: [] }), tasks);
    expect(p.percent).toBe(Math.round((2 / 5) * 100));
    expect(p.label).toBe('任务 2/5');
  });

  it('已完成项目是 100%，全部阶段完成也显示清楚', () => {
    expect(computeProjectProgress(project({ status: 'done' }), tasks).percent).toBe(100);
    const allDone = project({ milestones: project().milestones.map((m) => ({ ...m, done: true })) });
    const p = computeProjectProgress(allDone, tasks);
    expect(p.percent).toBe(100);
    expect(p.label).toBe('3 个阶段全部完成');
  });

  it('只有「推进中」会被判为停滞，阻塞和规划中不会', () => {
    const old = now.getTime() - 10 * 86_400_000;
    const list = (['active', 'blocked', 'planned'] as const).map((status) =>
      project({ id: status, status, updatedAt: old, blockedReason: status === 'blocked' ? '等客户' : '' }),
    );
    const health = computeProjectHealth(list, [], [], now);
    expect(health.map((h) => h.stagnant)).toEqual([true, false, false]);
  });
});

describe('周报里的阻塞与完成', () => {
  it('阻塞项目即使本周没动静也写进周报，并带上原因', () => {
    const blocked = { ...seed.projects[0], status: 'blocked' as const, blockedReason: '等客户提供测试账号' };
    const report = computeWeeklyReport(
      { ...seed, projects: [blocked], tasks: [], focusSessions: [], notes: [], dailyReviews: [] },
      '2026-11-23',
      '2026-11-26',
    );
    const md = weeklyReportMarkdown(report);
    expect(md).toContain('**阻塞**：等客户提供测试账号');
  });
});
