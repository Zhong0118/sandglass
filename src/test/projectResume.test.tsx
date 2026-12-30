import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectTimeline } from '../components/ProjectTimeline';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';

const initial = useSandglassStore.getState();
const seed = createSeedSnapshot();
const project = { ...seed.projects[0], resumeNote: '先核对实验结果', resumeTaskId: null };
const task = { ...seed.tasks[0], title: '核对实验表', projectId: project.id, done: false };
const prompt = '写一句停在哪，下次回来一眼看到';
const saved = () => useSandglassStore.getState().projects[0];
const editor = () => screen.getByRole('textbox', { name: '停手现场' }) as HTMLTextAreaElement;

beforeEach(() => {
  useSandglassStore.setState({
    ...seed, phase: 'ready', view: 'projects', selectedProjectId: project.id, projects: [project],
    tasks: [task], focusSessions: [], timer: { ...initial.timer, taskId: task.id },
    persist: async () => {},
  });
});
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
});

describe('项目头的停手现场', () => {
  it('只显示最近交接，可打开原文并主动采纳，不要求接口仍在线', async () => {
    const handoff = { ...seed.notes[0], projectId: project.id, purpose: 'handoff' as const, title: '第二轮结果',
      content: '\n 对照组待补测 \n结论', refs: [{ kind: 'task' as const, id: task.id }], createdAt: 10 };
    const openNote = vi.fn();
    useSandglassStore.setState({ openNote, notes: [{ ...handoff, createdAt: 9, title: '更早结果', id: 'earlier' }, handoff],
      activity: [{ id: 'evt', at: 10, agent: 'Codex', object: 'note', objectId: handoff.id, projectId: project.id,
        phaseId: null, action: 'create', changes: [], title: handoff.title }] });
    render(<ProjectsView />);
    expect(screen.getByText('外部交接 · Codex')).toBeVisible();
    expect(screen.queryByText('更早结果')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: handoff.title }));
    expect(openNote).toHaveBeenCalledWith(handoff.id, expect.any(Object));
    expect(saved().resumeNote).toBe(project.resumeNote);
    await act(async () => fireEvent.click(screen.getByText('采纳为停手现场')));
    expect(saved()).toMatchObject({ resumeNote: '对照组待补测', resumeNoteId: handoff.id, resumeTaskId: task.id, resumeDeliverableId: null });
  });

  it('采纳后收起交接行、仍可打开原文，改几个字不会再次提示采纳，撤销恢复原来的现场', async () => {
    const own = { ...project, resumeTaskId: task.id };
    const handoff = { ...seed.notes[0], projectId: project.id, purpose: 'handoff' as const, title: '第二轮结果', content: '对照组待补测', refs: [] };
    const openNote = vi.fn();
    useSandglassStore.setState({ openNote, projects: [own], notes: [handoff], activity: [] });
    render(<ProjectsView />);
    const adopt = () => act(async () => fireEvent.click(screen.getByRole('button', { name: '采纳为停手现场' })));
    await adopt();
    expect(screen.queryByRole('button', { name: '采纳为停手现场' })).toBeNull();
    expect(screen.getByText('采纳自外部交接')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '笔记：第二轮结果' }));
    expect(openNote).toHaveBeenCalledWith(handoff.id, expect.any(Object));

    await act(async () => useSandglassStore.getState().toastAction!.run());
    expect(saved()).toMatchObject({ resumeNote: own.resumeNote, resumeTaskId: task.id, resumeNoteId: null });

    await adopt();
    const undo = useSandglassStore.getState().toastAction!;
    fireEvent.click(screen.getByRole('button', { name: '编辑停手现场' }));
    fireEvent.change(editor(), { target: { value: '对照组周五补测' } });
    await act(async () => fireEvent.keyDown(editor(), { key: 'Enter' }));
    expect(saved()).toMatchObject({ resumeNote: '对照组周五补测', resumeNoteId: handoff.id });
    expect(screen.queryByRole('button', { name: '采纳为停手现场' })).toBeNull();
    await act(async () => undo.run());
    expect(saved().resumeNote).toBe('对照组周五补测');
  });

  it('没有外部交接时项目头不多出任何内容', () => {
    useSandglassStore.setState({ notes: [{ ...seed.notes[0], projectId: project.id }] });
    render(<ProjectsView />);
    expect(screen.queryByText(/外部交接/)).toBeNull();
    expect(screen.queryByText(/采纳/)).toBeNull();
  });

  it('接回项目可查看上次专注后助手改过的截止日期，补记工时不影响提醒', () => {
    const now = Date.now();
    const session = { ...seed.focusSessions[0], projectId: project.id, taskId: task.id, endedAt: now - 5000 };
    useSandglassStore.setState({
      projects: [{ ...project, resumeTaskId: task.id }],
      tasks: [{ ...task, waitingOn: null, waitingFor: null }],
      focusSessions: [session, { ...session, id: 'manual', source: 'manual', taskId: '补记', endedAt: now - 1000 }],
      activity: [{ id: 'shift', projectId: project.id, object: 'task', objectId: task.id, title: task.title, phaseId: null,
        agent: 'Codex', action: 'edit', at: now - 2000, changes: [{ field: '截止日期', before: '2026-11-28', after: '2026-11-29' }] }],
    });
    render(<><ProjectsView /><ProjectTimeline /></>);
    fireEvent.click(screen.getByRole('button', { name: /上次专注后.*Codex.*截止日期/ }));
    expect(screen.getByLabelText('记录详情')).toHaveTextContent('2026-11-29');
  });

  it('显示全文；点铅笔后聚焦末尾，回车只保存一次并带上选中的任务', () => {
    const update = vi.fn(initial.updateProject);
    useSandglassStore.setState({ updateProject: update });
    render(<ProjectsView />);
    expect(screen.getByTitle(project.resumeNote)).toHaveTextContent(project.resumeNote);
    fireEvent.click(screen.getByRole('button', { name: '编辑停手现场' }));
    const input = editor();
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(project.resumeNote.length);
    expect(input).toHaveAttribute('maxlength', '500');
    fireEvent.change(input, { target: { value: ' 明天核对\n图表 ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(editor()).toBe(input);
    expect(update).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(saved()).toMatchObject({ resumeNote: '明天核对 图表', resumeTaskId: task.id });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('点原文编辑，Esc 后失焦也不会保存', () => {
    const update = vi.fn(initial.updateProject);
    useSandglassStore.setState({ updateProject: update });
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle(project.resumeNote));
    const input = editor();
    fireEvent.change(input, { target: { value: '取消本次修改' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(screen.getByTitle(project.resumeNote)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('空现场显示提示，点开后可失焦保存；清空原文同时解除关联', () => {
    useSandglassStore.setState({ projects: [{ ...project, resumeNote: '' }] });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole('button', { name: prompt }));
    fireEvent.change(editor(), { target: { value: '从图二开始' } });
    fireEvent.blur(editor());
    expect(saved()).toMatchObject({ resumeNote: '从图二开始', resumeTaskId: task.id });
    fireEvent.click(screen.getByTitle('从图二开始'));
    fireEvent.change(editor(), { target: { value: '  ' } });
    fireEvent.blur(editor());
    expect(saved()).toMatchObject({ resumeNote: '', resumeTaskId: null });
    expect(screen.getByRole('button', { name: prompt })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^接着做/ })).toBeNull();
  });

  it('选词时的 Esc 和回车（229）保留停手草稿，普通回车才保存', () => {
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle(project.resumeNote));
    fireEvent.change(editor(), { target: { value: '继续核对样本' } });
    fireEvent.keyDown(editor(), { key: 'Escape', keyCode: 229 });
    expect(editor()).toHaveValue('继续核对样本');
    fireEvent.keyDown(editor(), { key: 'Enter', keyCode: 229 });
    expect(saved().resumeNote).toBe(project.resumeNote);
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(saved().resumeNote).toBe('继续核对样本');
  });

  it('文字 trim 后没变就退出，不重新绑定任务', () => {
    const update = vi.fn(initial.updateProject);
    useSandglassStore.setState({ updateProject: update });
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle(project.resumeNote));
    fireEvent.change(editor(), { target: { value: ' ' + project.resumeNote } });
    fireEvent.blur(editor());
    expect(update).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: '停手现场' })).toBeNull();
  });

  it('接着做启动关联任务的番茄钟，跳到首页并留下返回项目的记录', async () => {
    useSandglassStore.setState({ projects: [{ ...project, resumeTaskId: task.id }], timer: { ...initial.timer, taskId: null } });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole('button', { name: '接着做：核对实验表' }));
    await waitFor(() => expect(useSandglassStore.getState().timer).toMatchObject({ taskId: task.id, mode: 'pomodoro', running: true }));
    expect(useSandglassStore.getState().view).toBe('today');
    expect(useSandglassStore.getState().backStack).toMatchObject([{ view: 'projects', projectId: project.id }]);
  });

  it.each(['task', 'deliverable', 'text'] as const)('停手后任务进入等待，查看 %s 的来源，不误启动专注', kind => {
    const other = { ...project, id: 'upstream', title: '数据集' };
    const id = kind === 'deliverable' ? other.deliverables[0].id : 'prepare';
    const waitingOn = kind === 'text' ? null : { projectId: other.id, kind, id };
    const openDeliverable = vi.fn(), openTaskDialog = vi.fn(), startFocus = vi.fn();
    useSandglassStore.setState({ projects: [{ ...project, resumeTaskId: task.id }, other],
      tasks: [{ ...task, waitingFor: '数据校验', waitingOn }, { ...task, id: 'prepare', projectId: other.id }],
      openDeliverable, openTaskDialog, startFocus });
    render(<ProjectsView />);
    expect(screen.queryByRole('button', { name: /^接着做/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看等待项：数据校验' }));
    const origin = expect.objectContaining({ projectTarget: expect.objectContaining({ sourceId: 'resume-' + project.id + '-resume' }) });
    if (kind === 'deliverable') expect(openDeliverable).toHaveBeenCalledWith(other.id, id, origin);
    else expect(openTaskDialog).toHaveBeenCalledWith({ taskId: waitingOn?.id ?? task.id, origin });
    expect(startFocus).not.toHaveBeenCalled();
    act(() => useSandglassStore.setState({ tasks: [task] }));
    expect(screen.getByRole('button', { name: /^接着做/ })).toBeInTheDocument();
  });

  it('关联任务完成后隐藏接着做，项目归档后隐藏整行', () => {
    useSandglassStore.setState({ projects: [{ ...project, resumeTaskId: task.id }] });
    render(<ProjectsView />);
    expect(screen.getByRole('button', { name: /^接着做/ })).toBeInTheDocument();
    act(() => useSandglassStore.setState({ tasks: [{ ...task, done: true }] }));
    expect(screen.queryByRole('button', { name: /^接着做/ })).toBeNull();
    expect(screen.getByTitle(project.resumeNote)).toBeInTheDocument();
    act(() => useSandglassStore.setState({ projects: [{ ...project, status: 'done' }] }));
    expect(screen.queryByText('上次停在：')).toBeNull();
    expect(screen.queryByRole('button', { name: prompt })).toBeNull();
  });

  it('资料与设置移除了原来的停手现场输入框', () => {
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole('tab', { name: /资料与设置/ }));
    expect(screen.getByText('项目说明')).toBeInTheDocument();
    expect(screen.queryByText('上次停手位置 / 切入现场备忘')).toBeNull();
    expect(screen.queryByPlaceholderText(/写下上次停在哪里/)).toBeNull();
  });
});
