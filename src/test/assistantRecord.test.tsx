import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { clearSessionState, setSessionState } from '../hooks/useSessionState';
import { useSandglassStore } from '../store/useSandglassStore';
import { AllTasksView } from '../views/tasks/AllTasksView';
import { TaskBoard } from '../views/projects/TaskBoard';
import { DueView } from '../views/DueView';

const base = useSandglassStore.getState();
const data = createSeedSnapshot();
const project = data.projects.find(p => p.status !== 'done' && p.milestones.length)!;

beforeEach(() => {
  useSandglassStore.setState({ ...base, ...data, phase: 'ready', pendingRow: undefined }, true);
});
afterEach(() => {
  cleanup();
  clearSessionState();
  useSandglassStore.setState(base, true);
});

function located(id: string) {
  expect(document.activeElement?.id).toBe('record-' + id);
  expect(document.activeElement).toHaveAttribute('data-located');
  expect(useSandglassStore.getState().pendingRow).toBeUndefined();
}

it('同页打开到期事项解除冲突筛选，区分同名并展开已经结束的记录', () => {
  const item = { ...data.dueItems[0], title: '同名证书', autoRenew: false, endedAt: null };
  useSandglassStore.setState({ view: 'due', dueItems: [
    item, { ...item, id: 'auto', autoRenew: true }, { ...item, id: 'ended', endedAt: '2026-01-01' },
  ] });
  render(<DueView />);
  fireEvent.click(screen.getByText('自动续费 1'));
  expect(document.getElementById('record-' + item.id)).toBeNull();
  act(() => base.openRecord('due', item.id));
  located(item.id);
  act(() => base.openRecord('due', 'ended'));
  located('ended');
});

it('跳转到具体项目与阶段，并展开看板里较早完成的任务', () => {
  const phase = project.milestones[0].id;
  const task = { ...data.tasks[0], projectId: project.id, milestoneId: phase,
    done: true, boardStatus: 'done' as const, completedAt: Date.now() - 90 * 86_400_000 };
  useSandglassStore.setState({ tasks: [task] });
  base.openRecord('task', task.id);
  expect(useSandglassStore.getState()).toMatchObject({ view: 'projects', selectedProjectId: project.id,
    pendingProjectTarget: { kind: 'tab', tab: 'board', phase } });
  render(<TaskBoard project={project} projectTasks={[task]} milestoneFilter={phase}/>);
  located(task.id);
});

it('临时待办在第二页，自动展开、翻页并定位，失焦后撤下高亮', () => {
  const task = { ...data.tasks[0], projectId: project.id, done: false, boardStatus: 'todo' as const };
  const others = Array.from({ length: 25 }, (_, i) => ({ ...task, id: 'project-' + i }));
  const target = { ...task, id: 'personal', personalTodoLane: 'today' as const, projectId: null, milestoneId: null };
  setSessionState('tasks.query', '没有命中的搜索词');
  useSandglassStore.setState({ tasks: [...others, target] });
  base.openRecord('task', target.id);
  expect(useSandglassStore.getState().view).toBe('tasks');
  render(<AllTasksView />);
  located(target.id);
  expect(document.getElementById('record-project-0')).toBeNull();
  const button = document.activeElement as HTMLElement;
  button.blur();
  expect(button).not.toHaveAttribute('data-located');
});
