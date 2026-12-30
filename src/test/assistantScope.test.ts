import { expect, it } from 'vitest';
import { prepareRead } from '../assistant/readTools';
import { answerLocally } from '../domain/assistant';
import { resolveScope } from '../domain/assistant/scope';
import { locate, modelMaterials, modelPrompt, prepareTurn, sameScope } from '../assistant/answer';
import { insightQuery, reportFor } from '../assistant/insights';
import { blankScope, type Scope } from '../assistant/state';
import { agentFixture } from './agentFixture';

const { data, projectId } = agentFixture();
const other = data.projects[1].id;
const empty = { ...blankScope(), overview: false };
const project = { projects: [projectId], notes: [] };
const report = (scope: Scope, text: string, projectIds?: string[]) =>
  reportFor(data, scope, { ...insightQuery(text)!, projectIds }, 0);

it('新对话默认全局，移除最后一个引用后本机盘点、具名追问和统计均保持空范围', () => {
  const global = blankScope();
  expect(prepareTurn(data, global, '我有哪些项目').sources).toHaveLength(2);
  expect(sameScope(global, empty)).toBe(false);
  expect(prepareTurn(data, empty, '我有哪些项目').sources).toEqual([]);
  expect(prepareTurn(data, empty, '论文这周有哪些交付物待验收').report?.projectIds ?? []).not.toContain(other);
  for (const question of ['哪些交付物待验收', '昨天验收过哪些', '昨天专注多久', '最近7天新增哪些笔记']) {
    const result = report(empty, question, [other]);
    expect(result.rows).toEqual([]);
    expect(result.summary).toBeUndefined();
  }
  expect(report(project, '哪些交付物待验收', [other])).toMatchObject({ rows: [] });
  expect(report(project, '哪些交付物待验收', [other, projectId]).rows.map(r => r.id)).toEqual(['form']);
});

it('只引用笔记不附送所属项目，项目授权也不能带出其他项目的同名笔记', () => {
  const note = { ...blankScope(), notes: ['note'] };
  expect(prepareTurn(data, note, '查找笔记「单位」').sources).toMatchObject([{ kind: 'note', id: 'note' }]);
  expect(prepareTurn(data, note, '盘点项目').sources).toEqual([]);
  expect(report(note, '哪些交付物待验收').rows).toEqual([]);
  expect(JSON.stringify(modelMaterials(data, note))).not.toContain('待审表格');
  const mixed = { projects: [other], notes: ['note'] };
  expect(JSON.stringify(modelMaterials(data, mixed))).not.toContain('需补单位');
  expect(prepareTurn(data, mixed, '查找笔记「单位」').sources).toEqual([]);
});

it('任务、阶段过滤先于计数和节选，失效的对象不会扩大成所属项目', () => {
  const task = { ...project, taskId: 'child' };
  const phase = { ...project, phaseId: data.projects[0].milestones.find(m => m.id !== data.tasks[0].milestoneId)!.id };
  expect(modelMaterials(data, task).项目资料?.[0]).toMatchObject({ 任务数: 1 });
  expect(JSON.stringify(modelMaterials(data, task))).not.toMatch(/整理表格|投稿稿件/);
  expect(modelMaterials(data, phase).项目资料?.[0]).toMatchObject({ 任务数: 0, 交付物数: 0 });
  for (const stale of [{ ...project, taskId: 'missing' }, { ...project, phaseId: 'missing' }, { ...task, projects: [other] }]) {
    expect(JSON.stringify(modelMaterials(data, stale))).not.toMatch(/论文|待审表格|投稿稿件/);
    expect(report(stale, '昨天专注多久').rows).toEqual([]);
    expect(prepareTurn(data, stale, '盘点项目').sources).toEqual([]);
  }
});

it('引用的项目删除、笔记移出项目后，旧模型答复和早期节选都不能再次发送', () => {
  const scope = { ...project, notes: ['note'] };
  const old = { ...prepareTurn(data, scope, '之前的私有问题'), model: 'mock', text: '之前的私有答复' };
  for (const next of [{ ...data, projects: data.projects.slice(1) },
    { ...data, notes: [{ ...data.notes[0], projectId: other, content: '移走后的正文' }] }]) {
    const prompt = modelPrompt(next, prepareTurn(next, scope, '还有呢'), old, [old]);
    expect(prompt).not.toMatch(/之前的私有|移走后的正文|第二条需补单位/);
  }
});

it('关联笔记只查所选项目的有效关联，先过滤再取前五条，不随初始提问外发', () => {
  const note = { ...data.notes[0], content: '单位 ![图](note-images/private.png) /Users/home/key。' + '长'.repeat(150) + '私密结尾' };
  const snapshot = { ...data, notes: [
    ...Array.from({ length: 8 }, (_, i) => ({ ...note, projectId: other, id: 'outside' + i })),
    { ...note, id: 'orphan', refs: [{ kind: 'task' as const, id: 'gone' }] }, note,
  ] };
  const question = '查找笔记「单位」';
  const enabled = { ...project, linkedNotes: true };
  for (const scope of [project, blankScope(), empty, { ...enabled, projects: [] }]) {
    expect(prepareTurn(snapshot, scope, question).sources).toEqual([]);
  }
  const result = prepareTurn(snapshot, enabled, question);
  expect(result.sources).toMatchObject([{ id: 'note', detail: expect.stringContaining('单位') }]);
  expect(JSON.stringify(result)).not.toMatch(/private.png|home|私密结尾/);
  expect(modelPrompt(snapshot, result)).not.toMatch(/评审意见|单位 〔图片〕/);
  expect(sameScope(project, enabled)).toBe(false);
});

it('只选独立任务时不带其他项目的交付和专注，全局数据源不接受局部范围', () => {
  const task = { ...data.tasks[0], id: 'solo', projectId: null, milestoneId: null, deliverableId: null };
  const snapshot = { ...data, tasks: [...data.tasks, task] };
  const scope = { projects: [], notes: [], taskId: task.id };
  for (const question of ['哪些交付物待验收', '昨天专注多久']) {
    const result = reportFor(snapshot, scope, insightQuery(question)!, 0);
    expect(result.rows).toEqual([]);
    expect(result.summary).toBeUndefined();
  }
  for (const question of ['最近有哪些到期事项？', '今天屏幕使用了多久？']) {
    expect(report(project, question)).toMatchObject({ unavailable: true, rows: [] });
    expect(report(empty, question)).toMatchObject({ unavailable: true, rows: [] });
  }
});

it('隐藏笔记即使显式引用或关联到交付物，也不进入统计、检索、来源或模型上下文', () => {
  const visible = { ...data.notes[0], createdAt: Date.now() };
  const hidden = { ...visible, id: 'hidden', private: true, title: '隐私标题', content: '隐私正文' };
  const snapshot = { ...data, notes: [hidden, visible] };
  const explicit = { ...project, notes: [visible.id, hidden.id] };
  const linked = { ...project, linkedNotes: true };
  expect(resolveScope(snapshot, explicit)).toMatchObject({ notes: [visible], stale: true });
  expect(resolveScope(snapshot, linked)).toMatchObject({ notes: [visible], stale: false });
  expect(resolveScope(snapshot, { projects: [], notes: [hidden.id] })).toMatchObject({ notes: [], mode: 'none', stale: true });
  expect(locate(snapshot, { id: hidden.id, kind: 'note', projectId, label: hidden.title })).toBeUndefined();
  const query = '查找笔记「隐私」';
  expect(answerLocally(snapshot, { question: query, noteIds: [hidden.id] }).sources).toEqual([]);
  for (const scope of [blankScope(), explicit, linked]) {
    expect(reportFor(snapshot, scope, insightQuery('最近7天新增哪些笔记')!, 0)).toMatchObject({
      rows: [{ id: visible.id }], summary: { 新增笔记数: 1 },
    });
    expect(prepareTurn(snapshot, scope, query).sources).toEqual([]);
  }
  const read = (args: Record<string, string>) => prepareRead({ name: 'notes', arguments: args }, snapshot, linked, new Date())!.read();
  expect(read({ noteId: hidden.id })).toEqual(read({ noteId: 'missing' }));
  expect(read({ deliverableId: 'form' }).output).toMatchObject({ items: [{ id: visible.id }], meta: { total: 1 } });
  const previous = { ...prepareTurn(data, explicit, '旧问题'), model: 'test', text: hidden.content };
  const prompt = modelPrompt(snapshot, prepareTurn(snapshot, explicit, '继续'), previous, [previous]);
  expect(prompt).toContain(visible.title);
  expect(prompt).not.toMatch(/隐私标题|隐私正文|旧问题/);
});
