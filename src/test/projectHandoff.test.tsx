import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { useSandglassStore } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';
import { ProjectsView } from '../views/ProjectsView';

const store = useSandglassStore;
const initial = store.getState();
const seed = createSeedSnapshot();
const [paper, crm] = seed.projects;
const report = paper.deliverables[0];
const task = { ...seed.tasks[0], projectId: paper.id, deliverableId: report.id, title: '写论文' };
const note = { ...seed.notes[0], projectId: paper.id, title: '实验笔记', updatedAt: 1 };
const field = () => screen.getByRole('textbox', { name: /下次从哪继续/ });

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  store.setState({
    ...seed, phase: 'ready', settings: { ...seed.settings, motion: 'reduce' },
    projects: [paper, crm], tasks: [task], notes: [note], focusSessions: [],
    view: 'projects', selectedProjectId: paper.id, timer: { ...initial.timer, taskId: task.id, running: true },
  });
});
afterEach(() => { cleanup(); store.setState(initial, true); });

it('切换后保存到离开的项目，锁定当时的三个关联，重载仍能回到现场', async () => {
  render(<ProjectsView />);
  act(() => store.getState().openProject(crm.id));
  expect(store.getState().selectedProjectId).toBe(crm.id);
  fireEvent.change(field(), { target: { value: '先核对图二' } });
  act(() => store.setState({ notes: [...store.getState().notes, { ...note, id: 'later', updatedAt: 2 }] }));
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
  expect(field()).toHaveValue('先核对图二');
  fireEvent.click(screen.getByRole('button', { name: '保存接续说明' }));
  await store.getState().flushPersist(true);
  const saved = normalizeSnapshot(JSON.parse(localStorage.getItem('sandglass.snapshot.v3')!));
  expect(saved.projects.find(p => p.id === paper.id)).toMatchObject({
    resumeNote: '先核对图二', resumeTaskId: task.id, resumeNoteId: note.id, resumeDeliverableId: report.id,
  });
  expect(saved.projects.find(p => p.id === crm.id)?.resumeNote).toBe(crm.resumeNote);
  act(() => { store.setState(saved); store.getState().openProject(paper.id); });
  fireEvent.click(screen.getByRole('button', { name: '跳过' }));
  for (const [label, check] of [
    ['任务：写论文', () => expect(store.getState().taskDialog.taskId).toBe(task.id)],
    ['笔记：实验笔记', () => expect(store.getState().pendingNoteId).toBe(note.id)],
    ['交付物：' + report.title, () => expect(screen.getByRole('region', { name: report.title + '验收' })).toBeVisible()],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: label }));
    check();
    act(() => { const s = store.getState(); if (s.taskDialog.open) s.closeTaskDialog(); else s.goBack(); });
    expect(store.getState().selectedProjectId).toBe(paper.id);
    expect(screen.getByTitle('先核对图二')).toBeVisible();
  }
});

it('同项目切视角不提问，切走可以跳过，保存新一句会覆盖旧的一句', () => {
  render(<ProjectsView />);
  act(() => store.getState().openProjectContext(paper.id));
  expect(screen.queryByRole('textbox', { name: /下次从哪继续/ })).toBeNull();
  act(() => store.getState().openProject(crm.id));
  fireEvent.change(field(), { target: { value: '草稿' } });
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(store.getState().projects[0].resumeNote).toBe(paper.resumeNote);
  act(() => store.getState().openProject(paper.id));
  fireEvent.click(screen.getByRole('button', { name: '跳过' }));
  act(() => store.getState().openProject(crm.id));
  fireEvent.change(field(), { target: { value: '新的下一步' } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(store.getState().projects[0].resumeNote).toBe('新的下一步');
});

it('从交付卡停手，没有专注任务或笔记也能回到刚打开的交付物', () => {
  store.setState({ timer: initial.timer, tasks: [], notes: [] });
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  fireEvent.click(screen.getByRole('button', { name: report.title }));
  act(() => store.getState().openProject(crm.id));
  fireEvent.change(field(), { target: { value: '先复核验收条件' } });
  fireEvent.click(screen.getByRole('button', { name: '保存接续说明' }));
  expect(store.getState().projects[0]).toMatchObject({
    resumeNote: '先复核验收条件', resumeTaskId: null, resumeNoteId: null, resumeDeliverableId: report.id,
  });
});

it('另一窗口结算了移进乙的任务，乙收工或编辑停手现场仍关联乙自己的专注记录', () => {
  const moved = { ...task, projectId: crm.id };
  const build = { ...moved, id: 'build', title: '搭建服务' };
  const recent = { ...seed.focusSessions[0], taskId: moved.id, projectId: paper.id, endedAt: Date.now() };
  store.setState({
    selectedProjectId: crm.id, lastWorkProjectId: crm.id, timer: { ...initial.timer, taskId: moved.id },
    tasks: [moved, build], focusSessions: [recent, { ...recent, id: 'previous', taskId: build.id, projectId: crm.id, endedAt: recent.endedAt - 120_000 }],
  });
  const s = store.getState();
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: crm.id, resumeTaskId: build.id });
  s.resolveResumePrompt(false);
  s.closeEndDay();
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('button', { name: '编辑停手现场' }));
  const input = screen.getByRole('textbox', { name: '停手现场' });
  fireEvent.change(input, { target: { value: '继续搭建服务' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(store.getState().projects.find(p => p.id === crm.id)).toMatchObject({ resumeNote: '继续搭建服务', resumeTaskId: build.id });
});

it('对象移动、删除或归档后不会出现失效入口，已有说明可以保留', () => {
  const saved = { ...paper, resumeTaskId: task.id, resumeNoteId: note.id, resumeDeliverableId: report.id, deliverables: [] };
  store.setState({ projects: [saved, crm], tasks: [{ ...task, projectId: crm.id }], notes: [{ ...note, projectId: crm.id }] });
  render(<ProjectsView />);
  expect(screen.getByTitle(saved.resumeNote)).toBeVisible();
  for (const name of ['任务：写论文', '笔记：实验笔记', '交付物：' + report.title]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  act(() => store.setState({ projects: [{ ...saved, status: 'done' }, crm] }));
  act(() => store.getState().openProject(crm.id));
  expect(screen.queryByRole('textbox', { name: /下次从哪继续/ })).toBeNull();
});

it('在甲查看交付再编辑无关联笔记，保存现场后重载只在甲找回两者', async () => {
  store.setState({ tasks: [], timer: initial.timer, notes: [{ ...note, refs: [] }],
    projects: [paper, { ...crm, resumeDeliverableId: null, resumeNoteId: null }] });
  const ui = render(<ProjectsView/>);
  fireEvent.click(screen.getByRole('tab', { name: /阶段与交付/ }));
  fireEvent.click(screen.getByRole('button', { name: report.title }));
  act(() => store.getState().openNote(note.id));
  ui.rerender(<NotesView/>);
  fireEvent.change(screen.getByRole('textbox', { name: '笔记标题' }), { target: { value: '甲刚编辑的笔记' } });
  act(() => store.getState().openProject(crm.id));
  ui.rerender(<ProjectsView/>);
  fireEvent.change(field(), { target: { value: '继续验收' } });
  fireEvent.click(screen.getByRole('button', { name: '保存接续说明' }));
  await store.getState().flushPersist(true);
  const saved = normalizeSnapshot(JSON.parse(localStorage.getItem('sandglass.snapshot.v3')!));
  expect(saved.projects[0]).toMatchObject({ resumeDeliverableId: report.id, resumeNoteId: note.id });
  expect(saved.projects[1]).toMatchObject({ resumeDeliverableId: null, resumeNoteId: null });
  act(() => { store.setState(saved); store.getState().openProject(paper.id); });
  expect(screen.getByRole('button', { name: '笔记：甲刚编辑的笔记' })).toBeVisible();
  expect(screen.getByRole('button', { name: '交付物：' + report.title })).toBeVisible();
});
