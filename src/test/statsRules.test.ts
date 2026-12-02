import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { getToday } from '../domain/agentApi';
import { isTodayTodo, todayTodoCount } from '../domain/projectStatus';
import { computeTodayStats, computeWeeklyTelemetry, runningFocusMinutes } from '../domain/telemetry';
import type { FocusSession, Task, TimerSnapshot } from '../domain/types';
import { IDLE_TIMER } from '../platform/timerService';

// 2026-12-02 是周三：本周 = 11/30（周一）到 12/02，上周同期 = 11/23 到 11/25
const now = new Date(2026, 11, 2, 15, 0);
const seed = createSeedSnapshot(now);
const project = seed.projects.find((p) => p.status === 'active')!;
const base: Task = { ...seed.tasks.find((t) => t.projectId === project.id)!, done: false, completedAt: null, isFocus: false, dueDate: null, scheduledDate: null, scheduledStart: null, scheduledEnd: null, personalTodoLane: undefined, recurrence: 'none' };
const task = (over: Partial<Task>): Task => ({ ...base, ...over });
const at = (day: number, hour = 10, month = 11) => new Date(2026, month, day, hour).getTime();
const session = (over: Partial<FocusSession>): FocusSession => ({
  id: 's',
  taskId: null,
  projectId: project.id,
  taskTitle: '',
  mode: 'pomodoro',
  durationMinutes: 25,
  distractions: 0,
  distractionReasons: [],
  startedAt: at(2, 9),
  endedAt: at(2, 10),
  ...over,
});
const running = (over: Partial<TimerSnapshot>): TimerSnapshot => ({
  ...IDLE_TIMER,
  running: true,
  mode: 'pomodoro',
  targetSeconds: 25 * 60,
  startedAt: now.getTime() - 10 * 60_000,
  resumedAt: now.getTime() - 10 * 60_000,
  accumulatedMs: 0,
  ...over,
});

describe('统一统计口径（S8）', () => {
  it('今日主推即使没排日期也在「今天要做」里，列表、角标和完成率分母一致', () => {
    const pick = task({ id: 'pick', isFocus: true });
    const plain = task({ id: 'plain' });
    const due = task({ id: 'due', dueDate: '2026-12-02' });
    const doneToday = task({ id: 'done', done: true, completedAt: at(2, 11), boardStatus: 'done' });
    const tasks = [pick, plain, due, doneToday];
    expect(isTodayTodo(pick, '2026-12-02')).toBe(true);
    expect(isTodayTodo(plain, '2026-12-02')).toBe(false);
    expect(todayTodoCount(tasks, seed.projects, '2026-12-02')).toBe(2);
    const stats = computeTodayStats(tasks, seed.projects, [], 4, now);
    expect(stats).toMatchObject({ doneCount: 1, totalCount: 3 });
  });

  it('「今日专注」加上正在计时这一轮已过的整分钟，记到这一轮的项目上', () => {
    const t = task({ id: 'timed' });
    const sessions = [session({ id: 'a', durationMinutes: 30 })];
    const timer = running({ taskId: 'timed', accumulatedMs: 0 });
    const stats = computeTodayStats([t], seed.projects, sessions, 4, now, timer);
    expect(stats.focusMinutes).toBe(40);
    expect(stats.strata).toEqual([expect.objectContaining({ projectId: project.id, minutes: 40 })]);
    // 不传计时器时和以前一样只算记录
    expect(computeTodayStats([t], seed.projects, sessions, 4, now).focusMinutes).toBe(30);
  });

  it('正在计时的分钟：暂停中按已过的算，番茄钟不超过目标，空闲为 0', () => {
    const nowMs = now.getTime();
    expect(runningFocusMinutes(IDLE_TIMER, nowMs)).toBe(0);
    expect(runningFocusMinutes(running({ running: false, resumedAt: null, accumulatedMs: 7.5 * 60_000 }), nowMs)).toBe(7);
    expect(runningFocusMinutes(running({ resumedAt: nowMs - 40 * 60_000 }), nowMs)).toBe(25);
    expect(runningFocusMinutes(running({ mode: 'stopwatch', resumedAt: nowMs - 40 * 60_000 }), nowMs)).toBe(40);
  });

  it('今天没有专注记录时投入分层是空的，不拿预估用时凑', () => {
    const doneToday = task({ id: 'done', done: true, completedAt: at(2, 11), estimatedMinutes: 90 });
    const stats = computeTodayStats([doneToday], seed.projects, [], 4, now);
    expect(stats.focusMinutes).toBe(0);
    expect(stats.strata).toEqual([]);
  });

  it('「本周」是周一到今天，「较上周」比上周同一段', () => {
    const sessions = [
      session({ id: 'mon', durationMinutes: 60, endedAt: at(30, 10, 10) }), // 本周一
      session({ id: 'sun', durationMinutes: 50, endedAt: at(29, 10, 10) }), // 上周日：不算本周，也不在上周同期
      session({ id: 'last-tue', durationMinutes: 20, endedAt: at(24, 10, 10) }), // 上周二：上周同期
      session({ id: 'last-thu', durationMinutes: 45, endedAt: at(26, 10, 10) }), // 上周四：超出上周同期
    ];
    const weekly = computeWeeklyTelemetry([], sessions, seed.projects, now);
    expect(weekly).toMatchObject({ thisWeekMinutes: 60, lastWeekMinutes: 20, weekDeltaMinutes: 40 });
  });

  it('按时完成率只看本周完成的有截止日任务，现在逾期的单独计数，没有数据为 null', () => {
    const overdue = task({ id: 'late', dueDate: '2026-11-28' });
    expect(computeWeeklyTelemetry([overdue], [], seed.projects, now)).toMatchObject({ onTimeRate: null, currentOverdueCount: 1 });
    const onTime = task({ id: 'on', done: true, completedAt: at(1, 10), dueDate: '2026-12-01' });
    const lateDone = task({ id: 'off', done: true, completedAt: at(2, 10), dueDate: '2026-12-01' });
    const lastWeek = task({ id: 'old', done: true, completedAt: at(27, 10, 10), dueDate: '2026-11-20' });
    expect(computeWeeklyTelemetry([overdue, onTime, lateDone, lastWeek], [], seed.projects, now)).toMatchObject({
      onTimeRate: 50,
      completedThisWeek: 2,
      currentOverdueCount: 1,
    });
  });

  it('本地 Agent 的今天：带上主推标记、临时待办和正在计时的分钟', () => {
    const pick = task({ id: 'pick', isFocus: true });
    const todo = task({ id: 'todo', title: '拿快递', projectId: null, milestoneId: null, personalTodoLane: 'today' });
    const snapshot = { ...seed, tasks: [pick, todo], focusSessions: [session({ id: 'a', durationMinutes: 30 })] };
    const today = getToday(snapshot, now, { timer: running({ taskId: 'pick' }) });
    expect(today.todo).toEqual([expect.objectContaining({ id: 'pick', todayPick: true })]);
    expect(today.personalTodos).toEqual([{ id: 'todo', title: '拿快递' }]);
    expect(today.focusMinutes).toBe(40);
  });
});
