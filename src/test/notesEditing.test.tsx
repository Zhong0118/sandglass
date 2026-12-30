/**
 * R1 笔记编辑对象只认用户选中的那篇，不随搜索和筛选结果跳。
 */
import { noteBody, writeNote } from './writing';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';

const snapshot = createSeedSnapshot(new Date(2026, 11, 1, 10));
const base = { ...snapshot.notes[0], projectId: null, refs: [], template: 'quick' as const, literature: undefined };
const noteA = { ...base, id: 'note-a', title: '周会记录', content: '讨论 关键词', updatedAt: 2, createdAt: 2 };
const noteB = { ...base, id: 'note-b', title: '实验日志', content: '关键词 也在这里', updatedAt: 1, createdAt: 1 };
const initialStore = useSandglassStore.getState();

const note = (id: string) => useSandglassStore.getState().notes.find((n) => n.id === id)!;
const search = (value: string) => fireEvent.change(screen.getByLabelText('搜索笔记'), { target: { value } });
const HINT = '正在编辑的笔记不在当前搜索结果里';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  useSandglassStore.setState({ ...snapshot, notes: [noteA, noteB], phase: 'ready', persist: async () => {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSandglassStore.setState(initialStore, true);
});

it('十份外部交接默认折叠，普通笔记顺序与编辑对象不变，展开可逐份编辑', () => {
  const handoffs = Array.from({ length: 10 }, (_, i) => ({ ...base, projectId: snapshot.projects[0].id,
    id: 'h' + i, purpose: 'handoff' as const, title: '实验回执' + i, content: '正文' + i, updatedAt: 10 + i }));
  useSandglassStore.setState({ notes: [...handoffs, noteA, noteB] });
  render(<NotesView />);
  const list = within(screen.getByRole('complementary'));
  const group = list.getByRole('button', { name: '外部交接 10' });
  expect(group).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryAllByText(/实验回执/)).toHaveLength(0);
  expect(list.getAllByText(/^(周会记录|实验日志)$/).map(el => el.textContent)).toEqual(['周会记录', '实验日志']);
  expect(noteBody().state.doc.toString()).toBe(noteA.content);
  fireEvent.click(group);
  expect(list.getAllByText(/实验回执/)).toHaveLength(10);
  for (const h of handoffs) {
    fireEvent.click(list.getByText(h.title));
    expect(noteBody().state.doc.toString()).toBe(h.content);
  }
  writeNote('修订交接');
  expect(note('h9').content).toBe('修订交接');
  expect(note(noteA.id)).toEqual(noteA);
});

it('搜索命中交接时直接摊开，仍可手动收起，清空搜索回到原来的收起状态', () => {
  const handoff = { ...base, id: 'handoff', title: '校对报告', purpose: 'handoff' as const, content: '待补页码' };
  useSandglassStore.setState({ notes: [noteA, noteB, handoff] });
  render(<NotesView />);
  const search = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: '搜索笔记' }), { target: { value } });
  const group = () => screen.getByRole('button', { name: '外部交接 1' });
  search('页码');
  expect(screen.getByRole('button', { name: /校对报告/ })).toBeInTheDocument();
  fireEvent.click(group());
  expect(group()).toHaveAttribute('aria-expanded', 'false');
  search('');
  expect(group()).toHaveAttribute('aria-expanded', 'false');
  search('页码');
  expect(group()).toHaveAttribute('aria-expanded', 'true');
});

it('从项目直达交接原文，自动展开并定位到指定笔记', () => {
  const handoff = { ...base, id: 'handoff', title: '校对报告', purpose: 'handoff' as const, content: '待补页码' };
  useSandglassStore.setState({ notes: [noteA, handoff], pendingNoteId: handoff.id });
  render(<NotesView />);
  expect(screen.getByRole('button', { name: '外部交接 1' })).toHaveAttribute('aria-expanded', 'true');
  expect(noteBody().state.doc.toString()).toBe(handoff.content);
});

it.each([false, true])('历史中恢复旧正文后编辑器同步，另存恢复前内容保留隐私设置（隐藏 %s）', async hidden => {
  if (hidden) useSandglassStore.setState({ notes: [{ ...noteA, private: true }, noteB] });
  render(<NotesView />);
  fireEvent.click(screen.getByRole('button', { name: /周会记录/ }));
  writeNote('修改后的结论');
  fireEvent.click(screen.getByLabelText('版本历史'));
  expect(screen.getByText('讨论 关键词', { selector: 'del' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('恢复为新版'));
  expect(noteBody().state.doc.toString()).toBe(noteA.content);
  expect(note('note-b')).toEqual(noteB);
  fireEvent.click(screen.getByLabelText('版本历史'));
  fireEvent.click(screen.getAllByRole('button', { name: /周会记录/ }).find(b => b.getAttribute('aria-pressed') === 'false')!);
  await act(async () => { fireEvent.click(screen.getByText('另存为笔记')); });
  const copy = useSandglassStore.getState().notes.find(n => n.title === '周会记录 · 副本');
  expect(copy?.content).toBe('修改后的结论');
  expect(copy?.private).toBe(hidden || undefined);
  expect(note('note-a').content).toBe(noteA.content);
});

describe('R1 笔记编辑对象不随搜索结果跳', () => {
  it('搜索后在正文里删掉关键词，继续输入仍然写进原来那篇', () => {
    render(<NotesView />);
    search('关键词');
    fireEvent.click(screen.getByRole('button', { name: /周会记录/ }));

    writeNote('讨论');
    writeNote('讨论，继续写');

    expect(note('note-b').content).toBe('关键词 也在这里');
    expect(note('note-a').content).toBe('讨论，继续写');
    expect(noteBody().state.doc.toString()).toBe('讨论，继续写');
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('选中的笔记在搜索没有结果时仍保留在编辑器里，并提示不在结果里', () => {
    render(<NotesView />);
    fireEvent.click(screen.getByRole('button', { name: /实验日志/ }));
    search('找不到的词');

    expect(screen.getByLabelText('笔记标题')).toHaveValue('实验日志');
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('没有选中任何笔记、搜索也没有结果时，右侧显示空状态，不显示不相关的笔记', () => {
    useSandglassStore.setState({ notes: [] });
    render(<NotesView />);
    act(() => useSandglassStore.setState({ notes: [noteA, noteB] }));
    search('找不到的词');

    expect(screen.queryByLabelText('笔记标题')).toBeNull();
    expect(screen.getByText('没有匹配的笔记')).toBeInTheDocument();
  });

  it('没有选中时显示结果第一篇；开始编辑后就固定在这篇，不再随结果换', () => {
    useSandglassStore.setState({ notes: [] });
    render(<NotesView />);
    act(() => useSandglassStore.setState({ notes: [noteA, noteB] }));
    search('关键词');
    expect(screen.getByLabelText('笔记标题')).toHaveValue('周会记录');

    writeNote('讨论');
    writeNote('讨论，继续写');

    expect(note('note-b').content).toBe('关键词 也在这里');
    expect(note('note-a').content).toBe('讨论，继续写');
  });
});

describe('U3 笔记列表可调宽度', () => {
  it('键盘微调后记住宽度，范围 220–420，双击恢复默认', () => {
    localStorage.removeItem('sandglass.notes.listWidth');
    const { unmount } = render(<NotesView />);
    const handle = screen.getByRole('separator', { name: '调整笔记列表宽度' });
    expect(handle).toHaveAttribute('aria-valuenow', '276');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', '292');
    unmount();

    render(<NotesView />);
    const again = screen.getByRole('separator', { name: '调整笔记列表宽度' });
    expect(again).toHaveAttribute('aria-valuenow', '292');
    for (let i = 0; i < 20; i++) fireEvent.keyDown(again, { key: 'ArrowRight' });
    expect(again).toHaveAttribute('aria-valuenow', '420');
    fireEvent.doubleClick(again);
    expect(again).toHaveAttribute('aria-valuenow', '276');
    localStorage.removeItem('sandglass.notes.listWidth');
  });
});

it('普通笔记置顶优先，同组按时间排列，筛选和隐藏保留正在编辑的笔记', () => {
  const old = { ...noteB, pinned: true, private: true };
  const latest = { ...old, id: 'latest', title: '最新备忘', updatedAt: 3 };
  useSandglassStore.setState({ notes: [noteA, old, latest] });
  render(<NotesView />);
  const list = within(screen.getByRole('complementary'));
  const titles = () => list.getAllByText(/^(最新备忘|周会记录|实验日志)$/).map(el => el.textContent);
  expect(titles()).toEqual(['最新备忘', '实验日志', '周会记录']);
  expect(screen.getByRole('complementary')).not.toHaveTextContent(old.content);
  fireEvent.click(list.getByText('实验日志'));
  const toggle = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  toggle('置顶备忘');
  expect(titles()).toEqual(['最新备忘', '实验日志']);
  toggle('对 AI 和 MCP 隐藏');
  expect(note(old.id)).not.toHaveProperty('private');
  toggle('置顶笔记');
  expect(note(old.id)).not.toHaveProperty('pinned');
  expect(titles()).toEqual(['最新备忘']);
  expect(noteBody().state.doc.toString()).toBe(old.content);
  toggle('全部');
  toggle('置顶笔记');
  toggle('对 AI 和 MCP 隐藏');
  expect(note(old.id)).toMatchObject({ pinned: true, private: true });
  expect(titles()).toEqual(['实验日志', '最新备忘', '周会记录']);
});

it.each([
  ['project', ['置顶', '甲项目', '未关联项目']],
  ['type', ['置顶', '随手记', '会议纪要']],
])('按 %s 排序时置顶单独成组，组标题不重复，展开的交接不再分组', (sort, titles) => {
  const project = { ...snapshot.projects[0], title: '甲项目' };
  const inProject = { ...noteA, projectId: project.id };
  useSandglassStore.setState({ projects: [project], notes: [
    { ...inProject, id: 'p1', pinned: true }, { ...noteB, id: 'p2', pinned: true, template: 'meeting' as const },
    { ...inProject, id: 'n1' }, { ...noteB, id: 'n2', template: 'meeting' as const },
    { ...inProject, id: 'h', title: '交接', purpose: 'handoff' as const },
  ] });
  localStorage.setItem('sandglass.notes.sort', sort);
  const { container } = render(<NotesView />);
  localStorage.removeItem('sandglass.notes.sort');
  fireEvent.click(screen.getByRole('button', { name: '外部交接 1' }));
  expect(Array.from(container.querySelectorAll('aside .sg-label'), el => el.textContent)).toEqual(titles);
});

it('列表行可直接置顶且不换正在编辑的笔记，置顶备忘为空时能新建一条并留在这里', async () => {
  render(<NotesView />);
  const pin = () => within(screen.getByText('实验日志').closest('button')!.parentElement!).getByRole('button', { name: '置顶' });
  fireEvent.click(pin());
  expect(note(noteB.id).pinned).toBe(true);
  expect(pin()).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('笔记标题')).toHaveValue('周会记录');
  fireEvent.click(pin());
  fireEvent.click(screen.getByRole('button', { name: '置顶备忘' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新建随手记并置顶' })); });
  expect(useSandglassStore.getState().notes[0]).toMatchObject({ pinned: true, template: 'quick', projectId: null });
  expect(screen.getByRole('button', { name: '置顶备忘' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('笔记标题')).toHaveValue('未命名随手记');
});

it('隐藏后在正文上方说明范围，取消后收起', () => {
  render(<NotesView />);
  const toggle = () => fireEvent.click(screen.getByRole('button', { name: '对 AI 和 MCP 隐藏' }));
  toggle();
  expect(screen.getByText(/仍在本机明文保存，不替代专业密码管理器/)).toBeInTheDocument();
  toggle();
  expect(screen.queryByText(/仍在本机明文保存/)).toBeNull();
});

it('交接没有隐私开关，创建和直接写入也无法将交接隐藏，普通笔记保留关联', async () => {
  const { addNote, updateNote } = useSandglassStore.getState();
  const handoff = await addNote('quick', { purpose: 'handoff', private: true });
  expect(handoff).not.toHaveProperty('private');
  await updateNote(handoff.id, { private: true });
  expect(note(handoff.id)).not.toHaveProperty('private');
  const refs = [{ kind: 'task' as const, id: snapshot.tasks[0].id }];
  const normal = await addNote('quick', { projectId: snapshot.projects[0].id, refs, pinned: true });
  await updateNote(normal.id, { private: true });
  expect(note(normal.id)).toMatchObject({ refs, pinned: true, private: true });
  useSandglassStore.setState({ pendingNoteId: handoff.id });
  render(<NotesView />);
  expect(screen.queryByRole('button', { name: '对 AI 和 MCP 隐藏' })).toBeNull();
});
