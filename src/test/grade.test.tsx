import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GradeButton } from '../components/Grade';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { writeDeliverable } from '../domain/deliverables';
import { gradeDay, gradeTerms, withDayGrade } from '../domain/grade';
import type { DayGrade, Project, Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildMarkdownDailyReport } from '../utils/artifactExport';
import { computeTodayStats } from '../domain/telemetry';
import { computeWeeklyReport, weeklyReportMarkdown } from '../utils/weeklyReport';

const day = '2026-12-08';
const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const base = seed.tasks[0];
const plain: Project = { ...seed.projects[0], deliverables: [] };
const task = (o: Partial<Task>): Task => ({ ...base, id: o.title ?? 't', isFocus: false, milestoneId: null, priority: 'medium', done: false, completedAt: null, ...o });
const grade = (o: { done?: Task[]; open?: Task[]; projects?: Project[]; focus?: number; manual?: number }) =>
  gradeDay({ date: day, done: o.done ?? [], open: o.open ?? [], projects: o.projects ?? [plain], focusMinutes: o.focus ?? 0, manualMinutes: o.manual ?? 0, goalMinutes: 180 });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('推进评级', () => {
  it('投入 40% + 完成 35% + 推进 25%，每项封顶；专注再多也补不上没做的事', () => {
    const done = ['a', 'b', 'c', 'd'].map((title) => task({ title, done: true }));
    const open = ['e', 'f'].map((title) => task({ title }));
    const focusDone = [{ ...done[0], isFocus: true }, ...done.slice(1)];
    // 96/180 × 0.4 + 4/6 × 0.35 + 1 × 0.25 = 0.697
    expect(grade({ done: focusDone, open, focus: 96 })).toMatchObject({ grade: 'A', score: 70, progress: 1, progressNote: '完成主推任务「a」' });
    // 专注到目标的两倍、一件没做：只有投入一项拿满
    expect(grade({ open: done.map((t) => ({ ...t, done: false })), focus: 360 })).toMatchObject({ grade: 'B', score: 40 });
  });

  it('完成按优先级折算，排得少时按 3 项算；什么都没有是休息', () => {
    const one = grade({ done: [task({ title: '只排一件', done: true })] });
    expect(one).toMatchObject({ planned: 1, done: 1, plannedWeight: 3, doneWeight: 1, score: 12, grade: 'C' });
    const mixed = grade({ done: [task({ title: 'h', priority: 'high', done: true })], open: [task({ title: 'l', priority: 'low' }), task({ title: 'm' })] });
    expect(mixed).toMatchObject({ plannedWeight: 3.5, doneWeight: 2 });
    expect(gradeTerms(mixed)[1].detail).toBe('按优先级折算 2 / 3.5：高算 2 项、低算半项，不足 3 项按 3 项');
    expect(grade({})).toMatchObject({ grade: null, score: 0 });
  });

  it('没排任务时完成不算，比重分给投入和推进', () => {
    const card = { ...seed.projects[0].deliverables[0], title: '消融表格', criteria: [{ id: 'c', title: '表格齐全', checkedOn: day }], statusHistory: [] };
    const g = grade({ projects: [{ ...plain, deliverables: [card] }], focus: 150 });
    expect(g).toMatchObject({ planned: 0, progress: 1, progressNote: '勾掉验收条件「表格齐全」', score: 90, grade: 'S' });
    expect(gradeTerms(g).map((t) => [t.label, t.weight])).toEqual([['投入', 62], ['完成', null], ['推进', 38]]);
  });

  it('推进：交付物往前走一步算一整格，退回返工不算；只完成阶段任务算半格', () => {
    const card = (history: [string, string][]) => ({
      ...seed.projects[0].deliverables[0],
      title: '消融实验',
      criteria: [],
      statusHistory: history.map(([status, date]) => ({ status: status as 'review', date })),
    });
    const withCard = (history: [string, string][]) => [{ ...plain, deliverables: [card(history)] }];
    expect(grade({ projects: withCard([['in_progress', '2026-12-01'], ['review', day]]), focus: 30 }).progressNote).toBe('交付「消融实验」进入待验收');
    expect(grade({ projects: withCard([['review', '2026-12-01'], ['delivered', day]]), focus: 30 }).progressNote).toBe('交付「消融实验」已交付');
    expect(grade({ projects: withCard([['review', '2026-12-01'], ['rework', day]]), focus: 30 }).progress).toBe(0);
    expect(grade({ done: [task({ title: '跑基线', done: true, milestoneId: 'ms' })] })).toMatchObject({ progress: 0.5, progressNote: '完成阶段任务「跑基线」' });
  });

  it('2.9.0 以前没有状态记录的交付物，第一次往前推也算推进', () => {
    const legacy = { ...seed.projects[0].deliverables[0], title: '消融实验', status: 'in_progress' as const, criteria: [], statusHistory: [] };
    const { project } = writeDeliverable({ ...plain, deliverables: [legacy] }, [], legacy.id, { status: 'review' }, +new Date(2026, 11, 8, 10));
    expect(project.deliverables[0].statusHistory).toEqual([{ status: 'in_progress', date: day }, { status: 'review', date: day }]);
    expect(grade({ projects: [project] })).toMatchObject({ progress: 1, progressNote: '交付「消融实验」进入待验收', score: 38, grade: 'C' });
  });

  it('日结：今天的那条换成最新的，过去的不动', () => {
    const past: DayGrade = { ...grade({ focus: 60 }), date: '2026-12-07' };
    const today = grade({ focus: 90 });
    const list = withDayGrade([past], today);
    expect(list).toEqual([past, today]);
    expect(withDayGrade(list, { ...today })).toBe(list);
    expect(withDayGrade(list, grade({ focus: 120 }))).toEqual([past, grade({ focus: 120 })]);
  });

  it('保存时记下今天的评级，已有的过去日结原样留着', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 21));
    const save = vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
    const past: DayGrade = { ...grade({ focus: 60 }), date: '2026-12-07', grade: 'S', score: 99 };
    const initial = useSandglassStore.getState();
    try {
      useSandglassStore.setState({ ...seed, dayGrades: [past], phase: 'ready' });
      await useSandglassStore.getState().persist();
      await useSandglassStore.getState().flushPersist(true);
      const s = useSandglassStore.getState();
      const today = computeTodayStats(s.tasks, s.projects, s.focusSessions, s.settings.dailyGoalHours).grade;
      expect(s.dayGrades).toEqual([past, today]);
      expect(save.mock.calls.at(-1)?.[0].dayGrades).toEqual([past, today]);
    } finally {
      useSandglassStore.setState(initial, true);
      vi.useRealTimers();
    }
  });

  it('点评级看三项怎么算；休息时说明为什么不评级', () => {
    const g = grade({ done: [task({ title: 'a', done: true, isFocus: true })], open: [task({ title: 'b' })], focus: 96, manual: 20 });
    render(<GradeButton g={g} label="评级" hint />);
    fireEvent.click(screen.getByRole('button', { name: `推进评级 ${g.grade}，看怎么算` }));
    const pop = screen.getByRole('dialog', { name: '推进评级怎么算' });
    expect(pop).toHaveTextContent(`${g.score} 分`);
    expect(pop).toHaveTextContent('1.6h / 每日目标 3.0h');
    expect(pop).toHaveTextContent('含补记 20 分钟');
    expect(pop).toHaveTextContent('今天要做 2 项，完成 1 项');
    expect(pop).toHaveTextContent('完成主推任务「a」');
    cleanup();
    render(<GradeButton g={grade({})} />);
    fireEvent.click(screen.getByRole('button', { name: '推进评级 休息，看怎么算' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('不评级');
  });

  it('日报写三项，周报按日结数各档几天', () => {
    const stats = computeTodayStats(seed.tasks, seed.projects, seed.focusSessions, 3, new Date(2026, 11, 8, 21));
    const md = buildMarkdownDailyReport(stats, seed.projects, undefined, 'sandglass');
    expect(md).toContain(`- **推进评级**：${stats.grade.grade} · ${stats.grade.score} 分`);
    expect(md).toMatch(/\n {2}- 投入（\d+%）：/);
    const days = (['S', 'A', 'A', null] as const).map((g, i) => ({ ...grade({}), date: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'][i], grade: g }));
    const r = computeWeeklyReport({ ...seed, dayGrades: [{ ...days[0], date: '2026-11-30' }, ...days] }, '2026-12-07', '2026-12-10');
    expect(weeklyReportMarkdown(r)).toContain('- **推进评级**：S 1 天 · A 2 天 · 休息 1 天');
  });
});
