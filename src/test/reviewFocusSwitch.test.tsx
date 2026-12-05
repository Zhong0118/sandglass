import { cleanup, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useTodayStats } from '../hooks/useTodayStats';
import { timerService } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { TelemetryView } from '../views/TelemetryView';

const initial = useSandglassStore.getState();
afterEach(async () => {
  cleanup();
  await timerService().reset();
  useSandglassStore.setState(initial, true);
  vi.useRealTimers();
});

it('开发布置 10 分钟、论文 40 分钟、开发验收 10 分钟，复盘按个人计时汇总 20 / 40 / 60', async () => {
  vi.useFakeTimers();
  const at = (hour: number, minute: number) => vi.setSystemTime(new Date(2026, 11, 5, hour, minute));
  at(9, 0);
  const seed = createSeedSnapshot();
  const projects = ['开发', '论文'].map((title, i) => ({ ...seed.projects[i], title }));
  const tasks = projects.map((p, i) => ({ ...seed.tasks[i], projectId: p.id, scheduledStart: null, scheduledEnd: null }));
  useSandglassStore.setState({ ...seed, projects, tasks, focusSessions: [], phase: 'ready' });
  await timerService().reset();
  const { startFocus, finishFocusSession, flushPersist } = useSandglassStore.getState();
  await startFocus(tasks[0].id, 'stopwatch');
  at(9, 10);
  await startFocus(tasks[1].id, 'stopwatch');
  at(9, 50);
  await startFocus(tasks[0].id, 'stopwatch');
  at(10, 0);
  await finishFocusSession();
  await flushPersist(true);

  const { result } = renderHook(() => useTodayStats());
  expect(result.current.focusMinutes).toBe(60);
  expect(result.current.strata.map((s) => [s.label, s.minutes])).toEqual([['论文', 40], ['开发', 20]]);
  expect(useSandglassStore.getState().focusSessions.map((s) => s.durationMinutes).sort((a, b) => a - b)).toEqual([10, 10, 40]);
  render(<TelemetryView />);
  const card = within(screen.getByRole('complementary', { name: '今日沙层' }));
  expect(card.getByText('开发').parentElement).toHaveTextContent('20 分钟');
  expect(card.getByText('论文').parentElement).toHaveTextContent('40 分钟');
  expect(card.getByText('专注').parentElement).toHaveTextContent('60 分钟');
});

it('没有排时段、预估 45 分钟的任务，按两轮实测共 60 分钟进入复盘', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
  const seed = createSeedSnapshot();
  const task = { ...seed.tasks[0], estimatedMinutes: 45, scheduledDate: null, scheduledStart: null, scheduledEnd: null };
  useSandglassStore.setState({ ...seed, tasks: [task], focusSessions: [], phase: 'ready' });
  await timerService().reset();
  const { startFocus, finishFocusSession, flushPersist } = useSandglassStore.getState();
  for (const hour of [9, 11]) {
    vi.setSystemTime(new Date(2026, 11, 5, hour, 0));
    await startFocus(task.id, 'stopwatch');
    vi.setSystemTime(new Date(2026, 11, 5, hour, 30));
    await finishFocusSession();
  }
  await flushPersist(true);
  const { result } = renderHook(() => useTodayStats());
  expect(result.current.focusMinutes).toBe(60);
  expect(result.current.strata).toMatchObject([{ projectId: task.projectId, minutes: 60 }]);
});
