import { describe, expect, it } from 'vitest';
import { writeDeliverable } from '../domain/deliverables';
import { runAgentRead } from '../domain/agentApi';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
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

  describe('回看已结束的一周', () => {
    const today = '2026-12-01';
    const weekStart = '2026-11-16';
    const seed = createSeedSnapshot(new Date(ts(today)));
    const project = seed.projects[0];
    const task = { ...seed.tasks[0], createdAt: ts('2026-11-18'), dueDate: '2026-11-20' };
    const input = { projects: [project], tasks: [], focusSessions: [], notes: [], dailyReviews: [] };

    it('周末之后创建的逾期任务只出现在当周周报', () => {
      const late = { ...task, createdAt: ts('2026-11-30') };
      const data = { ...input, tasks: [late] };
      expect(computeWeeklyReport(data, '2026-11-30', today).overdueTasks).toEqual([late]);
      expect(computeWeeklyReport(data, weekStart, today).overdueTasks).toEqual([]);
    });

    it('周末仍逾期的任务会保留，即使任务后来完成、项目后来归档', () => {
      const tasks = [
        { ...task, id: 'later', done: true, completedAt: ts('2026-11-25') },
        { ...task, id: 'earlier', done: true, completedAt: ts('2026-11-21') },
      ];
      const archived = { ...project, status: 'done' as const, completedAt: ts('2026-11-26') };
      const report = computeWeeklyReport({ ...input, projects: [archived], tasks }, weekStart, today);
      expect(report.overdueTasks.map((t) => t.id)).toEqual(['later']);
      expect(weeklyReportMarkdown(report)).not.toContain('项目已完成');
    });

    it('交付物只显示周末已知的状态，并按周末判断逾期', () => {
      const draft = { ...project.deliverables[1], title: '初稿', updatedAt: ts('2026-11-19'), targetDate: '2026-11-20' };
      const next = { ...draft, id: 'next', title: '定稿', targetDate: '2026-11-27' };
      const later = { ...project.deliverables[0], title: '附件', updatedAt: ts('2026-11-26'), targetDate: next.targetDate };
      const unknown = { ...next, id: 'unknown', updatedAt: ts('2026-11-23', 0) };
      const report = computeWeeklyReport({
        ...input, projects: [{ ...project, deliverables: [draft, next, later, unknown] }],
      }, weekStart, today);
      const lines = weeklyReportMarkdown(report).split('\n');
      expect.soft(report.upcomingDeliverables.map(({ deliverable }) => deliverable.id)).toEqual([draft.id, next.id]);
      expect.soft(lines.find((l) => l.startsWith('- 交付物「附件」'))).toBeUndefined();
      expect.soft(lines.find((l) => l.startsWith('- 11-20 交付「初稿」'))).toContain('（已逾期）');
      expect.soft(lines.find((l) => l.startsWith('- 11-27 交付「定稿」'))).not.toContain('（已逾期）');
    });

    it('阶段只统计周末已有任务和完成数，完成时间未知时只显示任务进度', () => {
      const phase = { ...project.milestones[0], title: '校对', startDate: weekStart, date: '2026-11-22', done: true };
      const base = { ...task, milestoneId: phase.id };
      const tasks = [
        { ...base, id: 'earlier', done: true, completedAt: ts('2026-11-21') },
        { ...base, id: 'later', done: true, completedAt: ts('2026-11-23', 0) },
        { ...base, id: 'new', createdAt: ts('2026-11-23', 0) },
      ];
      const report = computeWeeklyReport({ ...input, projects: [{ ...project, milestones: [phase] }], tasks }, weekStart, today);
      expect.soft(report.projects[0].phases[0]).toMatchObject({ done: null, doneTasks: 1, totalTasks: 2 });
      expect.soft(weeklyReportMarkdown(report).split('\n')).toContain('- **阶段1 · 校对**（任务 1/2）');
    });
  });
});

it('周日交付的无日期报告周一补件或重新打开，上周仍按周日状态列出', () => {
  const seed = createSeedSnapshot();
  const p = { ...seed.projects[0], milestones: [], deliverables: [] };
  const sunday = writeDeliverable(p, [], 'card', { title: '审稿', status: 'delivered' }, ts('2026-11-29')).project;
  const monday = writeDeliverable(sunday, [], 'card', { materials: [{ kind: 'link', name: '附件', value: 'https://example.test' }], outcomeNote: '周一才签字' }, ts('2026-11-30')).project;
  const reopened = writeDeliverable(monday, [], 'card', { status: 'review' }, ts('2026-11-30', 13)).project;
  for (const project of [monday, reopened]) {
    const report = computeWeeklyReport({ projects: [project], tasks: [], focusSessions: [], notes: [], dailyReviews: [] }, '2026-11-23', '2026-12-01');
    expect(report.projects[0]?.deliverables).toMatchObject([{ id: 'card', status: 'delivered', outcomeNote: '' }]);
  }
  const old = { ...monday, deliverables: monday.deliverables.map(d => ({ ...d, statusHistory: [], reportHistory: undefined })) };
  expect(computeWeeklyReport({ ...seed, tasks: [], focusSessions: [], notes: [], projects: [old] }, '2026-11-23', '2026-12-01').projects).toEqual([]);
});

it('周日的成果说明、目标日和下周关注不随周一补件改期而变', () => {
  const seed = createSeedSnapshot();
  const p = { ...seed.projects[0], milestones: [], deliverables: [] };
  const data = { projects: [p], tasks: [], notes: [], dailyReviews: [], focusSessions: [] };
  const sunday = writeDeliverable(p, [], 'report', { title: '验收报告', status: 'review',
    targetDate: '2026-12-02', outcomeNote: '三组数据已核对' }, ts('2026-11-29')).project;
  const monday = writeDeliverable(sunday, [], 'report', { materials: [
    { kind: 'link', name: '附件', value: 'https://example.test/report' },
  ] }, ts('2026-11-30')).project;
  const postponed = writeDeliverable(monday, [], 'report', { targetDate: '2027-01-05' }, ts('2026-11-30', 11)).project;
  const revised = writeDeliverable(postponed, [], 'report', { outcomeNote: '本周补验' }, ts('2026-11-30', 12)).project;
  for (const project of [sunday, monday, postponed, revised]) {
    const reloaded = normalizeSnapshot(JSON.parse(JSON.stringify({ ...data, projects: [project] })));
    const report = computeWeeklyReport(reloaded, '2026-11-23', '2026-12-01');
    expect.soft(report.projects[0]?.deliverables).toMatchObject([{ targetDate: '2026-12-02', outcomeNote: '三组数据已核对', status: 'review' }]);
    expect.soft(report.upcomingDeliverables.map(x => x.deliverable.targetDate)).toEqual(['2026-12-02']);
  }
  expect(revised.deliverables[0]).toMatchObject({ targetDate: '2027-01-05', outcomeNote: '本周补验' });
  const current = computeWeeklyReport({ ...data, projects: [revised] }, '2026-11-30', '2026-12-01');
  expect(current.projects[0]?.deliverables[0]).toMatchObject({ targetDate: '2027-01-05', outcomeNote: '本周补验' });
});

it('没有字段历史的旧卡只从最后一次已知写入日起保留日期和说明', () => {
  const seed = createSeedSnapshot();
  const p = seed.projects[0];
  const legacy = { ...p.deliverables[0], status: 'review' as const, statusHistory: [{ status: 'review' as const, date: '2026-11-22' }],
    targetDate: '2026-12-02', outcomeNote: '周日核对', updatedAt: ts('2026-11-29') };
  const updated = writeDeliverable({ ...p, deliverables: [legacy] }, [], legacy.id,
    { targetDate: '2027-01-05', outcomeNote: '周一改写' }, ts('2026-11-30')).project;
  const input = { projects: [updated], tasks: [], notes: [], dailyReviews: [], focusSessions: [] };
  const known = computeWeeklyReport(input, '2026-11-23', '2026-12-01');
  expect.soft(known.upcomingDeliverables.map(x => x.deliverable.targetDate)).toEqual(['2026-12-02']);
  expect.soft(known.projects[0]?.deliverables[0]?.outcomeNote).toBe('周日核对');
  const unknown = computeWeeklyReport(input, '2026-11-16', '2026-12-01');
  expect(unknown.projects[0]?.deliverables[0]).toMatchObject({ targetDate: null, outcomeNote: '', status: 'review' });
  expect(unknown.upcomingDeliverables).toHaveLength(0);
  const noStatusHistory = { ...legacy, statusHistory: [] };
  const changed = writeDeliverable({ ...p, deliverables: [noStatusHistory] }, [], legacy.id, { status: 'delivered' }, ts('2026-11-30')).project;
  expect(computeWeeklyReport({ ...input, projects: [changed] }, '2026-11-23', '2026-12-01').upcomingDeliverables[0]?.deliverable)
    .toMatchObject({ status: 'review', targetDate: '2026-12-02' });
});

it('周一改名后，重载的上周周报两处都用初稿，本周用终稿', () => {
  const seed = createSeedSnapshot();
  const sunday = writeDeliverable({ ...seed.projects[0], deliverables: [] }, [], 'paper', {
    title: '论文初稿', status: 'review', targetDate: '2026-12-02', outcomeNote: '初稿三组数据已核对',
  }, ts('2026-11-29')).project;
  const monday = writeDeliverable(sunday, [], 'paper', { title: '论文终稿' }, ts('2026-11-30')).project;
  const reloaded = normalizeSnapshot(JSON.parse(JSON.stringify({ ...seed, projects: [monday] })));
  const report = (week: string) => weeklyReportMarkdown(computeWeeklyReport(reloaded, week, '2026-11-30'));
  for (const [week, name] of [['2026-11-23', '论文初稿'], ['2026-11-30', '论文终稿']]) {
    const md = report(week);
    const agent = runAgentRead(reloaded, 'get_report', { kind: 'week', week_start: week }, new Date(ts('2026-11-30')));
    expect(agent).toMatchObject({ markdown: md });
    expect.soft(md).toContain(`交付物「${name}」— 待验收 · 目标 12-02：初稿三组数据已核对`);
    expect.soft(md).toContain(`12-02 交付「${name}」`);
  }
  expect(reloaded.projects[0].deliverables[0].title).toBe('论文终稿');
  const oldCard = reloaded.projects[0].deliverables[0];
  reloaded.projects[0].deliverables = [{ ...oldCard, reportHistory: oldCard.reportHistory?.map(row => ({
    date: row.date, status: row.status, targetDate: row.targetDate, outcomeNote: row.outcomeNote,
  })) }];
  const legacy = report('2026-11-23');
  expect(legacy).not.toContain('论文终稿');
  expect(legacy).toContain('交付物「名称未记录」— 待验收 · 目标 12-02：初稿三组数据已核对');
  expect(legacy).toContain('12-02 交付「名称未记录」');
});
