import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/repository';
import { AGENT_TOOLS } from '../domain/agentTools';
import { currentDeliverables, deliveryConfirmations } from '../domain/delivery';
import { AgentInputError, focusStats, getProject, getToday, listDeliverables, listProjects, runAgentRead } from '../domain/agentApi';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 10, 26, 13, 42, 0);
const seed = createSeedSnapshot(now);

describe('Agent 读接口', () => {
  it('列项目带状态、阶段进度与当前阶段，默认不含已归档', () => {
    const done = { ...seed.projects[3], status: 'done' as const, completedAt: now.getTime() };
    const snap = { ...seed, projects: [...seed.projects.slice(0, 3), done] };
    const list = listProjects(snap, {}, now);
    expect(list).toHaveLength(3);
    expect(list[0].progress).toMatch(/^阶段 \d+\/\d+/);
    expect(list[0].currentPhase?.id).toBeTruthy();
    expect(listProjects(snap, { includeArchived: true }, now)).toHaveLength(4);
  });

  it('项目详情可以用名称查，找不到时给出可读的错误', () => {
    const p = getProject(seed, seed.projects[0].title, now);
    expect(p.id).toBe(seed.projects[0].id);
    expect(p.phases.length).toBe(seed.projects[0].milestones.length);
    expect(() => getProject(seed, 'nope', now)).toThrow(AgentInputError);
  });

  it('周二确认、周四返工，在线和离线查同一项目的验收记录，保留原版次', async () => {
    expect(AGENT_TOOLS.find(tool => tool.name === 'get_project')?.inputSchema).toMatchObject({
      required: ['project_id'], properties: { confirmed_from: { type: 'string' }, confirmed_to: { type: 'string' } },
    });
    const tuesday = +new Date(2026, 10, 24, 23, 59);
    const record = { id: 'v2', title: '初版', confirmedAt: tuesday, note: '验收备注不外发', materials: [], notes: [] };
    const card = { ...seed.projects.flatMap(p => p.deliverables)[0], id: 'paper-pdf', title: '论文 PDF',
      status: 'rework' as const, updatedAt: +now, milestoneId: seed.projects[0].milestones[0].id,
      records: [{ ...record, id: 'legacy', confirmedAt: null }, record, { ...record, id: 'v3', confirmedAt: +now }] };
    const project = { ...seed.projects[0], title: '同名', deliverables: [card] };
    const other = { ...seed.projects[1], title: '同名', deliverables: [{ ...card, id: 'other' }] };
    const snap = { ...seed, projects: [project, other] };
    const args = { project_id: project.id, confirmed_from: '2026-11-24', confirmed_to: '2026-11-26', limit: 1 };
    const read = (args: Record<string, unknown>) => runAgentRead(snap, 'get_project', args, now);
    const legacy = read({ project_id: project.id });
    expect(legacy).not.toHaveProperty('confirmations');
    expect(legacy).not.toHaveProperty('paging.confirmations');
    expect(() => read({ ...args, project_id: '同名' })).toThrow(AgentInputError);
    expect(read(args)).toMatchObject({
      deliverables: [{ id: card.id, status: 'rework' }],
      confirmations: [{ recordId: 'v3', version: 3, confirmedAt: +now }],
      paging: { confirmations: { total: 2, nextOffset: 1 } },
    });
    const next = { ...args, offset: 1 };
    const expected = {
      confirmations: [{ projectId: project.id, deliverableId: card.id, phaseId: card.milestoneId, currentStatus: 'rework',
        title: card.title, recordId: 'v2', version: 2, date: '2026-11-24', confirmedAt: tuesday }],
      paging: { confirmations: { total: 2, nextOffset: null } },
    };
    const offline = runAgentRead(normalizeSnapshot(JSON.parse(JSON.stringify(snap))), 'get_project', next, now);
    expect(offline).toMatchObject(expected);
    expect(JSON.stringify(offline)).not.toContain(record.note);
    expect(read({ ...args, confirmed_to: '2026-11-24' })).toMatchObject({ paging: { confirmations: { total: 1 } } });
    expect(read({ project_id: project.id, confirmed_to: '2026-11-23' })).toMatchObject({ confirmations: [] });
    expect(listDeliverables(snap, {}, now)).toContainEqual(expect.objectContaining({ id: card.id, status: 'rework' }));
    const before = useSandglassStore.getState();
    vi.useFakeTimers({ toFake: ['Date'], now });
    try {
      useSandglassStore.setState({ ...snap, phase: 'ready' });
      expect(await handleAgentRequest('get_project', next)).toMatchObject(expected);
    } finally {
      useSandglassStore.setState(before);
      vi.useRealTimers();
    }
  });

  it('按阶段查待验收和确认交付，阶段之外及无阶段的同名卡不参与', () => {
    const p = seed.projects[0];
    const phaseId = p.milestones[0].id;
    const card = { ...seed.projects.flatMap(x => x.deliverables)[0], milestoneId: phaseId, status: 'review' as const,
      records: [{ id: 'v1', title: '初稿', confirmedAt: +now, note: '', materials: [], notes: [] }] };
    const project = { ...p, deliverables: [card, { ...card, id: 'loose', milestoneId: null },
      { ...card, id: 'another', milestoneId: 'elsewhere' }, { ...card, id: 'back', status: 'rework' as const }] };
    expect(currentDeliverables(project, { phaseId, statuses: ['review'] })).toEqual([card]);
    expect(deliveryConfirmations(project, now, { phaseId }).map(e => e.card.id)).toEqual([card.id, 'back']);
  });

  it('状态变化、修改时间和未来记录均不作为确认依据，拒绝无效日期与倒置区间', () => {
    const card = { ...seed.projects.flatMap(p => p.deliverables)[0], status: 'delivered' as const, updatedAt: +now,
      statusHistory: [{ status: 'delivered' as const, date: '2026-11-26' }],
      records: [{ id: 'future', title: '未来', confirmedAt: +now + 1, note: '', materials: [], notes: [] }] };
    const p = { ...seed.projects[0], deliverables: [card] };
    const snap = { ...seed, projects: [p] };
    const read = (from: string, to?: string) => runAgentRead(snap, 'get_project',
      { project_id: p.id, confirmed_from: from, confirmed_to: to }, now);
    expect(read('2026-11-26')).toMatchObject({ confirmations: [], paging: { confirmations: { total: 0 } } });
    expect(listDeliverables(snap, {}, now)).toEqual([]);
    expect(() => read('2026-02-30')).toThrow(AgentInputError);
    expect(() => read('2026-11-26', '2026-11-25')).toThrow(AgentInputError);
  });

  it('今天、交付物、专注统计', () => {
    const today = getToday(seed, now);
    expect(today.date).toBe('2026-11-26');
    expect(today.focusMinutes).toBe(152);
    expect(today.todo.length).toBeGreaterThan(0);
    expect(listDeliverables(seed, {}, now).every((d, i, arr) => i === 0 || (arr[i - 1].targetDate ?? '9999') <= (d.targetDate ?? '9999'))).toBe(true);
    const stats = focusStats(seed, { days: 7 }, now);
    expect(stats.daily).toHaveLength(7);
    expect(stats.totalMinutes).toBe(stats.daily.reduce((a, d) => a + d.minutes, 0));
  });

  it('今天与项目详情按页返回任务，同时保留完整总数', () => {
    const project = seed.projects[0];
    const tasks = Array.from({ length: 120 }, (_, index) => ({
      ...seed.tasks[0],
      id: `page-${index}`,
      projectId: project.id,
      done: false,
      dueDate: '2026-11-25',
    }));
    const snap = { ...seed, tasks };
    expect(getToday(snap, now)).toMatchObject({ overdueCount: 120, paging: { todo: { total: 120, nextOffset: 50 } } });
    expect(getProject(snap, project.id, now).openTasks).toHaveLength(50);
    const next = runAgentRead(snap, 'get_project', { project_id: project.id, limit: 25, offset: 110 }, now);
    expect(next).toMatchObject({
      openTasks: tasks.slice(110).map((t) => expect.objectContaining({ id: t.id })),
      paging: { openTasks: { total: 120, nextOffset: null } },
    });
  });

  it('桥读的是数据库里的原始 JSON：经过 normalizeSnapshot 后同样能读', () => {
    const raw = JSON.parse(JSON.stringify(seed));
    const snap = normalizeSnapshot(raw);
    expect(runAgentRead(snap, 'list_projects', {}, now)).toEqual(runAgentRead(seed, 'list_projects', {}, now));
  });

  it('同名项目按 ID 分开累计专注，未归属的记录仍独立', () => {
    const projects = seed.projects.slice(0, 2).map(p => ({ ...p, title: '验收' }));
    const focusSessions = [projects[0].id, projects[1].id, null, projects[0].id].map((projectId, i) =>
      ({ ...seed.focusSessions[0], projectId, endedAt: now.getTime(), durationMinutes: [10, 20, 5, 15][i] }));
    expect(focusStats({ ...seed, projects, focusSessions }, {}, now).byProject).toEqual([
      { projectId: projects[0].id, project: '验收', minutes: 25 },
      { projectId: projects[1].id, project: '验收', minutes: 20 },
      { projectId: null, project: '（无项目）', minutes: 5 },
    ]);
  });

  it('项目详情返回分组与显式顺延关系，任务保留转出来源', () => {
    const [a, b] = seed.projects;
    const groupName = '组内验收';
    const scheduleLinks = [{ projectId: b.id }];
    const link = { projectId: b.id, milestoneId: b.milestones[0].id };
    const project = { ...a, groupName, scheduleLinks, milestones: [{ ...a.milestones[0], scheduleLinks: [link] }] };
    const fromStep = { taskId: seed.tasks[1].id, index: 0, stepId: 'source' };
    const task = { ...seed.tasks[0], projectId: a.id, fromStep };
    const snap = { ...seed, projects: [project, b], tasks: [task, seed.tasks[1]] };
    expect(listProjects(snap, {}, now).find(p => p.id === a.id)).toMatchObject({ groupName });
    expect(getProject(snap, a.id, now)).toMatchObject({ groupName, scheduleLinks, phases: [{ scheduleLinks: [link] }] });
    expect(runAgentRead(snap, 'get_task', { task_id: task.id }, now)).toMatchObject({ fromStep });
  });
});

describe('Agent 写接口（应用内）', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(), phase: 'ready' });
  });

  it('新建任务默认挂到项目当前阶段', async () => {
    const p = useSandglassStore.getState().projects[0];
    const res = (await handleAgentRequest('add_task', { title: '  补一张消融表 ', project_id: p.title, due_date: '2026-12-01' })) as {
      id: string;
      phaseId: string;
    };
    const task = useSandglassStore.getState().tasks.find((t) => t.id === res.id)!;
    expect(res).toMatchObject({ title: task.title, projectId: p.id, phaseId: task.milestoneId });
    expect(task.title).toBe('补一张消融表');
    expect(task.projectId).toBe(p.id);
    expect(task.milestoneId).toBe(p.milestones.find((m) => !m.done)?.id);
    expect(task.dueDate).toBe('2026-12-01');
  });

  it('参数不对时报错，不改数据', async () => {
    const before = useSandglassStore.getState().tasks.length;
    await expect(handleAgentRequest('add_task', { title: '' })).rejects.toThrow('title');
    await expect(handleAgentRequest('add_task', { title: 'x', due_date: '12/01' })).rejects.toThrow('YYYY-MM-DD');
    await expect(handleAgentRequest('add_task', { title: 'x', project_id: 'nope' })).rejects.toThrow('找不到项目');
    await expect(handleAgentRequest('drop_all', {})).rejects.toThrow('未知');
    expect(useSandglassStore.getState().tasks.length).toBe(before);
  });

  it('完成任务、补记计划外产出、写复盘', async () => {
    const open = useSandglassStore.getState().tasks.find((t) => !t.done && t.recurrence === 'none')!;
    await handleAgentRequest('complete_task', { task_id: open.id });
    expect(useSandglassStore.getState().tasks.find((t) => t.id === open.id)!.done).toBe(true);
    expect(await handleAgentRequest('complete_task', { task_id: open.id })).toMatchObject({ alreadyDone: true });

    const sessions = useSandglassStore.getState().focusSessions.length;
    await expect(handleAgentRequest('log_unplanned', { title: '帮同学看了代码', minutes: 30 }))
      .resolves.toMatchObject({ title: '帮同学看了代码', projectId: null, minutes: 30 });
    expect(useSandglassStore.getState().focusSessions.length).toBe(sessions + 1);
    expect(useSandglassStore.getState().tasks[0]).toMatchObject({ title: '帮同学看了代码', isQuickWin: true, done: true });

    await expect(handleAgentRequest('write_review', { date: '2026-11-20', win: '跑通了基线', mood: 4 }))
      .resolves.toMatchObject({ date: '2026-11-20', winNote: '跑通了基线', mood: 4 });
    const r = useSandglassStore.getState().dailyReviews.find((x) => x.date === '2026-11-20')!;
    expect(r.winNote).toBe('跑通了基线');
    expect(r.mood).toBe(4);
    await expect(handleAgentRequest('write_review', { mood: 9 })).rejects.toThrow('mood');
  });
});
