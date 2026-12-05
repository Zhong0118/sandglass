import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandPalette } from '../components/CommandPalette';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';

const base = useSandglassStore.getState();
const seed = createSeedSnapshot();
const project = seed.projects[0];
const task = { ...seed.tasks[0], id: 'search-task', title: '命令面板焦点任务', done: false, projectId: project.id };
const note = { ...seed.notes[0], title: '迭代记录', content: '长'.repeat(2400) + '最后一轮 Round[42] 通过', projectId: project.id };
const archived = { ...seed.projects[1], status: 'done' as const };
const startFocus = vi.fn(async () => {});
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  startFocus.mockClear();
  useSandglassStore.setState({
    ...seed, projects: [archived, project], tasks: [task], notes: [{ ...note, id: 'archived-note', projectId: archived.id }, note],
    cmdkOpen: true, view: 'projects', selectedProjectId: project.id, phase: 'ready', startFocus,
  });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
  useSandglassStore.setState(base, true);
});
function search(text: string) {
  const input = within(screen.getByRole('dialog', { name: '搜索或命令' })).getByRole('combobox');
  fireEvent.change(input, { target: { value: text } });
  return input;
}

it('搜索长笔记末尾，高亮原文并把归档结果排在后面', () => {
  render(<CommandPalette />);
  const input = search('round[42]');
  const [live, old] = screen.getAllByRole('option');
  expect(live.querySelector('mark')).toHaveTextContent('Round[42]');
  expect(live).toHaveTextContent('最后一轮');
  expect(live).not.toHaveTextContent('已归档');
  expect(old).toHaveTextContent('已归档');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useSandglassStore.getState().pendingNoteId).toBe(note.id);
});

it.each([false, true])('任务回车和修饰键回车分开执行（修饰键 %s）', (metaKey) => {
  render(<CommandPalette />);
  const input = search(task.title);
  fireEvent.keyDown(input, { key: 'Enter', metaKey });
  if (metaKey) {
    expect(useSandglassStore.getState().taskDialog.taskId).toBe(task.id);
    expect(startFocus).not.toHaveBeenCalled();
  } else {
    expect(startFocus).toHaveBeenCalledWith(task.id);
  }
});

it.each(['阶段', '交付物'])('回车打开%s所在项目，焦点到达对应控件', async (type) => {
  const stage = { ...project.milestones[0], title: '定稿定位阶段' };
  const output = { ...project.deliverables[0], milestoneId: stage.id, title: '终稿交付定位' };
  useSandglassStore.setState({ projects: [archived, { ...project, milestones: [stage], deliverables: [output] }], selectedProjectId: archived.id });
  render(<><ProjectsView /><CommandPalette /></>);
  const input = search(type === '阶段' ? stage.title : output.title);
  fireEvent.keyDown(input, { key: 'Enter' });
  if (type === '阶段') expect(await screen.findByRole('heading', { name: stage.title })).toHaveFocus();
  else expect(await screen.findByRole('combobox', { name: `交付物验收状态：${output.title}` })).toHaveFocus();
});

it('搜索已完成的普通任务，中文选词回车保留搜索，⌘↵ 打开详情且任务数量不变', () => {
  useSandglassStore.setState({ tasks: [{ ...task, done: true, boardStatus: 'done', completedAt: Date.now() }] });
  render(<CommandPalette />);
  const input = search(task.title);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
  expect(useSandglassStore.getState().cmdkOpen).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
  expect(useSandglassStore.getState().taskDialog.taskId).toBe(task.id);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
  expect(startFocus).not.toHaveBeenCalled();
});

it('没有详情动作时，输入框和列表按钮的 ⌘↵ 都不执行普通命令', () => {
  render(<CommandPalette />);
  const input = search('当天不存在的唯一名称');
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
  expect(useSandglassStore.getState().cmdkOpen).toBe(true);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
  const option = screen.getByRole('option');
  expect(fireEvent.keyDown(option, { key: 'Enter', ctrlKey: true })).toBe(false);
  expect(useSandglassStore.getState().tasks).toHaveLength(1);
});
