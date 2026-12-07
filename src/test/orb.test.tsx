/**
 * U7 悬浮小球：显示什么，以及点击和拖动分开。
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_TIMER } from '../platform/timerService';
import { orbDuration, orbFace } from '../orb/orbFace';
import { OrbView } from '../orb/OrbView';

const now = 1_000_000_000;
const running = { ...IDLE_TIMER, running: true, startedAt: now - 10 * 60_000, resumedAt: now - 10 * 60_000, targetSeconds: 25 * 60 };

afterEach(cleanup);

// jsdom 没有 PointerEvent，指针事件的坐标和按键会丢；借 MouseEvent 补上
if (typeof window.PointerEvent === 'undefined') {
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = class extends MouseEvent {};
}

describe('U7 悬浮小球', () => {
  it('不专注时显示今天已专注的时长，专注时显示剩余分钟和进度，暂停时标出来', () => {
    expect(orbFace(IDLE_TIMER, 150, 'auto', now)).toMatchObject({ kind: 'idle', parts: [['2', 'h'], ['30', 'm']] });
    expect(orbFace(running, 150, 'auto', now)).toMatchObject({ kind: 'focus', minutes: 15, progress: 0.4, paused: false });
    const paused = { ...running, running: false, resumedAt: null, accumulatedMs: 20 * 60_000 + 30_000 };
    expect(orbFace(paused, 150, 'auto', now)).toMatchObject({ kind: 'focus', minutes: 5, paused: true });
    const stopwatch = { ...running, mode: 'stopwatch' as const };
    expect(orbFace(stopwatch, 150, 'auto', now)).toMatchObject({ kind: 'focus', minutes: 10, paused: false });
  });

  it('2.9.1 小条时长单位：自动、分钟、小时三种写法', () => {
    expect(orbDuration(59, 'auto')).toEqual([['59', '分']]);
    expect(orbDuration(60, 'auto')).toEqual([['1', 'h']]);
    expect(orbDuration(134, 'auto')).toEqual([['2', 'h'], ['14', 'm']]);
    expect(orbDuration(134, 'minutes')).toEqual([['134', '分']]);
    expect(orbDuration(134, 'hours')).toEqual([['2.23', 'h']]);
    expect(orbDuration(90, 'hours')).toEqual([['1.5', 'h']]);
    // 正计时到 134 分钟时换单位，读数跟着变，计时不受影响
    const long = { ...running, mode: 'stopwatch' as const, startedAt: now - 134 * 60_000, resumedAt: now - 134 * 60_000 };
    expect(orbFace(long, 0, 'minutes', now)).toMatchObject({ minutes: 134, parts: [['134', '分']] });
    expect(orbFace(long, 0, 'hours', now)).toMatchObject({ minutes: 134, parts: [['2.23', 'h']] });
  });

  it('点一下恢复工作台；按住移动超过几像素算拖动，不恢复；右键出菜单', () => {
    const onRestore = vi.fn();
    const onDragStart = vi.fn();
    const onMenu = vi.fn();
    render(<OrbView face={orbFace(IDLE_TIMER, 30, 'auto', now)} motif="sandglass" onRestore={onRestore} onDragStart={onDragStart} onMenu={onMenu} />);
    const orb = screen.getByRole('button', { name: /今天已专注 30分/ });

    fireEvent.pointerDown(orb, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(orb, { clientX: 12, clientY: 11 });
    fireEvent.pointerUp(orb);
    expect(onRestore).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(orb, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(orb, { clientX: 20, clientY: 10 });
    fireEvent.pointerUp(orb);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(orb);
    expect(onMenu).toHaveBeenCalledTimes(1);
  });
});
