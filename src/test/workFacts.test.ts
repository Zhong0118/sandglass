import { expect, it } from 'vitest';
import { agentFixture } from './agentFixture';
import { modelMaterials, prepareTurn } from '../assistant/answer';
import { reportFor } from '../assistant/insights';
import { queryTasks } from '../domain/workFacts';
import { resolveScope } from '../domain/assistant/scope';
import { getProject, getTask } from '../domain/agentApi';
import { phaseTaskCounts } from '../domain/telemetry';
import { todayIso } from '../utils/date';

const { data, projectId, yesterday } = agentFixture();
const [child, parent] = data.tasks;
const phaseId = child.milestoneId!;
const scope = { projects: [projectId], notes: [] };
const today = todayIso();

it('周期任务仍有工作量，不参与阶段完成率，工作台、本机、模型材料和 MCP 口径一致', () => {
  const snapshot = { ...data, tasks: [
    { ...child, done: true, boardStatus: 'done' as const, completedAt: Date.now() },
    { ...parent, recurrence: 'daily' as const },
  ] };
  const counts = phaseTaskCounts(snapshot.tasks, phaseId);
  expect(counts).toEqual({ done: 1, total: 1 });
  expect(getProject(snapshot, projectId).phases.find(m => m.id === phaseId)?.tasks).toBe('1/1');
  const local = prepareTurn(snapshot, { ...scope, phaseId }, '这个阶段有什么进展？');
  expect(local.text).toContain('已完成 1/1 项任务');
  expect(local.text).toContain('周期 1 项');
  expect(modelMaterials(snapshot, scope).项目资料?.[0]).toMatchObject({ 任务数: 2, 阶段节选: expect.arrayContaining([
    expect.objectContaining({ 非周期任务: 1, 已完成任务: 1 }),
  ]) });
});

it('任务状态与交付状态分开，按日期查排期覆盖跨天任务，截止日单独查询', () => {
  const snapshot = { ...data, tasks: [{ ...child, boardStatus: 'review' as const }, parent] };
  const local = (text: string) => {
    const q = prepareTurn(snapshot, scope, text).report;
    expect(q, text).toBeDefined();
    return reportFor(snapshot, scope, q!, 0);
  };
  const review = local('哪些任务待核验？');
  expect(review.rows).toMatchObject([{ kind: 'task', id: child.id, project: projectId, value: '待核验' }]);
  expect(local('哪些交付物待验收？').rows.map(r => r.id)).toEqual(['form']);
  const last = prepareTurn(snapshot, scope, '哪些交付物待验收？');
  const follow = prepareTurn(snapshot, scope, '那有哪些任务待核验呢？', last);
  expect(follow.report).toMatchObject({ kind: 'tasks', boards: ['review'] });
  expect(local('今天排了哪些任务？').rows.map(r => r.id)).toEqual(['child', 'parent']);
  expect(local('今天哪些任务截止？').rows).toEqual([]);
  expect(local(child.dueDate + ' 哪些任务截止？').rows.map(r => r.id)).toEqual(['child', 'parent']);
  const task = getTask(snapshot, child.id);
  expect(task).toMatchObject({ board: 'review', scheduledDate: yesterday, scheduledEndDate: child.scheduledEndDate,
    dueDate: child.dueDate, fromStep: { taskId: parent.id }, deliverable: { id: 'form' } });
  expect(modelMaterials(snapshot, scope).项目资料?.[0]).toMatchObject({ 任务节选: expect.arrayContaining([
    expect.objectContaining({ 任务: child.title, 状态: '待核验', 安排日期: yesterday, 安排结束: child.scheduledEndDate,
      截止: child.dueDate, 转出自: parent.title, 关联交付物: '待审表格' }),
  ]) });
  expect(today).not.toBe(child.dueDate);
});

it('同名项目、同名任务和同 ID 阶段先按授权取交集，再筛状态、排序、计数和翻页', () => {
  const other = { ...data.projects[1], milestones: data.projects[0].milestones };
  const siblings = ['later', 'earlier', 'sameDay'].map((id, i) => ({
    ...child, id, dueDate: i ? today : child.dueDate, boardStatus: 'review' as const,
  }));
  const outside = { ...siblings[0], projectId: other.id, id: 'secret', dueDate: yesterday };
  const snapshot = { ...data, projects: [data.projects[0], other], tasks: [outside, ...siblings, parent] };
  const view = resolveScope(snapshot, scope);
  const filter = { projectIds: [other.id, projectId], phaseId, boards: ['review' as const],
    date: { field: 'due' as const, from: yesterday, to: child.dueDate! } };
  const first = queryTasks(view, filter, today, { limit: 2 });
  expect(first.meta).toEqual({ total: 3, nextOffset: 2 });
  expect(first.items.map(t => t.id)).toEqual(['earlier', 'sameDay']);
  const last = queryTasks(view, filter, today, { offset: first.meta.nextOffset! });
  expect(last.meta).toEqual({ total: 3, nextOffset: null });
  expect(last.items).toMatchObject([{ id: 'later', projectId, fromStep: { taskId: parent.id } }]);
  expect(queryTasks(snapshot, { ...filter, projectIds: [other.id] }, today).items).toMatchObject([{ id: 'secret' }]);
  for (const query of [{ projectIds: [] }, { projectIds: [other.id] }, { boards: [] }, { taskId: outside.id }, { phaseId: 'gone' }]) {
    expect(queryTasks(view, query, today)).toEqual({ items: [], meta: { total: 0, nextOffset: null } });
  }
});

it('已转出步骤按任务 ID 回查，跨项目依赖不可见时不泄漏快照或来源', () => {
  const other = data.projects[1];
  const hidden = { ...parent, projectId: other.id, title: '范围外来源', milestoneId: null };
  const waitingOn = { kind: 'task' as const, id: hidden.id, projectId: other.id };
  const waiting = { ...child, waitingFor: '旧标题快照', waitingOn, dueDate: yesterday, notes: '任务备注正文' };
  const snapshot = { ...data, tasks: [hidden, waiting] };
  const visible = queryTasks(snapshot, { taskId: child.id }, today).items[0];
  expect(visible).toMatchObject({ waiting: true, waitingOn: { ...waitingOn, title: hidden.title },
    fromStep: { taskId: hidden.id, title: hidden.title, stepId: 's1' }, deliverable: { id: 'form' } });
  expect(getTask(snapshot, child.id)).toMatchObject({ waiting_on: { kind: 'task', id: hidden.id, project_id: other.id },
    waitingFor: hidden.title, fromStep: { taskId: hidden.id }, deliverable: visible.deliverable });
  const result = queryTasks(snapshot, { projectIds: [projectId], waiting: true }, today);
  expect(result.items).toMatchObject([{ id: child.id, waiting: true }]);
  expect(result.items[0].overdueDays).toBeUndefined();
  expect(result.items[0].fromStep).toBeUndefined();
  expect(result.items[0].waitingOn).toBeUndefined();
  const local = prepareTurn(snapshot, { ...scope, taskId: child.id }, '这项任务怎么做？');
  expect(local.text).toContain('等待前置事项');
  expect(JSON.stringify([result, local, modelMaterials(snapshot, scope)])).not.toMatch(/旧标题快照|范围外来源|任务备注正文|parent/);
});

it('无阶段、独立和已归档任务分开处理，按完成时间查历史可包含归档项目', () => {
  const other = { ...data.projects[1], status: 'done' as const };
  const loose = { ...parent, milestoneId: null, deliverableId: null };
  const standalone = { ...loose, id: 'standalone', projectId: null };
  const archived = { ...loose, projectId: other.id, id: 'archived', done: true, boardStatus: 'done' as const, completedAt: Date.now() };
  const snapshot = { ...data, projects: [data.projects[0], other], tasks: [archived, loose, standalone, child,
    { ...standalone, id: 'personal', personalTodoLane: 'today' as const }] };
  expect(queryTasks(snapshot, { phaseId: null }, today).items.map(t => t.id)).toEqual([parent.id, standalone.id]);
  expect(queryTasks(snapshot, { phaseId: null, projectIds: [projectId] }, today).items.map(t => t.id)).toEqual([parent.id]);
  expect(queryTasks(snapshot, { projectIds: [other.id] }, today).meta.total).toBe(0);
  expect(queryTasks(snapshot, { includeArchived: true, date: { field: 'completed', from: today, to: today } }, today)
    .items.map(t => t.id)).toEqual([archived.id]);
  expect(getProject(snapshot, other.id).doneLast7Days.map(t => t.id)).toEqual([archived.id]);
});

it('安排时间按闭区间相交，截止不会填补未排期任务，跨天任务不会重复', () => {
  const end = child.scheduledEndDate!;
  const snapshot = { ...data, tasks: [child, { ...parent, scheduledDate: null, scheduledEndDate: null, dueDate: today }] };
  const ids = (from: string, to: string, field: 'scheduled' | 'due' = 'scheduled') =>
    queryTasks(snapshot, { date: { field, from, to } }, today).items.map(t => t.id);
  for (const day of [yesterday, today, end]) expect(ids(day, day)).toEqual([child.id]);
  expect(ids(yesterday, end)).toEqual([child.id]);
  expect(ids(today, today, 'due')).toEqual([parent.id]);
  expect(ids(end, yesterday)).toEqual([]);
  expect(ids(child.dueDate!, child.dueDate!)).toEqual([]);
});

it('按阶段缩小后不从等待关系带出其他阶段的交付物，待核验不会转成待验收', () => {
  const project = data.projects[0];
  const other = project.milestones.find(m => m.id !== phaseId)!;
  const card = { ...project.deliverables[1], title: '外阶段的稿件', milestoneId: other.id };
  const task = { ...child, waitingFor: '外阶段的稿件', boardStatus: 'review' as const,
    waitingOn: { projectId, kind: 'deliverable' as const, id: card.id } };
  const snapshot = { projects: [{ ...project, deliverables: [project.deliverables[0], card] }], tasks: [task] };
  expect(queryTasks(snapshot, {}, today).items[0].waitingOn?.title).toBe(card.title);
  const scoped = queryTasks(snapshot, { phaseId, boards: ['review'] }, today);
  expect(scoped.items).toMatchObject([{ id: child.id, waiting: true, deliverable: { id: 'form' } }]);
  expect(JSON.stringify(scoped)).not.toContain(card.title);
});

it('关键词不分大小写，阶段只筛任务，保留跨阶段交付物和可见的跨项目转出来源', () => {
  const [project, other] = data.projects;
  const linked = { ...project.deliverables[0], milestoneId: project.milestones.find(m => m.id !== phaseId)!.id };
  const snapshot = { projects: [{ ...project, deliverables: [linked] }, other], tasks: [
    { ...child, notes: 'Check PDF' }, { ...parent, title: 'Pdf', projectId: other.id, milestoneId: null },
  ] };
  expect(queryTasks(snapshot, { query: 'pDf' }, today).items.map(t => t.id)).toEqual([child.id, parent.id]);
  expect(queryTasks(snapshot, { phaseId, query: 'CHECK' }, today).items).toMatchObject([{
    id: child.id, deliverable: { id: linked.id }, fromStep: { taskId: parent.id, projectId: other.id },
  }]);
  expect(queryTasks(snapshot, { query: 'missing' }, today).meta.total).toBe(0);
});
