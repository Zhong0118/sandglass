import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TaskDialog } from '../components/TaskDialog';
import { createSeedSnapshot } from '../data/seed';
import { applyTaskPatch } from '../domain/taskPatch';
import { useSandglassStore } from '../store/useSandglassStore';

const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(new Date(2026, 10, 28, 10));
const task = { ...snapshot.tasks[0], title: '原任务', boardStatus: 'todo' as const, done: false };

beforeEach(() => {
  useSandglassStore.setState({ ...snapshot, tasks: [task], persist: async () => {} });
});

afterEach(() => {
  cleanup();
  useSandglassStore.setState(initialStore, true);
});

function typeDraft(taskId?: string) {
  useSandglassStore.getState().openTaskDialog({ taskId });
  render(<TaskDialog />);
  const title = screen.getByPlaceholderText(/^具体执行任务名称/);
  fireEvent.change(title, { target: { value: '草稿标题' } });
  return title;
}

describe('任务弹窗草稿', () => {
  it('编辑时任务和项目刷新，保留已输入的标题', () => {
    const title = typeDraft(task.id);
    act(() => useSandglassStore.setState(({ projects }) => ({
      tasks: [{ ...task, actualMinutes: task.actualMinutes + 25 }],
      projects: [...projects],
    })));
    expect(title).toHaveValue('草稿标题');
  });

  it('保存标题时保留其他窗口设置的完成状态', async () => {
    typeDraft(task.id);
    act(() => useSandglassStore.setState(({ tasks }) => ({
      tasks: applyTaskPatch(tasks, task.id, { boardStatus: 'done' }).tasks,
    })));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === task.id)).toMatchObject({
      title: '草稿标题', boardStatus: 'done', done: true,
    });
  });

  it('新建时项目刷新，保留已输入的标题', () => {
    const title = typeDraft();
    act(() => useSandglassStore.setState(({ projects }) => ({ projects: [...projects] })));
    expect(title).toHaveValue('草稿标题');
  });

  it('编辑中的任务被删除后保留草稿，保存时提示并关闭弹窗', async () => {
    const title = typeDraft(task.id);
    act(() => useSandglassStore.setState({ tasks: [] }));
    expect.soft(title).toHaveValue('草稿标题');
    await act(async () => { fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true }); });
    expect(useSandglassStore.getState()).toMatchObject({
      tasks: [], taskDialog: { open: false }, toast: '这条任务已经被删除了',
    });
  });

  it('预约时段用 24 小时制输入：930 存成 09:30，不合法的退回原值', async () => {
    useSandglassStore.setState({ tasks: [{ ...task, scheduledDate: null, scheduledStart: null, scheduledEnd: null }] });
    useSandglassStore.getState().openTaskDialog({ taskId: task.id });
    render(<TaskDialog />);
    fireEvent.click(screen.getByRole('button', { name: /预约时段/ }));
    const start = screen.getByRole('textbox', { name: '开始时间' });
    fireEvent.change(start, { target: { value: '930' } });
    fireEvent.blur(start);
    expect(start).toHaveValue('09:30');
    const end = screen.getByRole('textbox', { name: '结束时间' });
    fireEvent.change(end, { target: { value: '25:00' } });
    fireEvent.blur(end);
    expect(end).toHaveValue('');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
    expect(useSandglassStore.getState().tasks[0]).toMatchObject({ scheduledStart: '09:30', scheduledEnd: null });
  });
});
