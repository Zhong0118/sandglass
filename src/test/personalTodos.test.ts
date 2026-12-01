import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { isTodayTodo, liveTasks, personalTodos, pickFocusTask, todayTodoCount } from '../domain/projectStatus';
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
  it('只填标题即可记下，跨天保留且不进入工作台待办', async () => {
    const store = useSandglassStore.getState();
    await store.applyPersonalTodoAction({ kind: 'add', title: ' 拿快递 ' });
    let task = useSandglassStore.getState().tasks[0];
    expect(task).toMatchObject({ title: '拿快递', personalTodoLane: 'today', projectId: null, dueDate: null, scheduledDate: null });
    expect(isTodayTodo(task, '2026-11-28')).toBe(false);
    expect(liveTasks([task], [project])).toEqual([]);
    expect(pickFocusTask([task], [project])).toBeNull();

    vi.setSystemTime(new Date(2026, 10, 29, 10));
    [task] = normalizeSnapshot({ ...seed, tasks: useSandglassStore.getState().tasks }).tasks;
    expect(task).toMatchObject({ personalTodoLane: 'today', done: false, dueDate: null });
  });

  it('旧数据里「以后」一栏的待办读取时并回「今天」，不丢', () => {
    const base = { ...seed.tasks[0], projectId: null, milestoneId: null, deliverableId: null, done: false, completedAt: null };
    const old = { ...base, id: 'old-later', title: '换护照', personalTodoLane: 'later' } as unknown as typeof base;
    const [task] = normalizeSnapshot({ ...seed, tasks: [old] }).tasks;
    expect(task).toMatchObject({ id: 'old-later', title: '换护照', personalTodoLane: 'today' });
    expect(personalTodos([task], '2026-11-28').pending.map((t) => t.id)).toEqual(['old-later']);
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
    await expect(store.applyPersonalTodoAction({ kind: 'complete', taskId: id })).rejects.toThrow();
  });

  it('首页角标和「今天要做」把没做完的临时待办算进去，做完的只在当天列出', async () => {
    const store = useSandglassStore.getState();
    await store.applyPersonalTodoAction({ kind: 'add', title: '回导师邮件' });
    await store.applyPersonalTodoAction({ kind: 'add', title: '订会议室' });
    const [second] = useSandglassStore.getState().tasks;
    await useSandglassStore.getState().toggleTaskDone(second.id);

    const { tasks, projects } = useSandglassStore.getState();
    expect(todayTodoCount(tasks, projects, '2026-11-28')).toBe(1);
    const lists = personalTodos(tasks, '2026-11-28');
    expect(lists.pending.map((t) => t.title)).toEqual(['回导师邮件']);
    expect(lists.doneToday.map((t) => t.title)).toEqual(['订会议室']);
    expect(personalTodos(tasks, '2026-11-29').doneToday).toEqual([]);
  });

  it('没做完的临时待办归入项目后排在今天，仍出现在「今天要做」', async () => {
    const store = useSandglassStore.getState();
    await store.applyPersonalTodoAction({ kind: 'add', title: '整理实验日志' });
    const { id } = useSandglassStore.getState().tasks[0];
    await store.applyPersonalTodoAction({ kind: 'assign', taskId: id, projectId: project.id, milestoneId: null });

    const task = useSandglassStore.getState().tasks[0];
    expect(task).toMatchObject({ projectId: project.id, personalTodoLane: null, scheduledDate: '2026-11-28' });
    expect(isTodayTodo(task, '2026-11-28')).toBe(true);
  });

  it('完成超过 14 天的临时待办在读取时清掉，未完成和已归入项目的不动', async () => {
    const day = 86_400_000;
    const base = { ...seed.tasks[0], projectId: null, milestoneId: null, deliverableId: null };
    const tasks = [
      { ...base, id: 'old-done', personalTodoLane: 'today' as const, done: true, completedAt: now.getTime() - 15 * day },
      { ...base, id: 'recent-done', personalTodoLane: 'today' as const, done: true, completedAt: now.getTime() - 3 * day },
      { ...base, id: 'old-open', personalTodoLane: 'today' as const, done: false, completedAt: null, createdAt: now.getTime() - 40 * day },
      { ...seed.tasks[0], id: 'project-task', done: true, completedAt: now.getTime() - 40 * day },
    ];
    const ids = normalizeSnapshot({ ...seed, tasks }).tasks.map((t) => t.id);
    expect(ids).toEqual(['recent-done', 'old-open', 'project-task']);
  });
});
