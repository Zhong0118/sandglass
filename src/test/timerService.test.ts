import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { timerIsActive, timerService } from '../platform/timerService';

describe('timer service', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 0));
    await timerService().reset();
  });

  afterEach(() => vi.useRealTimers());

  it('keeps an immediately paused round active', async () => {
    const svc = timerService();
    const { state } = await svc.start('t1', 'stopwatch', 1500);
    const paused = await svc.toggle();

    expect(paused.running).toBe(false);
    expect(paused.accumulatedMs).toBe(0);
    expect(paused.startedAt).toBe(state.startedAt);
    expect(timerIsActive(paused)).toBe(true);
    await expect(svc.configure('t2', 'pomodoro', 1500)).rejects.toThrow();
  });

  it('keeps the same state and revision for concurrent requests to pause or resume', async () => {
    const svc = timerService();
    const { state } = await svc.start('t1', 'stopwatch', 1500);
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 10));
    const [paused, alsoPaused] = await Promise.all([svc.setRunning(false), svc.setRunning(false)]);

    expect(paused.running).toBe(false);
    expect(paused.accumulatedMs).toBe(10_000);
    expect(paused.revision).toBe(state.revision + 1);
    expect(alsoPaused).toEqual(paused);

    vi.setSystemTime(new Date(2026, 10, 27, 9, 1, 0));
    const [resumed, alsoResumed] = await Promise.all([svc.setRunning(true), svc.setRunning(true)]);

    expect(resumed.running).toBe(true);
    expect(resumed.accumulatedMs).toBe(10_000);
    expect(resumed.startedAt).toBe(state.startedAt);
    expect(resumed.revision).toBe(paused.revision + 1);
    expect(alsoResumed).toEqual(resumed);
  });

  it('rejects explicit requests on an idle timer and still lets UI toggle start it', async () => {
    const svc = timerService();
    const idle = await svc.get();

    await expect(svc.setRunning(false)).rejects.toThrow('现在没有在计时');
    await expect(svc.setRunning(true)).rejects.toThrow('现在没有在计时');
    expect(await svc.get()).toEqual(idle);
    expect((await svc.toggle()).running).toBe(true);
  });
});

it('桌面 timer_start 命令携带启动时的任务归属', async () => {
  const invoke = vi.fn().mockResolvedValue({ previous: null });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  vi.resetModules();
  try {
    const { timerService: desktopTimer } = await import('../platform/timerService');
    const taskAtStart = { projectId: 'paper', title: '写论文' };
    await desktopTimer().start('write', 'stopwatch', 1500, taskAtStart);
    expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['timer_start', {
      taskId: 'write', mode: 'stopwatch', targetSeconds: 1500, taskAtStart,
    }]);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
