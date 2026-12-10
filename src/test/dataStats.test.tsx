import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { computeDataStats, spanDates } from '../domain/dataStats';
import type { DayGrade, Deliverable, FocusSession, Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { ReviewData } from '../views/review/ReviewData';

const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const TODAY = '2026-12-08';
const at = (month: number, day: number, hour = 10) => +new Date(2026, month - 1, day, hour);
const session = (day: number, minutes: number, manual = false, reasons: string[] = []): FocusSession => ({
  ...seed.focusSessions[0], id: `s${day}-${minutes}`, projectId: 'p', taskId: null, durationMinutes: minutes,
  startedAt: at(12, day) - minutes * 60_000, endedAt: at(12, day), source: manual ? 'manual' : undefined,
  distractions: reasons.length, distractionReasons: reasons,
});
const task = (id: string, day: number, dueDate: string | null): Task => ({
  ...seed.tasks[0], id, projectId: 'p', done: true, completedAt: at(12, day), dueDate, personalTodoLane: undefined,
});
const deliverable = (id: string, status: Deliverable['status'], o: Partial<Deliverable> = {}): Deliverable => ({
  ...seed.projects[0].deliverables[0], id, title: id, status, statusHistory: [], updatedAt: at(12, 8), ...o,
});
const grade = (date: string, planned: number, done: number): DayGrade => ({
  date, grade: 'B', score: 50, focusMinutes: 0, manualMinutes: 0, goalMinutes: 180, planned, done, plannedWeight: planned, doneWeight: done, progress: 0, progressNote: '',
});
const project: Project = {
  ...seed.projects[0], id: 'p', title: '论文', color: '#123456', status: 'active',
  deliverables: [
    deliverable('主表', 'review', { statusHistory: [{ status: 'review', date: '2026-12-01' }] }),
    deliverable('附录', 'review', { statusHistory: [{ status: 'review', date: '2026-12-07' }] }),
    deliverable('图', 'rework'),
    deliverable('提纲', 'in_progress'),
  ],
};
const archived: Project = { ...seed.projects[1], id: 'old', status: 'done', deliverables: [deliverable('旧稿', 'review')] };
const input = {
  projects: [project, archived],
  tasks: [task('按时', 7, '2026-12-07'), task('晚了', 8, '2026-12-05'), task('没截止', 8, null)],
  focusSessions: [session(2, 45), session(7, 60, false, ['消息', '消息', '饿']), session(8, 30, true)],
  dayGrades: [grade('2026-12-01', 2, 2), grade('2026-12-07', 1, 1), grade('2026-12-08', 3, 1)],
};

describe('数据页的统计', () => {
  it('本周是周一到今天、和上周同期比；近 30 天和前 30 天比', () => {
    expect(spanDates('week', TODAY)).toMatchObject({ start: '2026-12-07', end: TODAY, prevStart: '2026-11-30', prevEnd: '2026-12-01', chartEnd: '2026-12-13' });
    expect(spanDates('d30', TODAY)).toMatchObject({ start: '2026-11-09', prevStart: '2026-10-10', prevEnd: '2026-11-08', chartEnd: TODAY });
  });

  it('本周：专注含补记、按时完成率只看有截止日的、分心按原因数', () => {
    const s = computeDataStats(input, 'week', TODAY, 1);
    expect(s.focusMinutes).toBe(90);
    expect(s.manualMinutes).toBe(30);
    expect(s.focusDelta).toBe('+1.5h'); // 上周同期（周一周二）没有专注，12-02 是周三
    expect(s.completionCounts).toEqual({ onTime: 1, late: 1, noDue: 1 });
    expect(s.onTimeRate).toBe(50);
    expect(s.notes.completion).toBe('有截止日的按时和过了截止各一半');
    expect(s.notes.distraction).toBe('「消息」最多，2 次');
    expect(s.trend).toHaveLength(7); // 画满周一到周日
    expect(s.goalDays.map((d) => d.level)).toEqual(['reached', 'half']);
    expect(s.notes.goal).toBe('到目标 1 / 2 天');
  });

  it('计划完成率按周合计日结，没有日结的周是空的', () => {
    const s = computeDataStats(input, 'week', TODAY, 1);
    expect(s.planWeeks.map((w) => w.rate)).toEqual([null, null, null, null, null, null, 100, 50]);
    expect(s.planWeeks[7].week).toBe(50);
    expect(s.notes.plan).toBe('本周 50%，近 8 周最低');
  });

  it('交付物流转只看进行中的项目，返工算推进中，待验收从送验收那天算', () => {
    const s = computeDataStats(input, 'week', TODAY, 1);
    expect(s.flow).toEqual({ notStarted: 0, inProgress: 2, rework: 1, review: 2, delivered: 0 });
    expect(s.waiting.map((w) => [w.deliverable.title, w.days])).toEqual([['主表', 7], ['附录', 1]]);
    expect(s.notes.flow).toBe('1 项等验收超过 3 天，可以去催一下');
  });

  it('近 30 天：最近 3 天比之前多三成以上算明显上升，目标按星期几找最常没到的', () => {
    const s = computeDataStats(input, 'd30', TODAY, 1);
    expect(s.notes.trend).toBe('最近 3 天投入明显上升');
    expect(s.weekdays[0]).toBe(20); // 5 个周一里 12-07 到了目标
    expect(s.notes.goal).toBe('周二最常没到目标');
    // 每个星期几都一样（都没到）时不挑哪天
    expect(computeDataStats(input, 'd30', TODAY, 10).notes.goal).toBe('到目标 0 / 30 天');
  });

  it('专注深度按轮数最多的那档说，计划完成率分清没有日结和没排任务', () => {
    const two = (a: number, b: number) => computeDataStats({ ...input, focusSessions: [session(7, a), { ...session(8, b), id: 'b' }] }, 'week', TODAY, 1).notes.deep;
    expect(two(25, 25)).toBe('都是 15–29 分钟的标准番茄');
    expect(two(10, 30)).toBe('长短段都有');
    expect(computeDataStats({ ...input, dayGrades: [grade('2026-12-07', 0, 0)] }, 'week', TODAY, 1).notes.plan).toBe('近 8 周的日结里，「今天要做」都是空的');
  });

  it('没有记录时每句结论都说清楚是空的', () => {
    const s = computeDataStats({ projects: [], tasks: [], focusSessions: [], dayGrades: [] }, 'week', TODAY, 1);
    expect(s.notes).toMatchObject({
      polar: '本周没有实测专注记录',
      trend: '本周没有专注记录',
      distraction: '本周没有记分心',
      completion: '本周没有完成任务',
      flow: '没有卡在待验收的交付物',
      plan: '还没有日结记录',
    });
  });
});

describe('数据页', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('切换范围，KPI 和图跟着变；「怎么算的」点开看算法', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 21));
    useSandglassStore.setState({ ...seed, ...input, settings: { ...seed.settings, dailyGoalHours: 1 } });
    render(<ReviewData />);
    expect(screen.getByText('本周专注')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '本周投入与产出' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '近 30 天' }));
    expect(screen.getByText('近 30 天专注')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '近 30 天投入与产出' })).toBeVisible();
    expect(screen.getByText('周二最常没到目标')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '计划完成率怎么算的' }));
    expect(screen.getByRole('dialog', { name: '计划完成率怎么算的' })).toHaveTextContent('2.10.0 以前没有日结的周是空的');
  });
});
