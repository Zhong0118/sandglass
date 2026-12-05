import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { EndDayDialog } from '../components/EndDayDialog';

const initial = useSandglassStore.getState();
afterEach(() => { cleanup(); vi.useRealTimers(); useSandglassStore.setState(initial, true); });

it('周二收工按每项的入列原因处理，保留时段、承诺和星标；保留行不再被批量修改', async () => {
  vi.setSystemTime(new Date(2026, 11, 8, 17));
  const seed = createSeedSnapshot();
  const t = { ...seed.tasks[0], done: false, personalTodoLane: null, isFocus: false, scheduledDate: '2026-12-08', scheduledStart: '09:00', scheduledEnd: '09:45', deferCount: 2 };
  const tasks = [
    { ...t, id: 'draft', title: '周五初稿', dueDate: '2026-12-11' },
    { ...t, id: 'due', title: '周二交付', scheduledDate: null, dueDate: '2026-12-08' },
    { ...t, id: 'star', title: '今日主推', scheduledDate: null, dueDate: null, isFocus: true },
    { ...t, id: 'keep', title: '保留原安排', dueDate: null },
    { ...t, id: 'clear', title: '无硬截止', dueDate: '2026-12-07' },
  ];
  useSandglassStore.setState({ ...seed, tasks, phase: 'ready', persist: async () => {} });
  render(<EndDayDialog onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '保留：保留原安排' }));
  fireEvent.click(screen.getByRole('button', { name: '去掉截止日：无硬截止' }));
  fireEvent.click(screen.getByRole('button', { name: '全部挪到明天' }));
  const [draft, due, star, kept, cleared] = useSandglassStore.getState().tasks;
  expect(draft).toMatchObject({ scheduledDate: '2026-12-09', scheduledStart: '09:00', scheduledEnd: '09:45', dueDate: '2026-12-11', deferCount: 2 });
  expect(due).toMatchObject({ dueDate: '2026-12-09', scheduledDate: null, deferCount: 3 });
  expect(star).toMatchObject({ scheduledDate: '2026-12-09', isFocus: true, dueDate: null, deferCount: 2 });
  expect(kept).toEqual(tasks[3]);
  expect(cleared).toMatchObject({ dueDate: null, deferCount: 2 });
  await waitFor(() => expect(screen.getByText(/周二交付.*顺延 3 次/)).toBeVisible());
  fireEvent.click(screen.getByRole('button', { name: '写今天的复盘' }));
  expect(useSandglassStore.getState().view).toBe('telemetry');
});
