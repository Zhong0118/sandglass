import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AutoBackupList } from '../components/AutoBackupList';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { useSandglassStore } from '../store/useSandglassStore';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
const initial = useSandglassStore.getState();
const seed = createSeedSnapshot(new Date(2026, 11, 5));
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sandglass-manual-'));
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  invoke.mockImplementation(async (command: string, args: { name: string; contents: string }) => {
    if (command === 'backup_write') return writeFile(join(dir, args.name), args.contents);
    if (command === 'backup_read') return readFile(join(dir, args.name), 'utf8');
    if (command === 'backup_list') return Promise.all((await readdir(dir)).map(async (name) => {
      const info = await stat(join(dir, name));
      return { name, size: info.size, modifiedMs: info.mtimeMs };
    }));
  });
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  useSandglassStore.setState({ ...seed, phase: 'ready', requestConfirm: vi.fn().mockResolvedValue(true) });
});

afterEach(async () => {
  cleanup();
  useSandglassStore.setState(initial, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

it('从设置保存到临时目录，在已展开的列表找到新备份，改名后恢复原项目和任务', async () => {
  render(<AutoBackupList buttonClassName="" />);
  fireEvent.click(screen.getByRole('button', { name: '查看与恢复' }));
  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await screen.findByText('手动备份');
  expect(screen.getByText(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)).toBeVisible();
  useSandglassStore.setState({ projects: seed.projects.map((p) => ({ ...p, title: '备份后的项目' })), tasks: [] });
  fireEvent.click(screen.getByRole('button', { name: '恢复' }));
  await waitFor(() => expect(useSandglassStore.getState().toast).toMatch(/^已恢复/));
  expect(useSandglassStore.getState().requestConfirm).toHaveBeenCalledOnce();
  expect(useSandglassStore.getState().projects).toEqual(seed.projects);
  expect(useSandglassStore.getState().tasks).toEqual(seed.tasks);
  expect((await readdir(dir)).some((name) => name.startsWith('before-import-'))).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await waitFor(() => expect(screen.getAllByText('手动备份')).toHaveLength(2));
});

it('文件写入失败时提示原因，并允许重试', async () => {
  await rm(dir, { recursive: true });
  render(<AutoBackupList buttonClassName="" />);
  fireEvent.click(screen.getByRole('button', { name: '立即备份' }));
  await waitFor(() => expect(useSandglassStore.getState().toast).toMatch(/手动备份失败.*ENOENT/));
  expect(screen.getByRole('button', { name: '立即备份' })).toBeEnabled();
});
