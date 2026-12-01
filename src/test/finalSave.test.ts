/**
 * R3 覆盖性操作最后一步保存失败：不再提示成功，说明改动没存进数据库。
 * 数据库用内存变量模拟，可切换成写入失败；浏览器环境没有安全备份（R6 单独测）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot, sandglassRepository } from '../data/repository';
import type { SandglassSnapshot } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

const seed = createSeedSnapshot(new Date(2026, 11, 2, 10));
const imported = { ...seed.projects[0], id: 'p-imported', title: '导入的项目' };
const initialStore = useSandglassStore.getState();
const store = () => useSandglassStore.getState();
const LOCKED = 'database is locked';
const NOT_SAVED = '没有存进数据库';

let stored: SandglassSnapshot;
let failSave = false;
/** 重新打开应用时读到的数据 */
const reopen = () => normalizeSnapshot(JSON.parse(JSON.stringify(stored)));

async function confirming<T>(run: () => Promise<T>): Promise<T> {
  const pending = run();
  await vi.waitFor(() => expect(store().confirmDialog).not.toBeNull());
  store().resolveConfirm(true);
  return pending;
}

beforeEach(() => {
  stored = seed;
  failSave = false;
  vi.spyOn(sandglassRepository, 'save').mockImplementation(async (snapshot) => {
    if (failSave) throw new Error(LOCKED);
    stored = JSON.parse(JSON.stringify(snapshot));
  });
  useSandglassStore.setState({ ...seed, phase: 'ready' });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSandglassStore.setState(initialStore, true);
});

describe('R3 最后一步保存失败不提示成功', () => {
  it('导入时保存失败：返回失败并说明没存进数据库，重新打开仍是原来的数据', async () => {
    failSave = true;

    const res = await store().importSnapshot({ projects: [imported], tasks: [] });

    expect(res.ok).toBe(false);
    expect(res.error).toContain(NOT_SAVED);
    expect(res.error).toContain(LOCKED);
    expect(reopen().projects.map((p) => p.id)).toEqual(seed.projects.map((p) => p.id));
  });

  it('恢复写入后再导入一次：返回成功，重新打开读到导入的数据', async () => {
    failSave = true;
    await store().importSnapshot({ projects: [imported], tasks: [] });
    failSave = false;

    expect(await store().importSnapshot({ projects: [imported], tasks: [] })).toEqual({ ok: true });
    expect(reopen().projects.map((p) => p.title)).toEqual(['导入的项目']);
  });

  it('清空、换成演示数据时保存失败：返回 false，提示没存进数据库，不提示成功', async () => {
    failSave = true;
    for (const [run, lead, success] of [
      [() => store().clearAllData(), '已清空，但', '已清空本地数据'],
      [() => store().resetDemoData(), '已换成演示数据，但', '已重置为多项目演示数据'],
    ] as const) {
      expect(await confirming(run)).toBe(false);

      expect(store().toast).toContain(lead);
      expect(store().toast).toContain(NOT_SAVED);
      expect(store().toast).not.toContain(success);
    }
    expect(reopen().projects.map((p) => p.id)).toEqual(seed.projects.map((p) => p.id));
  });

  it('首启选「从空白开始」时保存失败：提示改动没存进数据库', async () => {
    failSave = true;

    await store().completeOnboarding({ startFresh: true });

    expect(store().toast).toContain(LOCKED);
    expect(store().toast).toContain(NOT_SAVED);
  });
});
