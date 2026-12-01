/**
 * F9 主窗口唯一写入：两个独立的 store 实例模拟主窗口和菜单栏，
 * 共享一个内存数据库（快照一行 + 操作队列）和窗口之间的同步事件。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import type { SandglassSnapshot, Task } from '../domain/types';
import type { WindowOp } from '../domain/windowOps';

type Label = 'main' | 'popover';
type StoreModule = typeof import('../store/useSandglassStore');
interface Win {
  label: Label;
  mod: StoreModule;
  store: StoreModule['useSandglassStore'];
}

const now = new Date(2026, 11, 1, 10);
const db = {
  snapshot: null as string | null,
  outbox: [] as { id: string; op: string }[],
  failSaves: false,
};
const windows = new Set<Win>();
let seed: SandglassSnapshot;

// 数据库读写都是异步的：让出一次，模拟 IPC
const io = () => new Promise<void>((resolve) => queueMicrotask(resolve));

const fakeRepository = {
  async load(): Promise<SandglassSnapshot> {
    await io();
    return JSON.parse(db.snapshot!) as SandglassSnapshot;
  },
  async loadWithPendingOps(): Promise<{ snapshot: SandglassSnapshot; ops: WindowOp[] }> {
    await io();
    return {
      snapshot: JSON.parse(db.snapshot!) as SandglassSnapshot,
      ops: db.outbox.map((row) => JSON.parse(row.op) as WindowOp),
    };
  },
  async save(snapshot: SandglassSnapshot, ackOpIds: string[] = []): Promise<void> {
    await io();
    if (db.failSaves) throw new Error('磁盘已满');
    db.snapshot = JSON.stringify(snapshot);
    db.outbox = db.outbox.filter((row) => !ackOpIds.includes(row.id));
  },
  async appendOp(op: WindowOp): Promise<void> {
    await io();
    if (!db.outbox.some((row) => row.id === op.id)) db.outbox.push({ id: op.id, op: JSON.stringify(op) });
  },
  async readOps(): Promise<WindowOp[]> {
    await io();
    return db.outbox.map((row) => JSON.parse(row.op) as WindowOp);
  },
};

/** 打开一个窗口：独立的模块实例 = 独立的 store，和真实的两个 webview 一样 */
async function openWindow(label: Label): Promise<Win> {
  vi.resetModules();
  vi.doMock('../platform/desktop', () => ({
    currentWindowLabel: () => label,
    desktopBridge: {
      isDesktop: () => false,
      setBadgeCount: async () => {},
      showMainWindow: async () => {},
      // Tauri 事件是异步送达的
      emitStateSync: async (source: Label) => {
        for (const w of windows) {
          if (w.label !== source) window.setTimeout(() => w.mod.onWindowSync(source), 0);
        }
      },
    },
  }));
  vi.doMock('../data/repository', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../data/repository')>()),
    sandglassRepository: fakeRepository,
  }));
  const mod = await import('../store/useSandglassStore');
  const win: Win = { label, mod, store: mod.useSandglassStore };
  windows.add(win);
  await win.store.getState().hydrate();
  return win;
}

const closeWindow = (win: Win) => windows.delete(win);

/** 跑完防抖、事件和保存 */
async function settle() {
  for (let i = 0; i < 4; i += 1) await vi.advanceTimersByTimeAsync(500);
}

const named = (tasks: Task[], title: string) => tasks.filter((t) => t.title === title);
const savedSnapshot = () => JSON.parse(db.snapshot!) as SandglassSnapshot;

beforeEach(() => {
  vi.useFakeTimers({ now });
  seed = createSeedSnapshot(now);
  db.snapshot = JSON.stringify(seed);
  db.outbox = [];
  db.failSaves = false;
  windows.clear();
});

afterEach(() => {
  windows.clear();
  vi.doUnmock('../platform/desktop');
  vi.doUnmock('../data/repository');
  vi.resetModules();
  vi.useRealTimers();
});

describe('F9 主窗口唯一写入', () => {
  it('主窗口的新任务还在防抖中时，菜单栏记一条待办；重新打开后两条都在', async () => {
    const main = await openWindow('main');
    const pop = await openWindow('popover');

    await main.store.getState().addTask({ title: '主窗口新任务' });
    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '菜单栏待办' });
    await settle();
    await main.store.getState().flushPersist(true);

    closeWindow(main);
    closeWindow(pop);
    const reopened = await openWindow('main');
    const { tasks } = reopened.store.getState();
    expect(named(tasks, '主窗口新任务')).toHaveLength(1);
    expect(named(tasks, '菜单栏待办')).toHaveLength(1);
  });

  it('主窗口改了任务标题还没保存，菜单栏用旧数据完成它；新标题和完成状态都保留', async () => {
    const target = seed.tasks.find((t) => !t.done && t.projectId && t.recurrence === 'none')!;
    const main = await openWindow('main');
    const pop = await openWindow('popover');

    await main.store.getState().updateTask(target.id, { title: '改过的标题' });
    await pop.store.getState().toggleTaskDone(target.id);
    await settle();
    await main.store.getState().flushPersist(true);

    closeWindow(main);
    closeWindow(pop);
    const reopened = await openWindow('main');
    const task = reopened.store.getState().tasks.find((t) => t.id === target.id)!;
    expect(task.title).toBe('改过的标题');
    expect(task.done).toBe(true);
  });

  it('主窗口不在时菜单栏照常操作：不写快照，重新读取仍看得到；主窗口启动后补写，每条只算一次', async () => {
    const initial = db.snapshot;
    const [doneTarget, focusA, focusB] = seed.tasks.filter((t) => !t.done && t.projectId && t.recurrence === 'none');
    const project = seed.projects.find((p) => p.status !== 'done')!;
    const sessionsBefore = seed.focusSessions.length;

    const pop = await openWindow('popover');
    const p = () => pop.store.getState();
    await p().applyPersonalTodoAction({ kind: 'add', title: '菜单栏待办' });
    await p().applyPersonalTodoAction({ kind: 'add', title: '要归入的待办' });
    const toAssign = named(p().tasks, '要归入的待办')[0];
    await p().applyPersonalTodoAction({ kind: 'assign', taskId: toAssign.id, projectId: project.id, milestoneId: null });
    await p().toggleTaskDone(doneTarget.id);
    await p().logQuickWin('计划外的事', null, 15);
    await p().toggleSound();
    await p().startFocus(focusA.id, 'stopwatch');
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await p().setFocusTarget(focusB.id);
    await p().resetFocusTimer();
    await settle();

    // 菜单栏不写快照
    expect(db.snapshot).toBe(initial);

    const check = (s: Pick<SandglassSnapshot, 'tasks' | 'focusSessions' | 'settings'>) => {
      expect(named(s.tasks, '菜单栏待办')).toHaveLength(1);
      expect(named(s.tasks, '要归入的待办')[0]).toMatchObject({ projectId: project.id, personalTodoLane: null, scheduledDate: '2026-12-01' });
      expect(s.tasks.find((t) => t.id === doneTarget.id)!.done).toBe(true);
      expect(named(s.tasks, '计划外的事')).toHaveLength(1);
      expect(s.settings.soundMode).toBe('sand');
      expect(s.focusSessions.filter((f) => f.taskId === focusA.id && f.durationMinutes === 3)).toHaveLength(1);
      expect(s.focusSessions).toHaveLength(sessionsBefore + 2);
      expect(s.tasks.find((t) => t.id === focusA.id)!.actualMinutes).toBe(focusA.actualMinutes + 3);
    };

    // 菜单栏重新读取：快照 + 队列
    closeWindow(pop);
    const pop2 = await openWindow('popover');
    check(pop2.store.getState());

    // 主窗口启动：补写并清空队列
    const main = await openWindow('main');
    await settle();
    check(main.store.getState());
    check(savedSnapshot());
    expect(db.outbox).toHaveLength(0);

    // 再收到一次同步也不会重复
    main.mod.onWindowSync('popover');
    await settle();
    check(main.store.getState());
    check(savedSnapshot());
  });

  it('补写后保存失败：操作留在队列；恢复后再保存，数据正确且不重复', async () => {
    const main = await openWindow('main');
    const pop = await openWindow('popover');
    db.failSaves = true;

    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '第一条' });
    await settle();
    expect(db.outbox).toHaveLength(1);
    expect(named(main.store.getState().tasks, '第一条')).toHaveLength(1);
    expect(main.store.getState().toast).toContain('保存失败');

    await pop.store.getState().applyPersonalTodoAction({ kind: 'add', title: '第二条' });
    await settle();
    expect(db.outbox).toHaveLength(2);

    db.failSaves = false;
    main.mod.onWindowSync('popover');
    await settle();
    expect(db.outbox).toHaveLength(0);
    for (const s of [main.store.getState(), savedSnapshot()]) {
      expect(named(s.tasks, '第一条')).toHaveLength(1);
      expect(named(s.tasks, '第二条')).toHaveLength(1);
    }
  });
});
