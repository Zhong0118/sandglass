/**
 * R4 统计分清实测和补记：补记成果时长可以不填，不填就不记专注；
 * 填了的标为补记，算进总时长并注明，但不进 24 小时分布和专注深度。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { timerService } from '../platform/timerService';
import { PopoverApp } from '../components/PopoverApp';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { computeDeepFlowDistribution, computePolarClock, computeTodayStats } from '../domain/telemetry';
import type { FocusSession } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { TodayView } from '../views/TodayView';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));

const now = new Date(2026, 11, 2, 10);
const seed = createSeedSnapshot(now);
const initialStore = useSandglassStore.getState();
const state = () => useSandglassStore.getState();
const today = () => computeTodayStats(state().tasks, state().projects, state().focusSessions, 5, now);

const session = (over: Partial<FocusSession>): FocusSession => ({
  id: 'fs', taskId: null, projectId: null, taskTitle: '自由专注', mode: 'pomodoro', durationMinutes: 25,
  distractions: 0, distractionReasons: [], startedAt: now.getTime(), endedAt: now.getTime(), ...over,
});

beforeEach(() => {
  vi.setSystemTime(now);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  useSandglassStore.setState({
    ...seed, tasks: [], focusSessions: [], phase: 'ready', persist: async () => {},
    settings: { ...seed.settings, homeMode: 'detail' },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useSandglassStore.setState(initialStore, true);
});

describe('R4 补记成果不再伪造专注时长', () => {
  it('首页补记一件不填时长的成果：完成数加一，专注分钟不变', () => {
    render(<TodayView />);
    const before = today();

    fireEvent.click(screen.getByRole('button', { name: '补记已完成' }));
    const input = screen.getByPlaceholderText('补记一条计划外产出，回车入账') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '帮同组排查显存溢出' } });
    // 这一行有两个输入框：要有提交按钮，回车才会提交（jsdom 不模拟回车提交，这里点它代替）
    const submit = input.form!.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit).not.toBeNull();
    fireEvent.click(submit!);

    return vi.waitFor(() => {
      expect(today().doneCount).toBe(before.doneCount + 1);
      expect(today().focusMinutes).toBe(before.focusMinutes);
      expect(state().focusSessions).toHaveLength(0);
    });
  });

  it('菜单栏补记：不填时长只记成果；填 30 分钟记一条补记的专注', async () => {
    render(<PopoverApp />);
    fireEvent.click(screen.getByRole('button', { name: '补记已完成' }));
    const input = screen.getByPlaceholderText('记录刚完成的计划外事项…');

    fireEvent.change(input, { target: { value: '回导师邮件' } });
    fireEvent.submit(input);
    await vi.waitFor(() => expect(state().tasks).toHaveLength(1));
    expect(state().focusSessions).toHaveLength(0);

    fireEvent.change(input, { target: { value: '改实验配置' } });
    fireEvent.change(screen.getByLabelText('补记时长（分钟）'), { target: { value: '30' } });
    fireEvent.submit(input);
    await vi.waitFor(() => expect(state().focusSessions).toHaveLength(1));
    expect(state().focusSessions[0]).toMatchObject({ durationMinutes: 30, source: 'manual' });
    expect(today()).toMatchObject({ focusMinutes: 30, manualMinutes: 30, doneCount: 2 });
  });
});

describe('R4 统计口径', () => {
  it('补记算进今日专注并单独给出；24 小时分布和专注深度只看实测，跨小时的一轮拆开', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 2, h, m).getTime();
    const sessions = [
      session({ id: 'timer', durationMinutes: 60, startedAt: at(8, 40), endedAt: at(9, 40) }),
      session({ id: 'manual', durationMinutes: 30, startedAt: at(9, 30), endedAt: at(10, 0), source: 'manual' }),
    ];

    expect(computeTodayStats([], [], sessions, 5, now)).toMatchObject({ focusMinutes: 90, manualMinutes: 30 });
    const hours = computePolarClock(sessions).buckets;
    expect([hours[8].minutes, hours[9].minutes]).toEqual([20, 40]);
    expect(computeDeepFlowDistribution(sessions)).toMatchObject({ deepCount: 1, standardCount: 0, longestSessionMinutes: 60 });
  });

  it('同一计划外产出只迁移创建时的补记，保留一小时后的真实计时', () => {
    const createdAt = now.getTime();
    const win = { ...seed.tasks[0], isQuickWin: true, createdAt };
    const result = normalizeSnapshot({
      tasks: [win],
      focusSessions: [0, 59_999, 60_000, 3_600_000].map((offset) =>
        session({ id: String(offset), taskId: win.id, endedAt: createdAt + offset })),
    });
    expect(result.focusSessions.map((s) => s.source)).toEqual(['manual', 'manual', undefined, undefined]);
  });

  it('老数据里挂在计划外产出上的专注记录，读取时标成补记', () => {
    const win = { ...seed.tasks[0], id: 'win-1', isQuickWin: true, done: true, createdAt: now.getTime() };
    const out = normalizeSnapshot({
      ...seed,
      tasks: [win, seed.tasks[1]],
      focusSessions: [session({ id: 'old-win', taskId: 'win-1', durationMinutes: 20 }), session({ id: 'real', taskId: seed.tasks[1].id })],
    }).focusSessions;

    expect(out.find((s) => s.id === 'old-win')!.source).toBe('manual');
    expect(out.find((s) => s.id === 'real')!.source).toBeUndefined();
  });
});

it('菜单栏手选在等论文任务后面板与计时都绑定论文，结束时只给论文记两分钟', async () => {
  const paper = { ...seed.projects[0], title: '论文', status: 'active' as const };
  const dev = { ...seed.projects[1], title: '开发', status: 'active' as const };
  const a = { ...seed.tasks[0], title: '核对论文', projectId: paper.id, done: false, waitingFor: '导师', isFocus: false };
  const b = { ...seed.tasks[1], title: '开发回归', projectId: dev.id, done: false, isFocus: true };
  const idle = await timerService().reset();
  useSandglassStore.setState({ projects: [paper, dev], tasks: [a, b], timer: idle });
  render(<PopoverApp />);
  await waitFor(() => expect(screen.getByText('开发')).toBeVisible());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: a.title })); });
  await waitFor(() => expect(screen.getByText('论文')).toBeVisible());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开始专注' })); });
  expect((await timerService().get()).taskId).toBe(a.id);
  vi.setSystemTime(+now + 120000);
  await act(async () => { await state().finishFocusSession(); });
  expect(today().strata.map(s => [s.label, s.minutes])).toEqual([['论文', 2]]);
  expect(state().focusSessions).toMatchObject([{ taskId: a.id, projectId: paper.id, durationMinutes: 2 }]);
  await waitFor(() => expect(screen.getByText('开发')).toBeVisible());
  // 上一轮的 ID 仍然相同，再次手选也必须生效。
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: a.title })); });
  await waitFor(() => expect(screen.getByText('论文')).toBeVisible());
  await timerService().reset();
});
