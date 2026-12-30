import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeliveryCheckDialog } from '../components/DeliveryCheckDialog';
import { PendingDeliveries } from '../components/Intake';
import { createSeedSnapshot } from '../data/seed';
import { backupPayload } from '../platform/backupService';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore } from '../store/useSandglassStore';
import { snapshotForBackup } from '../store/persistence';
import { normalizeSnapshot, sandglassRepository } from '../data/repository';
import { AgentInputError } from '../domain/agentApi';
import { computeAttention } from '../domain/attention';
import { reviewSource } from '../domain/intake';
import { computeProjectHealth, computeTodayStats } from '../domain/telemetry';
import { handleAgentRequest } from '../platform/agentService';
import { shiftIso, todayIso } from '../utils/date';
import { TaskBoard } from '../views/projects/TaskBoard';
import { AttentionColumn } from '../views/today/AttentionColumn';

const get = useSandglassStore.getState;
const initial = get();
const seed = createSeedSnapshot();
const card = { ...seed.projects[0].deliverables[0], id: 'web', title: '官网', status: 'review' as const, milestoneId: null,
  statusHistory: [], records: [], materialRefs: [], criteria: [], outcomeNote: '', targetDate: null };
const project = { ...seed.projects[0], id: 'site', title: '官网项目', status: 'active' as const, deliverables: [card], milestones: [] };
const paper = { ...project, id: 'paper', title: '论文项目', deliverables: [] };
const current = () => get().projects[0].deliverables[0];
beforeEach(() => {
  useSandglassStore.setState({ ...seed, projects: [project, paper], tasks: [], notes: [], activity: [], pendingActivity: [], phase: 'ready' });
});
afterEach(async () => {
  cleanup();
  await get().flushPersist();
  vi.restoreAllMocks();
  useSandglassStore.setState(initial, true);
});

it('隔离队列可跨项目并存，专注时不唤醒窗口，主动打开原弹窗后仅确认选中项', async () => {
  const show = vi.spyOn(desktopBridge, 'showMainWindow');
  const timer = { ...get().timer, running: true };
  useSandglassStore.setState({ timer });
  const input = { status: 'delivered' as const, outcomeNote: '已校对' };
  const first = get().enqueueDelivery(project, card.id, input, 'Codex');
  expect(get().enqueueDelivery(project, card.id, input, 'Codex')).toEqual(first);
  const second = get().enqueueDelivery(project, null, { ...input, title: '封面' }, 'Claude');
  get().enqueueDelivery(paper, null, { ...input, title: '附录' }, 'Codex');
  expect(get().pendingDeliveries).toHaveLength(3);
  expect(get()).toMatchObject({ timer, toast: null, confirmDialog: null, deliveryCheck: null });
  expect(show).not.toHaveBeenCalled();
  expect(current()).toBe(card);
  useSandglassStore.setState({ timer: initial.timer });
  render(<><PendingDeliveries projectId={project.id} /><DeliveryCheckDialog /></>);
  expect(screen.getAllByText('去确认交付')).toHaveLength(2);
  fireEvent.click(screen.getAllByText('取消')[0]);
  expect(current()).toBe(card);
  fireEvent.click(screen.getByText('去确认交付'));
  expect(screen.getByRole('dialog', { name: '确认交付' })).toBeTruthy();
  expect(get().projects[0].deliverables).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '确认交付' }));
  await waitFor(() => expect(get().pendingDeliveries).toHaveLength(1));
  expect(get().projects[0].deliverables[1]).toMatchObject({ id: second.id, status: 'delivered', outcomeNote: '已校对' });
  expect(get().projects[0].deliverables[1].records).toHaveLength(1);
  expect(get().pendingDeliveries[0].projectId).toBe(paper.id);
  expect(screen.queryByText('去确认交付')).toBeNull();
});

const tasks = ['复算', '配图', '校对'].map((title, i) => ({ ...seed.tasks[0], title, id: 't' + i, projectId: paper.id,
  milestoneId: null, deliverableId: null, boardStatus: 'review' as const, done: false, completedAt: null, notes: '原说明',
  waitingFor: null, waitingOn: null, recurrence: 'none' as const, subtasks: [], personalTodoLane: null }));
const waiting = { ...tasks[2], projectId: project.id, boardStatus: 'todo' as const, waitingFor: card.title,
  waitingOn: { kind: 'deliverable' as const, projectId: project.id, id: card.id } };
const draft = { project_id: project.id, deliverable_id: card.id, status: 'delivered', confirm_incomplete: true,
  criteria: [{ title: '发布检查' }, { title: '校对通过', checked: true }], outcome_note: '发布版本',
  materials: [{ name: '官网链接', kind: 'link' as const, value: 'https://example.org/site', evidence: true }] };
const context = () => ({ client: 'codex-cli', generation: 1, expiresAt: Date.now() + 10000 });
const send = (args: object = {}) => handleAgentRequest('update_deliverable', { ...draft, ...args }, context()) as Promise<{ pendingId: string }>;
const approve = (id: string) => get().confirmPendingDelivery(id, { confirmation: { note: '确认', files: [] } });
const enable = { ...seed.settings, agentApiEnabled: true };

function home() {
  const { projects, tasks } = get();
  const health = computeProjectHealth(projects, tasks, []);
  return <AttentionColumn health={health} tasks={tasks} todayStats={computeTodayStats(tasks, projects, [], 1)} lookaheadDays={3} variants={{}} />;
}

it('纯手工先返工、再逾期待验收，展开定位核验任务，只完成其中一项', async () => {
  const thesis = { ...paper, deliverables: [{ ...card, id: 'final', title: '论文', status: 'rework' as const }] };
  const web = { ...project, deliverables: [{ ...card, targetDate: shiftIso(todayIso(), -2) }] };
  useSandglassStore.setState({ projects: [web, thesis], tasks });
  const rows = computeAttention(computeProjectHealth(get().projects, tasks, []), tasks, todayIso(), 3);
  expect(rows.map(r => r.reasons.map(q => q.kind))).toEqual([['rework', 'task_review', 'task_review', 'task_review'], ['deliverable_overdue']]);
  const view = render(<>{home()}<PendingDeliveries projectId={paper.id} /></>);
  expect(view.container.textContent).not.toMatch(/助手|Agent|Codex|去确认交付/);
  expect(screen.getByText('交付「官网」已过 2 天 · 待验收')).toBeVisible();
  fireEvent.click(screen.getByText('去验收'));
  expect(get().pendingProjectTarget).toMatchObject({ kind: 'deliverable', id: card.id });
  expect(screen.queryByText('去核验')).toBeNull();
  fireEvent.click(screen.getByText('另有 3 处'));
  fireEvent.click(screen.getAllByText('去核验')[1]);
  expect(get()).toMatchObject({ selectedProjectId: paper.id, pendingRow: { view: 'projects', id: tasks[1].id } });
  view.unmount();
  const board = render(<TaskBoard project={thesis} projectTasks={tasks} milestoneFilter="all" />);
  expect(board.container.textContent).not.toMatch(/助手|Agent|Codex|去确认交付/);
  await act(async () => fireEvent.click(screen.getAllByText('核验通过')[1]));
  expect(get().tasks.map(t => t.boardStatus)).toEqual(['review', 'done', 'review']);
  expect(current().status).toBe('review');
});

it('仅本次状态推进显示来源，退回保留原说明，手动再提交、内置助理及撤销不会继承旧来源', async () => {
  const t = { ...tasks[0], boardStatus: 'doing' as const };
  useSandglassStore.setState({ tasks: [t], settings: enable });
  await handleAgentRequest('update_task', { task_id: t.id, board_status: 'review' }, context());
  const row = get().activity[0];
  expect(reviewSource([row], paper.id, 'task', t.id)).toEqual({ agent: 'Codex', at: row.at });
  expect(reviewSource([row], project.id, 'task', t.id)).toBeUndefined();
  for (const agent of ['流沙助理', '流沙助理 · 撤销', undefined])
    expect(reviewSource([row, { ...row, at: row.at + 1, agent }], paper.id, 'task', t.id)).toBeUndefined();
  const board = render(<TaskBoard project={paper} projectTasks={get().tasks} milestoneFilter="all" />);
  expect(screen.getByText(/Codex ·/)).toBeVisible();
  fireEvent.click(screen.getByText('退回'));
  fireEvent.change(screen.getByLabelText('退回原因'), { target: { value: '写错了' } });
  fireEvent.keyDown(screen.getByLabelText('退回原因'), { key: 'Escape' });
  expect(screen.queryByLabelText('退回原因')).toBeNull();
  expect(screen.getByText('退回')).toHaveFocus();
  fireEvent.click(screen.getByText('退回'));
  expect(screen.getByLabelText('退回原因')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('退回原因'), { target: { value: '补样本' } });
  await act(async () => fireEvent.click(screen.getByText('确认退回')));
  expect(get().tasks[0]).toMatchObject({ notes: '原说明\n退回原因：补样本', boardStatus: 'doing' });
  await act(async () => {
    await get().moveTaskBoardStatus(t.id, 'review');
    await get().flushPersist(true);
  });
  board.rerender(<TaskBoard project={paper} projectTasks={get().tasks} milestoneFilter="all" />);
  expect(screen.queryByText(/Codex/)).toBeNull();
  expect(reviewSource(get().activity, paper.id, 'task', t.id)).toBeUndefined();
});

it.each([true, false])('计时运行 %s 或全屏专注时交接和定稿不干扰，结束后在首页按项目和原对象合并', async running => {
  const timer = { ...get().timer, running };
  const show = vi.spyOn(desktopBridge, 'showMainWindow');
  const active = tasks.slice(0, 2).map(t => ({ ...t, boardStatus: 'doing' as const, projectId: project.id }));
  useSandglassStore.setState({ tasks: [...active, waiting], timer, hyperfocusOpen: !running, settings: enable });
  await Promise.all(active.map(t => handleAgentRequest('update_task', { task_id: t.id, board_status: 'review' }, context())));
  await handleAgentRequest('write_note', { project_id: project.id, title: '交接', content: '待复核', purpose: 'handoff' }, context());
  const result = await send();
  expect(result).toMatchObject({ id: card.id, projectId: project.id, pending: true, status: 'review', message: '尚未交付，请在流沙确认后回读。' });
  expect(await send()).toEqual(result);
  await expect(handleAgentRequest('delete_task', { task_id: waiting.id })).rejects.toThrow(/专注/);
  await expect(handleAgentRequest('update_project', { project_id: project.id, status: 'done', resume_note: '勿写' })).rejects.toThrow(/专注/);
  expect(get().notes).toHaveLength(1);
  expect(get().pendingDeliveries).toHaveLength(1);
  expect(get().timer).toBe(timer);
  expect(get()).toMatchObject({ toast: null, confirmDialog: null, deliveryCheck: null, hyperfocusOpen: !running });
  expect(show).not.toHaveBeenCalled();
  expect(current()).toBe(card);
  expect(get().tasks[2].waitingOn).toEqual(waiting.waitingOn);
  useSandglassStore.setState({ hyperfocusOpen: false, timer: initial.timer });
  render(<>{home()}<DeliveryCheckDialog /></>);
  fireEvent.click(screen.getByText('另有 2 处'));
  expect(screen.getAllByText('去核验')).toHaveLength(2);
  expect(screen.getByText('去验收')).toBeVisible();
  fireEvent.click(screen.getByText('去确认交付'));
  await waitFor(() => expect(screen.getByText('发布版本')).toBeVisible());
  expect(screen.getByText('校对通过')).toBeVisible();
  fireEvent.click(screen.getByText('发布检查'));
  fireEvent.click(screen.getByRole('button', { name: '确认交付' }));
  await waitFor(() => expect(get().pendingDeliveries).toHaveLength(0));
  expect(current()).toMatchObject({ status: 'delivered', outcomeNote: '发布版本',
    records: [{ materials: [{ value: draft.materials[0].value }], criteria: [{ checkedOn: todayIso() }, { checkedOn: todayIso() }] }] });
  expect(get().activity[0]).toMatchObject({ objectId: card.id, agent: 'Codex', action: 'deliver' });
  expect(get().tasks[2].waitingOn).toBeNull();
  expect(get().tasks.every(t => !t.done)).toBe(true);
  expect(await send()).toMatchObject({ pending: false, status: 'delivered' });
  expect(current().records).toHaveLength(1);
});

it('项目头没有待确认时不渲染，超过三条先收起，展开后可以再收', () => {
  const view = render(<PendingDeliveries projectId={project.id} />);
  expect(view.container).toBeEmptyDOMElement();
  act(() => { for (const title of ['甲', '乙', '丙', '丁']) get().enqueueDelivery(project, null, { title, status: 'delivered' }, 'Codex'); });
  expect(screen.getAllByText('去确认交付')).toHaveLength(2);
  fireEvent.click(screen.getByText('另有 2 条待确认'));
  expect(screen.getAllByText('去确认交付')).toHaveLength(4);
  fireEvent.click(screen.getByText('收起'));
  fireEvent.click(screen.getAllByText('取消')[0]);
  expect(screen.getAllByText('去确认交付')).toHaveLength(3);
  expect(screen.queryByText(/另有/)).toBeNull();
});

it('未受理的请求立即报参数错误，不写入、不登记', async () => {
  for (const args of [{ project_id: 'missing' }, { deliverable_id: 'missing' }, { phase_id: 'missing' }, { evidence_note_ids: ['missing'] },
    { materials: [{ id: 'missing' }] }, { materials: [{ ...draft.materials[0], value: 'javascript:bad' }] },
    { criteria: [{ id: 'missing', title: '失效' }] }, { confirm_incomplete: false }]) {
    await expect(send(args)).rejects.toBeInstanceOf(AgentInputError);
  }
  useSandglassStore.setState({ projects: [{ ...project, status: 'done' }] });
  await expect(send()).rejects.toBeInstanceOf(AgentInputError);
  await expect(handleAgentRequest('add_deliverable', { project_id: project.id, title: '归档', status: 'delivered' })).rejects.toBeInstanceOf(AgentInputError);
  expect(get().pendingDeliveries).toHaveLength(0);
  expect(current()).toBe(card);
});

it.each([{ criteria: [{ title: '本人条件' }] }, { materials: [{ ...draft.materials[0], name: '本人材料' }] },
  { title: '本人标题' }, { status: 'in_progress' as const }])('打开前或核对中改动 %j，不能覆盖新版本，取消不留半份清单', async patch => {
  const { pendingId } = await send();
  get().openPendingDelivery(pendingId);
  await get().updateDeliverable(project.id, card.id, patch);
  const edited = current();
  await expect(approve(pendingId)).rejects.toThrow(/已变更/);
  get().closeDeliveryCheck();
  get().openPendingDelivery(pendingId);
  expect(get().deliveryCheck).toBeNull();
  expect(get().toast).toContain('已变更');
  get().cancelPendingDelivery(pendingId);
  expect(current()).toBe(edited);
  expect(current().records).toHaveLength(0);
  expect(get().pendingDeliveries).toHaveLength(0);
});

it('撤权后拒绝已打开的定稿，写盘失败回滚等待关系，重试保留证据，备份不含队列', async () => {
  const note = { ...seed.notes[0], id: 'basis', projectId: project.id, refs: [] };
  useSandglassStore.setState({ tasks: [waiting], notes: [note] });
  const { pendingId } = await send({ evidence_note_ids: [note.id] });
  get().openPendingDelivery(pendingId);
  useSandglassStore.setState({ agentAccess: { enabled: false, info: null, error: null } });
  await expect(approve(pendingId)).rejects.toThrow(/授权/);
  useSandglassStore.setState({ agentAccess: null });
  const saver = vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('已满'));
  await expect(approve(pendingId)).rejects.toThrow(/已满/);
  expect(current()).toBe(card);
  expect(get().tasks[0].waitingOn).toEqual(waiting.waitingOn);
  expect(get().notes[0]).toBe(note);
  expect(get().pendingDeliveries).toHaveLength(1);
  await approve(pendingId);
  expect(current().records).toMatchObject([{ notes: [{ id: note.id }] }]);
  expect(get().tasks[0].waitingOn).toBeNull();
  expect(get().pendingDeliveries).toHaveLength(0);
  expect(saver.mock.calls.at(-1)![0]).not.toHaveProperty('pendingDeliveries');
  expect(saver.mock.calls.at(-1)![0]).not.toHaveProperty('confirmedDeliveries');
});

it('待验收来源只属于本轮，退回后本人重提不复用，过期和临近均只有一项', async () => {
  useSandglassStore.setState({ projects: [{ ...project, deliverables: [{ ...card, status: 'in_progress' }] }], settings: enable });
  await handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, status: 'review' }, context());
  expect(reviewSource(get().activity, project.id, 'delivery', card.id)?.agent).toBe('Codex');
  await get().updateDeliverable(project.id, card.id, { status: 'rework', transitionNote: '重排' });
  await get().updateDeliverable(project.id, card.id, { status: 'review', transitionNote: '已排' });
  expect(reviewSource(get().activity, project.id, 'delivery', card.id)).toBeUndefined();
  await send();
  for (const delta of [-1, 0, 1]) {
    const web = { ...project, deliverables: [{ ...current(), targetDate: shiftIso(todayIso(), delta) }] };
    const rows = computeAttention(computeProjectHealth([web], [], []), [], todayIso(), 3, get().pendingDeliveries);
    expect(rows[0].reasons).toMatchObject([{ kind: delta < 0 ? 'deliverable_overdue' : 'review',
      deliverableId: card.id, requests: [{ id: card.id }] }]);
  }
});

it('新建定稿唯一标识贯穿受理、确认与重发，写盘中回读等清单落盘', async () => {
  const add = () => handleAgentRequest('add_deliverable', {
    project_id: project.id, title: '新成果', status: 'delivered', materials: draft.materials,
  }, context()) as Promise<{ id: string; pendingId: string }>;
  const pending = await add();
  expect(pending).toMatchObject({ pending: true, status: null });
  expect(await add()).toEqual(pending);
  expect(get().projects[0].deliverables).toEqual([card]);
  let finish!: () => void;
  const saver = vi.spyOn(sandglassRepository, 'save').mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  get().openPendingDelivery(pending.pendingId);
  const saving = approve(pending.pendingId);
  await vi.waitFor(() => expect(saver).toHaveBeenCalledOnce());
  const received = vi.fn();
  const read = handleAgentRequest('get_project', { project_id: project.id }).then(received);
  await act(async () => {});
  expect(received).not.toHaveBeenCalled();
  finish();
  await Promise.all([read, saving]);
  expect(received).toHaveBeenCalledWith(expect.objectContaining({ deliverables: expect.arrayContaining([
    expect.objectContaining({ id: pending.id, status: 'delivered' }),
  ]) }));
  expect(await add()).toMatchObject({ id: pending.id, pending: false, status: 'delivered' });
  expect(get().pendingDeliveries).toHaveLength(0);
  expect(get().projects[0].deliverables).toHaveLength(2);
  expect(get().projects[0].deliverables[1].records).toHaveLength(1);
});

it('共享资料换址在主动核对时才询问，等待期间撤权不能写入任一项目', async () => {
  const link = { id: 'link', label: '旧官网', kind: 'other' as const, url: 'https://example.org/old' };
  const site = { ...project, links: [link], deliverables: [{ ...card, materialRefs: [{ id: link.id, evidence: true }] }] };
  const other = { ...paper, links: [{ ...link, id: 'other' }] };
  useSandglassStore.setState({ projects: [site, other], timer: { ...initial.timer, running: true } });
  const materials = [{ ...draft.materials[0], id: link.id }];
  await expect(handleAgentRequest('update_deliverable', { project_id: project.id, deliverable_id: card.id, materials })).rejects.toThrow(/专注/);
  const { pendingId } = await send({ materials });
  expect(get().confirmDialog).toBeNull();
  useSandglassStore.setState({ timer: initial.timer });
  get().openPendingDelivery(pendingId);
  const saving = approve(pendingId);
  expect(get().confirmDialog?.confirmLabel).toBe('一起改');
  useSandglassStore.setState({ agentAccess: { enabled: false, info: null, error: null } });
  get().resolveConfirm(true);
  await expect(saving).rejects.toThrow(/授权/);
  expect(get().projects).toEqual([site, other]);
});

it('关闭本地接口时清空未确认定稿队列并关闭其核对弹窗，保留普通手动验收弹窗', async () => {
  const { pendingId } = await send();
  get().openPendingDelivery(pendingId);
  expect(get().pendingDeliveries).toHaveLength(1);
  expect(get().deliveryCheck?.preview?.request.pendingId).toBe(pendingId);
  await get().configureAgentAccess(false);
  expect(get().pendingDeliveries).toHaveLength(0);
  expect(get().deliveryCheck).toBeNull();
  get().openDeliveryCheck(project.id, card.id);
  await get().configureAgentAccess(false);
  expect(get().deliveryCheck).toMatchObject({ projectId: project.id, deliverableId: card.id });
});

it('外部请求替换验收依据时，确认前后都保留本机隐私关联，排队后失效的引用不可确认', async () => {
  const ref = { kind: 'deliverable' as const, id: card.id, evidence: true };
  const hidden = { ...seed.notes[0], id: 'hidden', projectId: project.id, private: true, refs: [ref] };
  const visible = { ...hidden, private: undefined, id: 'visible' };
  useSandglassStore.setState({ notes: [hidden, visible], settings: enable });
  const stale = await send({ evidence_note_ids: [visible.id] });
  await get().updateNote(visible.id, { private: true });
  get().openPendingDelivery(stale.pendingId);
  expect(get().deliveryCheck).toBeNull();
  const next = await send({ evidence_note_ids: [] });
  get().openPendingDelivery(next.pendingId);
  expect(get().deliveryCheck?.preview?.notes.some(n => n.private)).toBe(false);
  await approve(next.pendingId);
  expect(get().notes.map(n => n.refs)).toEqual([[ref], [ref]]);
});

const queueKey = 'sandglass.pendingDeliveries.v1';
const access = (generation: number) => ({ enabled: true, info: { generation, port: 1234, configPath: 'agent.json' }, error: null });

async function restart(enabled = true) {
  const snapshot = normalizeSnapshot(JSON.parse(JSON.stringify(await snapshotForBackup(get))));
  await get().flushPersist();
  useSandglassStore.setState(initial, true);
  vi.spyOn(sandglassRepository, 'load').mockResolvedValueOnce(snapshot);
  vi.spyOn(desktopBridge, 'setAgentAccess').mockResolvedValueOnce(enabled ? access(42) : { enabled, info: null, error: null });
  await get().hydrate();
  expect(get().phase).toBe('ready');
  expect(get().pendingDeliveries).toEqual([]);
  useSandglassStore.setState({ hyperfocusOpen: true });
  await get().configureAgentAccess(get().settings.agentApiEnabled, true);
  expect(get().hyperfocusOpen).toBe(true);
  useSandglassStore.setState({ hyperfocusOpen: false });
}

it('重启后按本机授权静默恢复多项定稿，重新绑定授权，取消和确认同步清理', async () => {
  const show = vi.spyOn(desktopBridge, 'showMainWindow');
  useSandglassStore.setState({ settings: enable, agentAccess: access(1) });
  const first = await send();
  const second = get().enqueueDelivery(paper, null, { title: '封面', status: 'delivered' }, 'Claude');
  const stored = localStorage.getItem(queueKey)!;
  expect(JSON.parse(stored)).toHaveLength(2);
  expect(stored).not.toMatch(/generation|agent.json|token|expiresAt/);
  expect(backupPayload(await snapshotForBackup(get))).not.toMatch(/pendingDeliveries|agent.json|token|发布版本/);
  await restart();
  expect(get()).toMatchObject({ toast: null, deliveryCheck: null, confirmDialog: null, activity: [], pendingActivity: [],
    pendingDeliveries: [{ pendingId: first.pendingId, generation: 42 }, { id: second.id, generation: 42 }] });
  expect(show).not.toHaveBeenCalled();
  expect(await send()).toEqual(first);
  get().cancelPendingDelivery(second.pendingId!);
  expect(JSON.parse(localStorage.getItem(queueKey)!)).toHaveLength(1);
  get().openPendingDelivery(first.pendingId);
  await approve(first.pendingId);
  expect(current().records).toHaveLength(1);
  expect(localStorage.getItem(queueKey)).toBeNull();
  // 清单已落盘、队列尚未清理就退出，重启不能重新交付或重复新增。
  localStorage.setItem(queueKey, stored);
  await restart();
  expect(get().pendingDeliveries.map(r => r.id)).toEqual([second.id]);
  get().openPendingDelivery(second.pendingId!);
  await approve(second.pendingId!);
  localStorage.setItem(queueKey, stored);
  await restart();
  expect(get().pendingDeliveries).toHaveLength(0);
  expect(localStorage.getItem(queueKey)).toBeNull();
  expect(current().records).toHaveLength(1);
  expect(get().projects[1].deliverables).toHaveLength(1);
});

it.each(['交付物', '材料', '笔记', '阶段'])('重启前手改%s，恢复后保留取消入口，拒绝覆盖', async kind => {
  const link = { id: 'src', kind: 'other' as const, label: '官网', url: 'https://example.org' };
  const phase = seed.projects[0].milestones[0];
  const site = { ...project, links: [link], milestones: [phase], deliverables: [{ ...card, milestoneId: phase.id,
    materialRefs: [{ id: link.id, evidence: true }] }] };
  const note = { ...seed.notes[0], projectId: site.id, refs: [{ kind: 'deliverable' as const, id: card.id }] };
  useSandglassStore.setState({ settings: enable, projects: [site], notes: [note] });
  const { pendingId } = await send();
  useSandglassStore.setState({ projects: [{ ...site,
    ...(kind === '交付物' && { deliverables: [{ ...current(), title: '手改' }] }),
    ...(kind === '材料' && { links: [{ ...link, url: 'https://example.org/new' }] }),
    ...(kind === '阶段' && { milestones: [{ ...phase, title: '新阶段' }] }),
  }], notes: kind === '笔记' ? [{ ...note, updatedAt: note.updatedAt + 1 }] : [note] });
  await restart();
  expect(get().toast).toBeNull();
  get().openPendingDelivery(pendingId);
  expect(get().deliveryCheck).toBeNull();
  expect(get().toast).toContain('取消旧请求');
  get().cancelPendingDelivery(pendingId);
  expect(localStorage.getItem(queueKey)).toBeNull();
});

it.each(['关闭', '删除', '归档'])('重启前%s，移除失效请求，不因再次授权而恢复', async reason => {
  useSandglassStore.setState({ settings: enable });
  await send();
  expect(localStorage.getItem(queueKey)).toBeTruthy();
  if (reason === '删除') useSandglassStore.setState({ projects: [] });
  if (reason === '归档') useSandglassStore.setState({ projects: [{ ...project, status: 'done' }] });
  await restart(reason !== '关闭');
  expect(get().pendingDeliveries).toEqual([]);
  expect(localStorage.getItem(queueKey)).toBeNull();
  await get().configureAgentAccess(true);
  expect(get().pendingDeliveries).toEqual([]);
});

it('恢复只接受完整结构，实际确认时再次检查，撤权后清空本机记录', async () => {
  useSandglassStore.setState({ settings: enable });
  const { pendingId } = await send();
  const [row] = JSON.parse(localStorage.getItem(queueKey)!);
  localStorage.setItem(queueKey, JSON.stringify([null, {}, { ...row, pendingId: 'bad', input: {} },
    { ...row, baseline: 'bad', pendingId: 'bad2' }, row, row, { ...row, pendingId: 'duplicate' }]));
  await restart();
  expect(get().pendingDeliveries).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem(queueKey)!)).toHaveLength(1);
  get().openPendingDelivery(pendingId);
  await get().updateDeliverable(project.id, card.id, { title: '新标题' });
  await expect(approve(pendingId)).rejects.toThrow(/已变更/);
  await get().configureAgentAccess(false);
  expect(localStorage.getItem(queueKey)).toBeNull();
  await get().configureAgentAccess(true);
  expect(get().pendingDeliveries).toEqual([]);
});

it('恢复备份、删除项目、清空数据都同步清掉本机队列', async () => {
  useSandglassStore.setState({ settings: enable, requestConfirm: async () => true });
  await send();
  expect(localStorage.getItem(queueKey)).toBeTruthy();
  const backup = await snapshotForBackup(get);
  expect(await get().importSnapshot(backup)).toMatchObject({ ok: true });
  expect(localStorage.getItem(queueKey)).toBeNull();
  await send();
  expect(await get().deleteProject(project.id)).toBe(true);
  expect(localStorage.getItem(queueKey)).toBeNull();
  get().enqueueDelivery(paper, null, { title: '附录', status: 'delivered' }, 'Claude');
  expect(await get().clearAllData()).toBe(true);
  expect(localStorage.getItem(queueKey)).toBeNull();
  expect(get().pendingDeliveries).toEqual([]);
});

it('菜单栏不读写队列，主窗口移除演示数据后清空队列', async () => {
  useSandglassStore.setState({ ...seed, settings: enable, requestConfirm: async () => true });
  get().enqueueDelivery(seed.projects[0], null, { title: '待核对', status: 'delivered' }, 'Claude');
  const stored = localStorage.getItem(queueKey);
  expect(stored).toBeTruthy();
  const url = location.href;
  try {
    history.replaceState(null, '', '?window=popover');
    get().cancelPendingDelivery(get().pendingDeliveries[0].pendingId);
    await get().configureAgentAccess(true, true);
    expect(get().pendingDeliveries).toEqual([]);
    expect(localStorage.getItem(queueKey)).toBe(stored);
  } finally { history.replaceState(null, '', url); }
  await restart();
  expect(get().pendingDeliveries).toHaveLength(1);
  useSandglassStore.setState({ requestConfirm: async () => true });
  expect(await get().removeDemoData()).toBe(true);
  expect(localStorage.getItem(queueKey)).toBeNull();
  expect(get().pendingDeliveries).toEqual([]);
});

it('本机存储损坏时安静清理，空间不足不向助手回执已入队', async () => {
  localStorage.setItem(queueKey, '{');
  await restart();
  expect(get()).toMatchObject({ pendingDeliveries: [], toast: null, deliveryCheck: null });
  expect(localStorage.getItem(queueKey)).toBeNull();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('QuotaExceededError'); });
  await expect(send()).rejects.toThrow(/无法保存待确认请求/);
  expect(get().pendingDeliveries).toEqual([]);
});
