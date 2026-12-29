import { expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { modelMaterials, modelPrompt, prepareTurn } from '../assistant/answer';
import { insightQuery, reportFor } from '../assistant/insights';
import { planPrompt } from '../assistant/plan';
import { blankScope } from '../assistant/state';
import { shiftIso, todayIso } from '../utils/date';
import { DELIVERABLE_STATUS_LABEL, type DeliverableStatus } from '../domain/types';

const seed = createSeedSnapshot();
const today = todayIso();
const yesterday = shiftIso(today, -1);
const p = seed.projects.find(p => p.milestones.length && p.deliverables.length)!;
const phase = { ...p.milestones[0], id: 'm', title: '样稿阶段', date: yesterday, done: false };
const delivery = { ...p.deliverables[0], id: 'd', title: '样稿包', targetDate: yesterday, status: 'rework' as const, milestoneId: phase.id };
const task = { ...seed.tasks[0], id: 't', title: '校对样稿', boardStatus: 'review' as const, dueDate: yesterday,
  done: false, waitingOn: null, waitingFor: null, personalTodoLane: null, milestoneId: phase.id, projectId: p.id };
const project = { ...p, title: '发刊', status: 'active' as const, deadline: shiftIso(today, 10), milestones: [phase], deliverables: [delivery] };
const data = { ...seed, projects: [project], tasks: [task,
  { ...task, id: 'done', boardStatus: 'done' as const, done: true },
  { ...task, id: 'waiting', waitingFor: '回信' },
  { ...task, id: 'none', dueDate: null, scheduledDate: yesterday }] };
const global = { ...blankScope(), overview: true };
const local = (text: string) => reportFor(data, global, insightQuery(text)!, 0);

it('全局概览包含各层级未结日期、逾期与交付状态，区分无日期、等待、已完成，不外发明细名', () => {
  const materials = modelMaterials(data, global);
  expect(materials.项目概览![0]).toMatchObject({
    截止: project.deadline, 阶段期限: { 逾期: 1, 最早逾期: yesterday },
    任务期限: { 逾期: 1, 未设截止: 1 }, 交付期限: { 逾期: 1 }, 交付状态: { 需返工: 1 },
  });
  expect(JSON.stringify(materials)).not.toMatch(/样稿|回信/);
  expect(modelPrompt(data, prepareTurn(data, blankScope(), '现在进展如何'))).not.toContain(project.title);
});

it('引用项目后优先保留列表末尾的超期明细，所有状态都统计，截取范围可辨', () => {
  const many = { ...project,
    milestones: [...Array.from({ length: 35 }, (_, i) => ({ ...phase, id: 'm' + i, title: '阶段' + i, date: today })), phase],
    deliverables: [...Array.from({ length: 20 }, (_, i) => ({ ...delivery, id: 'd' + i, title: '成果' + i, targetDate: today })), delivery] };
  const snapshot = { ...data, projects: [many], tasks: [...Array.from({length:32}, (_,i) => ({ ...task, id:'t'+i, title: '任务' + i, dueDate: today })), task] };
  const refs = { ...blankScope(), projects: [p.id] };
  const text = modelPrompt(snapshot, prepareTurn(snapshot, refs, '帮我评估发刊进度'));
  for (const value of ['样稿阶段','样稿包','校对样稿','待核验','需返工','节选', yesterday]) expect(text).toContain(value);
  expect(text).not.toMatch(/"rework"|"review"/);
});

it('问超时、逾期或截止日期可以直接返回阶段、任务和交付物，时间未到的项目不影响下层判断', () => {
  expect(local('有没有单独超时的事项？').rows.map(r => r.id)).toEqual(['m','d','t']);
  expect(local('哪些阶段和任务超期了？').rows.map(r => r.id)).toEqual(['m','t']);
  expect(local('这个项目的任务截止日期').rows.map(r => r.id)).toEqual(['t','waiting']);
  expect(local('发刊项目中有哪些交付物已经逾期').rows.map(r => r.id)).toEqual(['d']);
  expect(local('哪些到期事项逾期了').rows.every(r => r.kind === 'due')).toBe(true);
});

it('交付物可按当前状态查询，包含没有目标日的交付，与历史确认事件分开', () => {
  const statuses = Object.keys(DELIVERABLE_STATUS_LABEL) as DeliverableStatus[];
  const snapshot = { ...data, projects: [{ ...project, deliverables: statuses.map(status => ({ ...delivery, status, id: status, targetDate: null })) }] };
  const report = (text: string) => reportFor(snapshot, global, insightQuery(text)!, 0);
  expect(report('交付物的状态怎么样？').rows).toHaveLength(5);
  for (const status of statuses) {
    const name = DELIVERABLE_STATUS_LABEL[status];
    const result = report('哪些交付物' + name + '？');
    expect(result.rows.map(r => r.id)).toEqual([status]);
    expect(result.rows[0].value).toContain(name);
  }
  expect(insightQuery('今天确认了哪些交付物？')?.kind).toBe('confirmed');
  expect(insightQuery('帮我设计交付物的验收方案')).toBeUndefined();
  expect(insightQuery('交付物为什么返工？')).toBeUndefined();
  expect(insightQuery('模型请求超时怎么处理？')).toBeUndefined();
  expect(insightQuery('那逾期的呢？', insightQuery('交付物状态'))?.targets).toEqual(['delivery']);
});

it('给已有项目补计划、拆任务分别提供对应的日期和进度', () => {
  const input = { project, goal: '安排下一步', day: today, deadline: project.deadline };
  const plan = planPrompt({ ...input, kind: 'project' }, '');
  expect(plan).toContain(yesterday);
  expect(plan).toContain('需返工');
  const steps = planPrompt({ ...input, kind: 'steps', task }, '');
  expect(steps).toContain('待核验');
  expect(steps).not.toContain('待验收');
  expect(steps).toContain('"任务截止":"' + yesterday + '"');
  expect(steps).not.toContain('样稿包');
});
