import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { isTodayTodo, liveTasks, pickFocusTask } from '../domain/projectStatus';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 10, 28, 10);
const seed = createSeedSnapshot(now);
const project = seed.projects[0];
const initialStore = useSandglassStore.getState();

beforeEach(() => {
  vi.setSystemTime(now);
  useSandglassStore.setState({ ...seed, tasks: [], phase: 'ready', persist: async () => {} });
});

afterEach(() => {
  useSandglassStore.setState(initialStore, true);
  vi.useRealTimers();
});

describe('临时待办', () => {
  it('只填标题即可记下，今天和稍后跨天保留且不进入工作台待办', async () => {
    const store = useSandglassStore.getState();
    await store.applyPersonalTodoAction({ kind: 'add', title: ' 拿快递 ' });
    let task = useSandglassStore.getState().tasks[0];
    expect(task).toMatchObject({ title: '拿快递', personalTodoLane: 'today', projectId: null, dueDate: null, scheduledDate: null });
    expect(isTodayTodo(task, '2026-11-28')).toBe(false);
    expect(liveTasks([task], [project])).toEqual([]);
    expect(pickFocusTask([task], [project])).toBeNull();
    await store.applyPersonalTodoAction({ kind: 'move', taskId: task.id, lane: 'later' });

    vi.setSystemTime(new Date(2026, 10, 29, 10));
    [task] = normalizeSnapshot({ ...seed, tasks: useSandglassStore.getState().tasks }).tasks;
    expect(task).toMatchObject({ personalTodoLane: 'later', done: false, dueDate: null });
  });

  it('勾选并归入项目时保留原记录与完成时间', async () => {
    const store = useSandglassStore.getState();
    await store.applyPersonalTodoAction({ kind: 'add', title: '归档试验日志' });
    const { id } = useSandglassStore.getState().tasks[0];
    await store.applyPersonalTodoAction({ kind: 'complete', taskId: id });
    const completedAt = useSandglassStore.getState().tasks[0].completedAt;
    expect(completedAt).toBe(now.getTime());
    await store.applyPersonalTodoAction({
      kind: 'assign', taskId: id, projectId: project.id, milestoneId: project.milestones[0].id,
    });

    expect(useSandglassStore.getState().tasks).toHaveLength(1);
    expect(useSandglassStore.getState().tasks[0]).toMatchObject({
      id, projectId: project.id, milestoneId: project.milestones[0].id, title: '归档试验日志',
      personalTodoLane: null, done: true, completedAt,
    });
    await expect(store.applyPersonalTodoAction({ kind: 'move', taskId: id, lane: 'today' })).rejects.toThrow();
  });
});
