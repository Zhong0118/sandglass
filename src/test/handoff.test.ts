import { afterEach, beforeEach, expect, it } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { captureResumeLinks } from '../domain/resume';
import { handleAgentRequest } from '../platform/agentService';
import { timerService } from '../platform/timerService';
import { snapshotForBackup } from '../store/persistence';
import { useSandglassStore } from '../store/useSandglassStore';
import { agentFixture } from './agentFixture';

const get = useSandglassStore.getState;
const initial = get();
const { data, projectId } = agentFixture();
const project = { project_id: projectId };
const task = { task_id: 'child' };
const personal = { resumeNote: '周五找导师', resumeTaskId: 'parent', resumeNoteId: 'note', resumeDeliverableId: 'pdf' };
const refs = [{ kind: 'task', id: 'child' }, { kind: 'deliverable', id: 'form' }];
const call = (method: string, args: object, client = 'Codex') =>
  handleAgentRequest(method, { ...args }, { generation: 1, expiresAt: Date.now() + 10000, client });

beforeEach(async () => {
  const [a, b] = structuredClone(data.projects);
  Object.assign(a, personal);
  a.deliverables[0].title = b.deliverables[0].title = '终稿';
  useSandglassStore.setState({ ...data, projects: [a, b], phase: 'ready', timer: await timerService().reset(),
    tasks: [...data.tasks, { ...data.tasks[0], id: 'foreign', projectId: b.id }],
    notes: [...data.notes, { ...data.notes[0], id: 'foreign-note', projectId: b.id }] });
});

afterEach(async () => {
  await timerService().reset();
  useSandglassStore.setState(initial, true);
});

it('跨项目同名交付物、失效 ID、越界锚点和错误交接用途整次拒绝', async () => {
  const before = await call('get_project', project);
  const original = await call('get_task', task);
  for (const deliverable_id of ['other', '终稿', 'missing']) {
    await expect(call('add_task', { ...project, title: '不应新增', deliverable_id })).rejects.toThrow('deliverable_id');
    await expect(call('update_task', { ...task, title: '不应改名', deliverable_id })).rejects.toThrow('deliverable_id');
  }
  await expect(call('add_task', { title: '无项目', deliverable_id: 'form' })).rejects.toThrow('project_id');
  for (const fields of [{ resume_task_id: 'foreign' }, { resume_note_id: 'foreign-note' },
    { resume_deliverable_id: 'other' }, { resume_task_id: 'missing' }, { resume_note_id: 'missing' }, { resume_deliverable_id: 'missing' }]) {
    await expect(call('update_project', { ...project, ...fields, title: '不应改名', resume_note: '不应写入', status: 'done' })).rejects.toThrow('resume_');
  }
  for (const fields of [{}, { ...project, note_id: 'note' }, { ...project, purpose: 'unknown' },
    { ...project, refs: [...refs, { kind: 'task', id: 'foreign' }] }, { ...project, refs: [{ kind: 'deliverable', id: 'other' }] }]) {
    await expect(call('write_note', { purpose: 'handoff', content: '不应写入', ...fields })).rejects.toThrow();
  }
  expect(await call('get_task', task)).toEqual(original);
  expect(await call('get_project', project)).toEqual(before);
  expect(get().confirmDialog).toBeNull();
  expect(get().activity).toHaveLength(0);
});

it('跨阶段关联不移动任务，省略保留，null 和空串解除，写入回执与两处读取相符', async () => {
  const phase = data.projects[0].milestones.find(m => m.id !== data.tasks[0].milestoneId)!;
  const created = await call('add_task', { ...project, title: '复核', phase_id: phase.id, deliverable_id: 'form' }) as { id: string };
  const id = { task_id: created.id };
  const expected = { id: created.id, phaseId: phase.id, deliverableId: 'form' };
  expect(created).toMatchObject(expected);
  expect(await call('update_task', { ...id, title: '复核数据' })).toMatchObject(expected);
  expect(await call('get_task', id)).toMatchObject(expected);
  expect(await call('get_project', project)).toMatchObject({ openTasks: expect.arrayContaining([expect.objectContaining(expected)]) });
  for (const deliverable_id of [null, '']) {
    expect(await call('update_task', { ...id, deliverable_id })).toMatchObject({ phaseId: phase.id, deliverableId: null });
    expect(await call('get_task', id)).toMatchObject({ deliverableId: null });
    expect(await call('update_task', { ...id, deliverable_id: 'form' })).toMatchObject(expected);
  }
  const loose = await call('add_task', { title: '无项目' }) as { id: string };
  expect(loose).toMatchObject({ deliverableId: null });
  await expect(call('update_task', { task_id: loose.id, title: '不改', deliverable_id: 'form' })).rejects.toThrow('project_id');
  expect(await call('get_task', { task_id: loose.id })).toMatchObject({ title: '无项目' });
});

it('旧调用兼容保存有效项目字段和交接提议，仅关联显式指定的任务与交付物', async () => {
  const result = await call('update_project', { ...project, title: '改名', resume_note: '核对实验',
    resume_task_id: 'child', resume_deliverable_id: 'form', resume_note_id: 'note' });
  expect(result).toMatchObject({ resumeApplied: false, handoffNoteId: get().notes[0].id, title: '改名' });
  expect(get().notes[0]).toMatchObject({ purpose: 'handoff', content: '核对实验', refs });
  expect(await call('get_project', project)).toMatchObject({ ...personal, latestHandoff: { agent: 'Codex', refs } });
});

it('只采纳本项目交接，保留首行 500 字并在正文清空后回退到标题', async () => {
  await get().adoptHandoffAsResume(projectId, 'note');
  expect(get().projects[0]).toMatchObject(personal);
  await call('write_note', { ...project, purpose: 'handoff', title: '按标题接续', content: '测'.repeat(501) });
  const { id } = get().notes[0];
  await get().adoptHandoffAsResume(data.projects[1].id, id);
  expect(get().projects[1].resumeNoteId).not.toBe(id);
  await get().adoptHandoffAsResume(projectId, id);
  expect(get().projects[0]).toMatchObject({ resumeNote: '测'.repeat(500), resumeTaskId: null, resumeDeliverableId: null });
  await get().updateNote(id, { content: '  ' });
  await get().adoptHandoffAsResume(projectId, id);
  expect(get().projects[0].resumeNote).toBe('按标题接续');
});

it('两位助手分别收尾，子步骤全勾仍待核验，备份重载后再由本人采纳有效关联', async () => {
  const phases = get().projects[0].milestones;
  for (const client of ['Codex', 'Claude Code']) {
    await call('claim_task', task, client);
    await call('add_subtasks', { ...task, steps: [client] }, client);
    const step = get().tasks[0].subtasks.at(-1)!;
    await call('update_subtask', { ...task, subtask_id: step.id, done: true }, client);
    await call('update_task', { ...task, board_status: 'review' }, client);
    await call('write_note', { ...project, purpose: 'handoff', title: client, content: '\n实验成果 ' + client + '\n缺口待核实', refs }, client);
  }
  const restored = normalizeSnapshot(JSON.parse(JSON.stringify(await snapshotForBackup(get))));
  useSandglassStore.setState(restored);
  expect(await call('get_task', task)).toMatchObject({ board: 'review', done: false, subtasks: '2/2' });
  expect(get().projects[0]).toMatchObject({ ...personal, milestones: phases });
  expect(get().projects[0].deliverables[0].status).toBe('review');
  expect(await call('search_notes', { ...project, purpose: 'handoff' })).toHaveLength(2);
  expect(await call('search_notes', project)).toHaveLength(3);
  expect(JSON.stringify(get().activity)).not.toContain('实验成果');
  expect(captureResumeLinks(get().projects[0], restored, null).resumeNoteId).toBe('note');
  const [latest, earlier] = get().notes;
  expect(await call('get_project', project)).toMatchObject({ ...personal, latestHandoff: { id: latest.id, agent: 'Claude Code' } });
  await get().adoptHandoffAsResume(projectId, latest.id);
  expect(get().projects[0]).toMatchObject({ resumeNote: '实验成果 Claude Code', resumeNoteId: latest.id, resumeTaskId: 'child', resumeDeliverableId: 'form' });
  useSandglassStore.setState({ tasks: get().tasks.slice(1), projects: [{ ...get().projects[0], deliverables: get().projects[0].deliverables.slice(1) }] });
  await get().adoptHandoffAsResume(projectId, earlier.id);
  expect(get().projects[0]).toMatchObject({ resumeNote: '实验成果 Codex', resumeNoteId: earlier.id, resumeTaskId: null, resumeDeliverableId: null });
});

it('本人计时和暂停均不允许外部抢占、控制、补时，接取仍成功', async () => {
  await get().startFocus('parent', 'pomodoro', 35);
  const sessions = get().focusSessions;
  const reviews = get().dailyReviews;
  for (const running of [true, false]) {
    if (!running) await get().setFocusRunning(false);
    const before = get().timer;
    expect(await call('claim_task', { ...task, start_focus: true })).toMatchObject({ boardStatus: 'doing', focusStarted: false, warning: expect.any(String) });
    for (const action of ['pause', 'resume', 'finish', 'start']) {
      await expect(call('focus', { action, ...task, minutes: 25 }, 'Claude Code')).rejects.toThrow();
    }
    await expect(call('log_unplanned', { title: '机器耗时', minutes: 10 })).rejects.toThrow('补记');
    expect(await timerService().get()).toEqual(before);
    expect(get().timer).toMatchObject({ running, taskId: 'parent', targetSeconds: 2100 });
    expect(get().focusSessions).toEqual(sessions);
    expect(get().dailyReviews).toEqual(reviews);
    expect(get().tasks.some(t => t.title === '机器耗时')).toBe(false);
  }
});

it('菜单栏先启动、主窗口尚未收到事件，旧版本也不能抢占或补记', async () => {
  const timer = await timerService().start('parent', 'pomodoro', 1500);
  expect(get().timer.running).toBe(false);
  await expect(call('focus', { ...task, action: 'start' })).rejects.toThrow('计时器已变化');
  await expect(call('log_unplanned', { title: '机器耗时', minutes: 10 })).rejects.toThrow('补记');
  expect(await call('claim_task', { ...task, start_focus: true })).toMatchObject({ focusStarted: false, warning: expect.any(String) });
  expect(await timerService().get()).toEqual(timer.state);
  expect(get().focusSessions).toEqual(data.focusSessions);
});

it('空闲受托开钟、控制及补记实际投入保留来源，过期版本不能结束后来轮次', async () => {
  await call('focus', { ...task, action: 'start', minutes: 25 });
  expect(get().timer).toMatchObject({ agentStarted: true, targetSeconds: 1500 });
  expect(get().activity[0]).toMatchObject({ agent: 'Codex', object: 'focus' });
  const rev = get().timer.revision;
  expect(await call('focus', { action: 'pause' })).toMatchObject({ state: 'paused' });
  await expect(call('focus', { action: 'start' }, 'OpenCode')).rejects.toThrow();
  expect(await call('focus', { action: 'resume' })).toMatchObject({ state: 'running' });
  await expect(timerService().finish(rev)).rejects.toThrow('计时器已变化');
  expect(await call('focus', { action: 'finish' })).toMatchObject({ state: 'idle' });
  await call('log_unplanned', { ...project, title: '实际投入', minutes: 10 }, 'OpenCode');
  expect(get().focusSessions).toContainEqual(expect.objectContaining({ source: 'manual', durationMinutes: 10 }));
  expect(get().activity).toContainEqual(expect.objectContaining({ title: '实际投入', agent: 'OpenCode' }));
  expect(get().confirmDialog).toBeNull();
  await get().startFocus('child');
  await expect(timerService().setRunning(false, rev)).rejects.toThrow();
  await expect(call('focus', { action: 'finish' })).rejects.toThrow('本人');
});
