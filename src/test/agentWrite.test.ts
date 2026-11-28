import { beforeEach, describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { createStressSnapshot } from '../data/stressSeed';
import { getProject, getToday, runAgentRead } from '../domain/agentApi';
import { AGENT_INSTRUCTIONS, AGENT_TOOLS, AGENT_WRITE_METHODS } from '../domain/agentTools';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 10, 28, 10, 30);
const st = () => useSandglassStore.getState();
const call = (m: string, a: Record<string, unknown>) => handleAgentRequest(m, a) as Promise<Record<string, unknown>>;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('工具清单', () => {
  it('每个工具都有实现：空参数时报参数错误，而不是「未知的操作」', async () => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready' } as never);
    for (const t of AGENT_TOOLS) {
      const res = await handleAgentRequest(t.name, {}).then(
        () => 'ok',
        (e: Error) => e.message,
      );
      expect(res, t.name).not.toMatch(/未知/);
    }
    expect(AGENT_TOOLS.length).toBeLessThanOrEqual(26);
    expect(AGENT_INSTRUCTIONS).toContain('先读后写');
  });

  it('读结果带算好的结论：逾期天数、阶段超期、顺延次数', () => {
    const s = createStressSnapshot(now);
    const today = getToday(s, now);
    const late = today.todo.find((t) => t.overdueDays);
    expect(late?.overdueDays).toBeGreaterThan(0);
    expect(today.todo.some((t) => (t.deferCount ?? 0) >= 3)).toBe(true);
    expect(today.lateStages.length).toBeGreaterThan(0);
    const p = getProject(s, today.lateStages[0].projectId, now);
    expect(p.phases.find((m) => m.id === today.lateStages[0].phaseId)?.overdueDays).toBe(today.lateStages[0].overdueDays);
  });

  it('汇报与笔记能读；周报默认本周', () => {
    const s = createSeedSnapshot(now);
    const week = runAgentRead(s, 'get_report', { kind: 'week' }, now) as { markdown: string; weekStart: string };
    expect(week.weekStart).toBe('2026-11-23');
    expect(week.markdown).toContain('周报');
    const proj = runAgentRead(s, 'get_report', { kind: 'project', project_id: s.projects[0].title }, now) as { markdown: string };
    expect(proj.markdown.length).toBeGreaterThan(20);
    const found = runAgentRead(s, 'search_notes', {}, now) as Array<{ id: string }>;
    expect(found.length).toBeGreaterThan(0);
    expect((runAgentRead(s, 'get_note', { note_id: found[0].id }, now) as { content: string }).content).toBeTypeOf('string');
  });
});

describe('写：任务', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready', requestConfirm: async () => true } as never);
  });
  const openTask = () => st().tasks.find((t) => !t.done && t.recurrence === 'none' && t.projectId)!;

  it('add_subtasks：追加、跳过重名，数量有上限', async () => {
    const t = openTask();
    const before = t.subtasks.length;
    const res = await call('add_subtasks', { task_id: t.id, steps: ['打开数据目录', '打开数据目录', '列出三个指标'] });
    expect(res.added).toEqual(['打开数据目录', '列出三个指标']);
    expect(st().tasks.find((x) => x.id === t.id)!.subtasks.length).toBe(before + 2);
    await expect(call('add_subtasks', { task_id: t.id, steps: Array(9).fill('x') })).rejects.toThrow('1–8');
  });

  it('update_task：往后挪记顺延；空串清空；改阶段与看板列', async () => {
    const t = openTask();
    useSandglassStore.setState((s) => ({ tasks: s.tasks.map((x) => (x.id === t.id ? { ...x, dueDate: '2026-11-25', deferCount: 0, scheduledDate: '2026-11-28', scheduledStart: '09:00' } : x)) }));
    await call('update_task', { task_id: t.id, due_date: '2026-12-02' });
    expect(st().tasks.find((x) => x.id === t.id)).toMatchObject({ dueDate: '2026-12-02', deferCount: 1, scheduledDate: '2026-11-28' });
    const p = st().projects.find((x) => x.id === t.projectId)!;
    const other = p.milestones.find((m) => m.id !== t.milestoneId)!;
    await call('update_task', { task_id: t.id, due_date: '', scheduled_date: '', board_status: 'review', phase_id: other.id, title: '改个名' });
    expect(st().tasks.find((x) => x.id === t.id)).toMatchObject({ dueDate: null, scheduledDate: null, scheduledStart: null, boardStatus: 'review', milestoneId: other.id, title: '改个名' });
    await expect(call('update_task', { task_id: t.id })).rejects.toThrow('至少改一项');
    await expect(call('update_task', { task_id: t.id, board_status: 'done' })).rejects.toThrow('board_status');
  });

  it('delete_task：弹确认、立即返回，用户确认后才删', async () => {
    const t = openTask();
    const res = await call('delete_task', { task_id: t.id });
    expect(res.pending).toBe(true);
    await flush();
    expect(st().tasks.some((x) => x.id === t.id)).toBe(false);
  });
});

describe('写：项目、阶段、交付物', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready', requestConfirm: async () => true } as never);
  });

  it('create_project 套模板；update_project 改停手现场、阻塞要原因、标完成要确认', async () => {
    const tpl = st().settings.projectTemplates[0];
    const res = await call('create_project', { title: '新课题', template: tpl.name, start_date: '2026-12-01', deadline: '2027-03-01' });
    expect((res.phases as unknown[]).length).toBe(tpl.phases.length);
    await expect(call('create_project', { title: 'x', template: '没有的模板' })).rejects.toThrow('可用的有');

    const id = res.id as string;
    await call('update_project', { project_id: id, resume_note: ' 停在 3.2 节，下次先补图 ' });
    expect(st().projects.find((p) => p.id === id)!.resumeNote).toBe('停在 3.2 节，下次先补图');
    await expect(call('update_project', { project_id: id, status: 'blocked' })).rejects.toThrow('blocked_reason');
    await call('update_project', { project_id: id, status: 'blocked', blocked_reason: '等数据' });
    expect(st().projects.find((p) => p.id === id)).toMatchObject({ status: 'blocked', blockedReason: '等数据' });
    const done = await call('update_project', { project_id: id, status: 'done' });
    expect(done.pending).toBeTruthy();
    await flush();
    expect(st().projects.find((p) => p.id === id)!.status).toBe('done');
    await expect(call('add_task', { title: 'x', project_id: id })).rejects.toThrow('归档');
    await call('update_project', { project_id: id, status: 'active' });
    expect(st().projects.find((p) => p.id === id)!.status).toBe('active');
  });

  it('update_phase：延期默认顺延后续阶段；收尾把任务移到下一阶段', async () => {
    const p = st().projects.find((x) => x.milestones.filter((m) => !m.done).length >= 2)!;
    const [cur, next] = p.milestones.filter((m) => !m.done);
    const newEnd = '2027-01-20';
    const r = await call('update_phase', { project_id: p.id, phase_id: cur.id, end_date: newEnd });
    expect(r.end).toBe(newEnd);
    const after = st().projects.find((x) => x.id === p.id)!;
    expect(after.milestones.find((m) => m.id === next.id)!.date > next.date).toBe(true);

    const open = st().tasks.filter((t) => t.projectId === p.id && t.milestoneId === cur.id && !t.done).length;
    const fin = await call('update_phase', { project_id: p.id, phase_id: cur.id, done: true });
    expect(fin.done).toBe(true);
    expect(fin.movedTasks).toBe(open);
    expect(st().tasks.filter((t) => t.projectId === p.id && t.milestoneId === cur.id && !t.done)).toHaveLength(0);
    await expect(call('update_phase', { project_id: p.id, phase_id: cur.id, start_date: '2030-01-01' })).rejects.toThrow('开始日');
  });

  it('add_phase / add_deliverable / update_deliverable', async () => {
    const p = st().projects[0];
    const ph = await call('add_phase', { project_id: p.id, title: '投稿', start_date: '2027-02-01', end_date: '2027-02-20' });
    expect(ph.title).toBe('投稿');
    await expect(call('add_phase', { project_id: p.id, title: 'x', start_date: '2027-02-10', end_date: '2027-02-01' })).rejects.toThrow('早于');
    const d = await call('add_deliverable', { project_id: p.id, title: '投稿版 PDF', phase_id: '投稿', target_date: '2027-02-20' });
    expect(d.phaseId).toBe(ph.id);
    const u = await call('update_deliverable', { project_id: p.id, deliverable_id: d.id, status: 'delivered', outcome_note: '已提交' });
    expect(u).toMatchObject({ status: 'delivered', outcomeNote: '已提交' });
  });
});

describe('写：笔记与专注', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createSeedSnapshot(now), phase: 'ready' } as never);
  });

  it('write_note：新建带关联；给 note_id 追加不覆盖', async () => {
    const p = st().projects[0];
    const ms = p.milestones[0];
    const n = await call('write_note', { content: '# 组会纪要\n- 结论 A', project_id: p.id, template: 'meeting', refs: [{ kind: 'milestone', id: ms.id }] });
    const note = st().notes.find((x) => x.id === n.id)!;
    expect(note).toMatchObject({ title: '组会纪要', template: 'meeting', projectId: p.id, refs: [{ kind: 'milestone', id: ms.id }] });
    await call('write_note', { note_id: n.id, content: '- 补充 B' });
    expect(st().notes.find((x) => x.id === n.id)!.content).toBe('# 组会纪要\n- 结论 A\n\n- 补充 B');
    await expect(call('write_note', { content: 'x', refs: [{ kind: 'task', id: 'nope' }] })).rejects.toThrow('project_id');
  });

  it('focus：没在计时时暂停会报错', async () => {
    await expect(call('focus', { action: 'pause' })).rejects.toThrow('没有在计时');
    await expect(call('focus', { action: 'jump' })).rejects.toThrow('action');
  });

  it('写方法清单与说明一致', () => {
    for (const m of AGENT_WRITE_METHODS) expect(AGENT_TOOLS.find((t) => t.name === m)!.description).toContain('需要流沙正在运行');
  });
});
