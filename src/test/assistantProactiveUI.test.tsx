import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readProactive, useProactiveStore } from '../assistant/proactiveStore';
import { useAssistant } from '../assistant/state';
import { AssistantSettings } from '../components/assistant/AssistantSettings';
import { AssistantHost } from '../components/assistant/Entry';
import type { DueItem } from '../domain/types';
import { runModel } from '../platform/assistantModel';
import { IDLE_TIMER } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../platform/assistantModel', () => ({ runModel: vi.fn() }));
const today = '2026-12-02';
const item: DueItem = {
  id: 'due', title: '会员', dueDate: today, category: 'member', remindDays: 3, anchorDay: 2, cycle: 'none', everyDays: 30,
  amount: null, currency: 'CNY', autoRenew: false, url: '', note: '', payments: [], endedAt: null, createdAt: 0,
};
const settings = { ...useSandglassStore.getInitialState().settings, onboarded: true, homeMode: 'detail' as const };
const timer = { ...IDLE_TIMER, running: true, startedAt: +new Date(today + 'T09:00') };
const store = useProactiveStore.getState;
const banner = () => screen.queryByRole('complementary', { name: '场景轻提醒' });
const enable = () => store().updatePrefs({ enabled: true });
const reload = () => useProactiveStore.setState({ ...readProactive(), active: undefined, baseline: undefined });
const advance = (minutes: number) => act(() => { vi.advanceTimersByTime(minutes * 60_000); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(today + 'T09:00'));
  vi.stubGlobal('fetch', vi.fn());
  useSandglassStore.setState({ ...useSandglassStore.getInitialState(), settings, dueItems: [item] });
  useAssistant.setState(useAssistant.getInitialState());
  reload();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  expect(runModel).toHaveBeenCalledTimes(0);
  expect(fetch).toHaveBeenCalledTimes(0);
  vi.unstubAllGlobals();
});

it('默认关闭，按需展开四个子开关，停用助理、关闭总开关都撤销时钟', () => {
  const host = render(<AssistantHost />);
  expect(banner()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  const panel = render(<AssistantSettings />);
  const toggle = (name: string) => screen.getByRole('switch', { name });
  expect(toggle('场景轻提醒')).toHaveAttribute('aria-checked', 'false');
  expect(screen.queryByText('开工建议')).toBeNull();
  fireEvent.click(toggle('场景轻提醒'));
  for (const name of ['开工建议', '跟进提醒', '专注结束汇总', '收工建议']) {
    expect(toggle(name)).toHaveAttribute('aria-checked', 'true');
  }
  fireEvent.click(toggle('开工建议'));
  expect(banner()).toBeNull();
  expect(readProactive().prefs.startDay).toBe(false);
  act(() => { useAssistant.getState().update({ mode: 'off' }); });
  expect(screen.queryByText('场景轻提醒')).toBeNull();
  panel.unmount();
  advance(1);
  expect(vi.getTimerCount()).toBe(0);
  act(() => { useAssistant.getState().update({ mode: 'local' }); });
  advance(1); // 排空 jsdom 的 storage 事件
  expect(vi.getTimerCount()).toBe(1);
  act(() => { store().updatePrefs({ enabled: false }); });
  advance(0);
  expect(vi.getTimerCount()).toBe(0);
  host.unmount();
});

it('引导、停用、全屏、对话、模态框和隐藏页面均不消费提醒；显示时不抢焦点，重挂载不重复', async () => {
  enable();
  useAssistant.getState().update({ mode: 'off' });
  const ui = render(<StrictMode><input aria-label="记录" /><AssistantHost /></StrictMode>);
  const input = screen.getByLabelText('记录');
  input.focus();
  expect(banner()).toBeNull();
  act(() => {
    useSandglassStore.setState({ settings: { ...settings, onboarded: false } });
    useAssistant.getState().update({ mode: 'model' });
  });
  expect(banner()).toBeNull();
  act(() => useSandglassStore.setState({ settings, hyperfocusOpen: true }));
  expect(banner()).toBeNull();
  act(() => {
    useAssistant.setState({ visible: true });
    useSandglassStore.setState({ hyperfocusOpen: false });
  });
  expect(banner()).toBeNull();
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  document.body.append(dialog);
  act(() => useAssistant.setState({ visible: false }));
  expect(banner()).toBeNull();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => dialog.remove());
  expect(banner()).toBeNull();
  expect(store().day.seen).toEqual({});
  hidden.mockRestore();
  fireEvent(document, new Event('visibilitychange'));
  expect(banner()).toHaveTextContent('开工建议');
  expect(input).toHaveFocus();
  await act(async () => document.body.append(dialog));
  expect(banner()).toBeNull();
  await act(async () => dialog.remove());
  expect(banner()).toHaveTextContent('开工建议');
  ui.unmount();
  render(<AssistantHost />);
  expect(banner()).toBeNull();
});

it('运行和暂停均静默，三项增量只出一条；全屏退出后展示，点击后不连弹，重启不重放', () => {
  enable();
  useSandglassStore.setState({ timer, dueItems: [{ ...item, id: 'prior' }] });
  render(<AssistantHost />);
  act(() => useSandglassStore.setState({ dueItems: [...useSandglassStore.getState().dueItems, item] }));
  expect(banner()).toBeNull();
  act(() => useSandglassStore.setState({ timer: { ...timer, running: false }, dueItems: [
    ...useSandglassStore.getState().dueItems, { ...item, id: 'soon', dueDate: '2026-12-04' },
  ] }));
  act(() => useSandglassStore.setState({ pendingDeliveries: [{
    pendingId: 'p', projectId: 'work', id: 'd', title: '定稿', create: true, agent: 'agent', at: Date.now(),
    input: { status: 'delivered' }, baseline: '', key: 'request',
  }] }));
  advance(35);
  expect(banner()).toBeNull();
  expect(store().active).toBeUndefined();
  act(() => useSandglassStore.setState({ timer: IDLE_TIMER, hyperfocusOpen: true }));
  expect(banner()).toBeNull();
  act(() => useSandglassStore.setState({ hyperfocusOpen: false }));
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(banner()).toHaveTextContent('专注期间新增 3 项 · 1 项今天到期、1 项临期、1 项待确认');
  fireEvent.click(screen.getByText('去看看'));
  fireEvent.focus(window);
  expect(banner()).toBeNull();
  cleanup();
  reload();
  render(<AssistantHost />);
  expect(banner()).toBeNull();
});

it('稍后跨重启，30 分钟到点仍在专注则延后，结束后只重现一次；忽略当天有效', () => {
  enable();
  render(<AssistantHost />);
  fireEvent.click(screen.getByText('稍后'));
  expect(banner()).toBeNull();
  cleanup();
  reload();
  render(<AssistantHost />);
  advance(29);
  expect(banner()).toBeNull();
  act(() => useSandglassStore.setState({ timer }));
  advance(1);
  expect(banner()).toBeNull();
  act(() => useSandglassStore.setState({ timer: IDLE_TIMER }));
  expect(banner()).toHaveTextContent('开工建议');
  expect(readProactive().day.snoozedUntil).toEqual({});
  fireEvent.click(screen.getByText('忽略'));
  cleanup();
  reload();
  render(<AssistantHost />);
  advance(31);
  expect(banner()).toBeNull();
});

it('专注汇总稍后跨重启时剔除已经处理的事项，在准确到点时重新展示', () => {
  enable();
  useSandglassStore.setState({ timer, dueItems: [] });
  render(<AssistantHost />);
  act(() => useSandglassStore.setState({ timer: IDLE_TIMER, dueItems: [item, { ...item, id: 'other' }] }));
  expect(store().active?.count).toBe(2);
  fireEvent.click(screen.getByText('稍后'));
  cleanup();
  reload();
  useSandglassStore.setState({ dueItems: [item] });
  render(<AssistantHost />);
  advance(29);
  expect(banner()).toBeNull();
  advance(1);
  expect(store().active).toMatchObject({ kind: 'afterFocus', count: 1 });
  fireEvent.click(screen.getByText('查看到期事项'));
  expect(useSandglassStore.getState().view).toBe('due');
  expect(banner()).toBeNull();
  advance(1); // 排空 jsdom 的 storage 事件
  expect(vi.getTimerCount()).toBe(1);
});

it('平时停靠底部并让内容区让位，意境态改为右上小笺，收起后恢复', () => {
  enable();
  render(<AssistantHost />);
  const root = document.documentElement;
  expect(root).toHaveAttribute('data-nudge');
  expect(banner()).not.toHaveAttribute('data-calm');
  act(() => useSandglassStore.setState({ view: 'today', settings: { ...settings, homeMode: 'calm' } }));
  expect(root).not.toHaveAttribute('data-nudge');
  expect(banner()).toHaveAttribute('data-calm');
  act(() => useSandglassStore.setState({ view: 'projects' }));
  expect(root).toHaveAttribute('data-nudge');
  fireEvent.click(screen.getByText('忽略'));
  expect(root).not.toHaveAttribute('data-nudge');
});

it('到达收工边界后可直接打开今日复盘，不用模型也不写历程', () => {
  vi.setSystemTime(new Date(today + 'T17:29'));
  enable();
  const activity = useSandglassStore.getState().activity;
  useSandglassStore.setState({ dueItems: [], focusSessions: [{ id: 's', taskId: null, projectId: null, taskTitle: '',
    mode: 'pomodoro', durationMinutes: 45, distractions: 0, distractionReasons: [], startedAt: +timer.startedAt, endedAt: Date.now() }] });
  render(<AssistantHost />);
  expect(banner()).toBeNull();
  advance(1);
  fireEvent.click(screen.getByText('查看复盘'));
  expect(useSandglassStore.getState()).toMatchObject({ view: 'telemetry', reviewScope: 'day', reviewDate: null });
  expect(useSandglassStore.getState().activity).toBe(activity);
  fireEvent.focus(window);
  expect(banner()).toBeNull();
});
