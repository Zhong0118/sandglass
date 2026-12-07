import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { timerService } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';

const store = useSandglassStore;
const initial = store.getState();
const seed = createSeedSnapshot();
const [paper, crm] = seed.projects;
const lab = { ...crm, id: 'lab', title: '丙实验', resumeNote: '丙原文' };
const report = paper.deliverables[0];
const task = { ...seed.tasks[0], id: 'write', projectId: paper.id, deliverableId: report.id, title: '写论文', done: false };
const build = { ...task, id: 'build', projectId: crm.id, deliverableId: null, title: '搭建服务' };
const experiment = { ...task, id: 'experiment', projectId: lab.id, deliverableId: null, title: '跑实验' };
const note = { ...seed.notes[0], projectId: paper.id, title: '实验笔记', updatedAt: 1 };
const field = () => screen.getByRole('textbox', { name: /· 上次停在$/ });
const noPrompt = () => expect(screen.queryByRole('textbox', { name: /· 上次停在$/ })).toBeNull();
// 每轮专注以开始时刻区分，测试里两轮之间要让时间往前走。
const start = (id: string) => { vi.setSystemTime(Date.now() + 60_000); return store.getState().startFocus(id); };
let unsubscribe: () => void;

beforeAll(() => vi.useFakeTimers());
afterAll(() => vi.useRealTimers());
beforeEach(async () => {
  vi.setSystemTime(new Date(2026, 11, 7, 9));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  store.setState({
    ...seed, phase: 'ready', settings: { ...seed.settings, motion: 'reduce' },
    projects: [paper, crm, lab], tasks: [task, build, experiment], notes: [note], focusSessions: [],
    view: 'projects', selectedProjectId: paper.id,
  });
  await timerService().reset();
  unsubscribe = await store.getState().initTimer();
});
afterEach(async () => {
  cleanup();
  unsubscribe();
  await timerService().reset();
  store.setState(initial, true);
});

it('新一轮换了项目才问上一轮的项目，保存时锁定当时的关联，重载后能回到现场', async () => {
  render(<ProjectsView />);
  await act(() => start(task.id));
  noPrompt();
  await act(() => start(build.id));
  expect(field()).toHaveAccessibleName(paper.title + ' · 上次停在');
  expect(field()).toHaveValue(paper.resumeNote);
  fireEvent.change(field(), { target: { value: '先核对图二' } });
  act(() => store.setState({ notes: [...store.getState().notes, { ...note, id: 'later', updatedAt: 2 }] }));
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
  expect(field()).toHaveValue('先核对图二');
  fireEvent.click(screen.getByRole('button', { name: '保存上次停在' }));
  noPrompt();
  await store.getState().flushPersist(true);
  const saved = normalizeSnapshot(JSON.parse(localStorage.getItem('sandglass.snapshot.v3')!));
  expect(saved.projects.map(p => p.resumeNote)).toEqual(['先核对图二', crm.resumeNote, '丙原文']);
  expect(saved.projects[0]).toMatchObject({ resumeTaskId: task.id, resumeNoteId: note.id, resumeDeliverableId: report.id });
  act(() => { store.setState(saved); store.getState().openProject(paper.id); });
  for (const [label, check] of [
    ['任务：写论文', () => expect(store.getState().taskDialog.taskId).toBe(task.id)],
    ['笔记：实验笔记', () => expect(store.getState().pendingNoteId).toBe(note.id)],
    ['交付物：' + report.title, () => expect(screen.getByRole('region', { name: report.title + '验收' })).toBeVisible()],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: label }));
    check();
    act(() => { const s = store.getState(); if (s.taskDialog.open) s.closeTaskDialog(); else s.goBack(); });
    expect(store.getState().selectedProjectId).toBe(paper.id);
  }
});

it('停在乙的页面用 ⌘K 开始甲的任务：提示写明问的是上一轮的丙并预填丙的原文，保存只改丙，换页不问', async () => {
  render(<ProjectsView />);
  await act(() => start(experiment.id));
  act(() => store.getState().openProject(crm.id));
  await act(() => store.getState().moveTaskBoardStatus(build.id, 'review'));
  noPrompt();
  await act(() => start(task.id));
  expect(field()).toHaveAccessibleName('丙实验 · 上次停在');
  expect(field()).toHaveValue('丙原文');
  fireEvent.change(field(), { target: { value: '第二组 seed 还没看' } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(store.getState().projects.map(p => p.resumeNote)).toEqual([paper.resumeNote, crm.resumeNote, '第二组 seed 还没看']);
  act(() => store.getState().openProject(lab.id));
  noPrompt();
});

it('在项目头直接改上次停在，关联今天在这个项目最近一轮的任务', async () => {
  await start(build.id);
  store.getState().openProject(crm.id);
  render(<ProjectsView />);
  fireEvent.click(screen.getByRole('button', { name: '编辑停手现场' }));
  const input = screen.getByRole('textbox', { name: '停手现场' });
  fireEvent.change(input, { target: { value: '继续搭建服务' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(store.getState().projects[1]).toMatchObject({ resumeNote: '继续搭建服务', resumeTaskId: build.id });
});

it('上一轮的项目已归档时不问；关联对象移走或删除后不显示失效入口', async () => {
  const saved = { ...paper, resumeTaskId: task.id, resumeNoteId: note.id, resumeDeliverableId: report.id, deliverables: [] };
  store.setState({ projects: [saved, crm, lab], tasks: [{ ...task, projectId: crm.id }, build, experiment], notes: [{ ...note, projectId: crm.id }] });
  render(<ProjectsView />);
  expect(screen.getByTitle(saved.resumeNote)).toBeVisible();
  for (const name of ['任务：写论文', '笔记：实验笔记', '交付物：' + report.title]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  await act(() => start(experiment.id));
  act(() => store.setState({ projects: [saved, crm, { ...lab, status: 'done' }] }));
  await act(() => start(build.id));
  expect(store.getState().resumePrompt).toBeNull();
});
