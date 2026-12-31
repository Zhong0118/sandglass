import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { modelMaterials, prepareTurn } from '../assistant/answer';
import { reportFor } from '../assistant/insights';
import { AgentInputError, runAgentRead } from '../domain/agentApi';
import { MCP_PROMPTS, MCP_RESOURCES } from '../domain/agentMcp';
import { AGENT_READ_METHODS, AGENT_TOOLS, AGENT_WRITE_METHODS } from '../domain/agentTools';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';
import { agentFixture } from './agentFixture';
import schemas from './mcpTools.json';

const { data, projectId, yesterday } = agentFixture();
const project = { project_id: projectId };
const personal = { resumeNote: '周五找导师', resumeTaskId: 'parent', resumeNoteId: 'note', resumeDeliverableId: 'pdf' };
Object.assign(data.projects[0], personal);
const handoff = { ...data.notes[0], id: 'handoff', purpose: 'handoff' as const, title: '实验表', content: 'v2 缺样本量' };
data.notes.push(handoff);
const hidden = { ...data.notes[0], private: true, pinned: true, id: 'hidden-id', title: '隐藏评审', content: '隐藏正文',
  updatedAt: Date.now(), refs: [{ kind: 'task' as const, id: 'child' }, { kind: 'deliverable' as const, id: 'form', evidence: true }] };
data.notes.unshift(hidden);
data.projects[0].deliverables[1].records![1].notes.push({ id: hidden.id, title: '隐藏旧标题' });
data.projects[1].resumeNoteId = hidden.id;
data.activity = [{ id: 'evt', object: 'note', action: 'create', objectId: handoff.id, projectId, phaseId: null,
  agent: 'Codex', title: handoff.title, at: handoff.createdAt, changes: [{ field: '标题', before: '', after: handoff.title }] }];
const otherId = data.projects[1].id;
const [child, parent] = data.tasks;
const sibling = { ...parent, title: child.title, id: 'sibling', projectId: otherId, milestoneId: null,
  deliverableId: 'other', notes: 'PDF review', boardStatus: 'review' as const, waitingFor: '合作者' };
data.tasks.push(sibling);
const reads = {
  list_projects: {}, get_project: project, get_task: { task_id: 'child' }, get_today: {},
  list_deliverables: {}, focus_stats: { days: 2 }, search_notes: { ...project, query: '评审' },
  get_note: { note_id: 'note' }, get_report: { kind: 'project', ...project },
  search_tasks: { query: child.title, limit: 1 },
};
const writes = Object.keys(schemas).filter(name => !Object.hasOwn(reads, name));
const initial = useSandglassStore.getState();
let dir: string;

beforeAll(() => {
  // 和安装包使用同一份构建脚本，单独跑 Vitest 也不会误用旧桥。
  execFileSync(process.execPath, ['scripts/build-mcp.mjs']);
  dir = mkdtempSync(join(tmpdir(), 'sandglass MCP '));
  useSandglassStore.setState({ ...data, phase: 'ready' });
});
afterAll(() => {
  useSandglassStore.setState(initial, true);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

type Request = { method: string; params?: object };
function call(name: string, args: object = {}): Request {
  return { method: 'tools/call', params: { name, arguments: args } };
}

async function rpc(requests: Request[]) {
  const run = promisify(execFile)(process.execPath, ['dist-mcp/sandglass-mcp.mjs', '--data-dir', dir], {
    env: { ...process.env, SANDGLASS_MCP_LIVE_ONLY: '0' }, timeout: 10_000,
  });
  run.child.stdin!.end(requests.map((request, id) => JSON.stringify({ jsonrpc: '2.0', id, ...request })).join('\n') + '\n');
  const { stdout } = await run;
  // 各次查询独立完成，按 JSON-RPC id 对齐。
  const rows = stdout.trim().split('\n').map(line => JSON.parse(line)).sort((a, b) => a.id - b.id);
  expect(rows.map(row => row.id)).toEqual(requests.map((_, id) => id));
  return rows;
}

async function bridge(requests: Request[]) {
  return (await rpc(requests)).map(row => {
    expect(row.error).toBeUndefined();
    return row.result;
  });
}

it('所有工具保留契约中的名称、读写分类、必填参数、类型和嵌套枚举', async () => {
  const [hello, list] = await bridge([{ method: 'initialize', params: { protocolVersion: '2024-11-05' } }, { method: 'tools/list' }]);
  expect(hello).toMatchObject({ protocolVersion: '2024-11-05', serverInfo: { name: 'sandglass', version: __APP_VERSION__ } });
  expect(hello.capabilities).toEqual({ tools: {}, resources: {}, prompts: {} });
  expect(list.tools).toHaveLength(28);
  expect(hello.instructions).toContain('先读后写');
  expect([...AGENT_READ_METHODS].sort()).toEqual(Object.keys(reads).sort());
  expect([...AGENT_WRITE_METHODS].sort()).toEqual([...writes].sort());
  expect(list.tools).toEqual(AGENT_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
  // 允许修订说明文字，保留名为 description 的业务参数。
  const published = Object.fromEntries(AGENT_TOOLS.map(({ name, inputSchema }) => [name, inputSchema]));
  const contract = JSON.stringify(published, (key, v) => key === 'description' && typeof v === 'string' ? undefined : v);
  expect(JSON.parse(contract)).toEqual(schemas);
});

const resourceReads = ['sandglass://today', 'sandglass://weekly-report'].map(uri => ({ method: 'resources/read', params: { uri } }));

async function checkResources(offline: boolean) {
  const results = await bridge(resourceReads);
  expect(JSON.stringify(results)).not.toMatch(/hidden-id|隐藏评审|隐藏正文|隐藏旧标题/);
  const [today, week] = results.map(({ contents }, i) => {
    expect(contents).toEqual([{ uri: resourceReads[i].params.uri, mimeType: 'application/json', text: expect.any(String) }]);
    const facts = JSON.parse(contents[0].text);
    if (offline) expect(facts).toMatchObject({ _offlineSnapshot: true, _note: expect.stringContaining('只读') });
    else expect(facts).not.toHaveProperty('_offlineSnapshot');
    return facts;
  });
  expect(today.todo).toContainEqual(expect.objectContaining({ id: child.id }));
  if (offline) expect(today).not.toHaveProperty('timer');
  else expect(today.timer.state).toBe('idle');
  expect(week).toMatchObject(runAgentRead(data, 'get_report', { kind: 'week' }) as object);
}

it('只读资源和交接模板可独立发现，模板只插入该流程声明的可选参数', async () => {
  const flows = [
    { name: 'handoff_start', args: { project: '项目甲' }, step: 'latestHandoff' },
    { name: 'handoff_finish', args: { project: '项目乙', task: '核对表头' }, step: 'update_subtask' },
    { name: 'delivery_self_check', args: { project: '项目丙', deliverable: '评审表' }, step: 'list_deliverables' },
    { name: 'weekly_report_rewrite', args: { audience: '导师' }, step: 'get_report' },
  ];
  const [resources, prompts, ...results] = await bridge([
    { method: 'resources/list' }, { method: 'prompts/list' },
    ...flows.map(({ name, args }) => ({ method: 'prompts/get', params: { name, arguments: { ...args, extra: '无关内容' } } })),
    ...flows.map(({ name }) => ({ method: 'prompts/get', params: { name } })),
  ]);
  expect(resources.resources).toEqual(MCP_RESOURCES.map(r => r.resource));
  expect(resources.resources.map((r: { uri: string }) => r.uri)).toEqual(resourceReads.map(r => r.params.uri));
  expect(prompts.prompts).toEqual(MCP_PROMPTS);
  expect(prompts.prompts).toHaveLength(4);
  flows.forEach(({ name, args, step }, i) => {
    const prompt = prompts.prompts[i];
    expect(prompt).toMatchObject({ name, arguments: Object.keys(args).map(name => ({ name, required: false })) });
    expect(results[i]).toEqual({ description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: expect.any(String) } }] });
    const text = results[i].messages[0].content.text;
    for (const part of [...Object.values(args), step, '先读后写', 'board_status: "review"', 'status: "review"', '不传 delivered',
      'purpose: "handoff"', '不覆盖本人停手现场或手写复盘', '不调用 focus', '机器耗时']) expect(text).toContain(part);
    expect(text).not.toContain('无关内容');
    expect(results[i + flows.length].messages[0].content.text).toContain(step);
  });
});

it('未知资源、未知模板和非法参数返回 JSON-RPC 无效参数错误', async () => {
  const invalid = [
    ...[undefined, 123, 'sandglass://other'].map(uri => ({ method: 'resources/read', params: { uri } })),
    ...[undefined, 'missing', 1].map(name => ({ method: 'prompts/get', params: { name } })),
    ...[null, [], 1, 'x', { project: false }, { project: '字'.repeat(201) }].map(args =>
      ({ method: 'prompts/get', params: { name: 'handoff_start', arguments: args } })),
  ];
  for (const row of await rpc(invalid)) expect(row).toMatchObject({ error: { code: -32602 } });
});

it('搜索可按同名项目的 ID、阶段和日期交叉筛选，拒绝歧义和非法参数', () => {
  const phase = data.projects[0].milestones.find(m => m.id === child.milestoneId)!;
  const search = (args: Record<string, unknown>) => runAgentRead(data, 'search_tasks', args);
  expect(search({ ...project, phase_id: phase.title, query: child.title, date_field: 'scheduled',
    date_from: child.scheduledEndDate, date_to: child.scheduledEndDate })).toMatchObject({
    items: [{ id: child.id, projectId, phaseId: phase.id }], paging: { total: 1, nextOffset: null },
  });
  expect(search({ project_id: otherId, query: 'pdf', no_phase: true, done: false, waiting: true,
    board_status: 'review', date_field: 'due', date_from: child.dueDate })).toMatchObject({
    items: [{ id: sibling.id, projectId: otherId, phaseId: null, waitingFor: '合作者' }],
  });
  expect(search({ date_field: 'due', date_to: yesterday })).toMatchObject({ items: [] });
  expect(() => search({ project_id: '论文' })).toThrow(/改用 id/);
  for (const args of [{ phase_id: phase.id }, { ...project, phase_id: 'missing' }, { ...project, phase_id: phase.id, no_phase: true },
    { date_field: 'due', date_from: '2026-02-30' }, { date_from: yesterday }, { date_field: 'scheduled' },
    { date_field: 'due', date_from: child.dueDate, date_to: yesterday }, { date_field: 'start', date_to: yesterday },
    { board_status: 'pending' }, { board_status: ['todo'] }, { waiting: 'true' }, { done: 1 }, { include_archived: 'false' }, { limit: 0 }])
    expect(() => search(args)).toThrow(AgentInputError);
});

it('单项目搜索可追查跨项目来源，归档和临时待办不混入结果', () => {
  const archived = { ...data.projects[1], status: 'done' as const };
  const finished = { ...sibling, done: true, boardStatus: 'done' as const, completedAt: +new Date(yesterday + 'T12:00:00') };
  const snapshot = { ...data, projects: [data.projects[0], archived], tasks: [
    { ...child, fromStep: { ...child.fromStep!, taskId: sibling.id } }, finished,
    { ...parent, personalTodoLane: 'today' as const, projectId: null },
  ] };
  expect(runAgentRead(snapshot, 'search_tasks', {})).toMatchObject({ items: [{ id: child.id, fromStep: undefined }] });
  expect(runAgentRead(snapshot, 'search_tasks', { ...project, phase_id: child.milestoneId, include_archived: true }))
    .toMatchObject({ items: [{ id: child.id, fromStep: { taskId: sibling.id, projectId: otherId } }] });
  expect(runAgentRead(snapshot, 'search_tasks', { include_archived: true, date_field: 'completed',
    date_from: yesterday, date_to: yesterday, done: true })).toMatchObject({ items: [{ id: sibling.id }] });
});

const queries = [
  ...Object.entries(reads).map(([name, args]) => call(name, args)),
  call('search_tasks', { ...reads.search_tasks, offset: 1 }),
  call('search_tasks', { no_phase: true, query: 'pdf', waiting: true, board_status: 'review', done: false }),
  call('get_project', { ...project, confirmed_from: yesterday, confirmed_to: yesterday, limit: 1 }),
  call('search_notes', { ...project, purpose: 'handoff' }), call('get_note', { note_id: handoff.id }),
  call('search_notes', { ...project, purpose: 'normal' }), call('get_report', { kind: 'week' }),
];

async function checkFacts(results: { isError?: boolean; content: { type: string; text: string }[] }[], offline: boolean) {
  expect(JSON.stringify(results)).not.toMatch(/hidden-id|隐藏评审|隐藏正文|隐藏旧标题/);
  const [projects, legacy, task, today, cards, focus, notes, note, report, first, next, filtered, dated, submissions, full, normal] = results.map(result => {
    const [{ type, text }] = result.content;
    expect(result.isError, text).toBeFalsy();
    expect(type).toBe('text');
    expect(text.includes('最近一次保存的内容，只读')).toBe(offline);
    return JSON.parse(offline ? text.slice(0, text.lastIndexOf('\n')) : text);
  });
  expect(first).toMatchObject({ items: [{ id: child.id, projectId, fromStep: { taskId: parent.id }, deliverable: { id: 'form' } }],
    paging: { total: 2, nextOffset: 1 } });
  expect(next).toMatchObject({ items: [{ id: sibling.id, projectId: otherId, phaseId: null, waiting: true }],
    paging: { total: 2, nextOffset: null } });
  expect(filtered.items).toEqual(next.items);
  expect([...first.items, ...next.items]).toEqual(JSON.parse(JSON.stringify(
    (runAgentRead(data, 'search_tasks', { query: child.title }) as { items: unknown[] }).items)));
  const [read] = await bridge([call('get_task', { task_id: next.items[0].id })]);
  expect(read.content[0].text).toContain(sibling.id);
  expect(read.isError).toBeFalsy();
  expect(projects).toEqual(expect.arrayContaining(data.projects.map(p => expect.objectContaining({ id: p.id, title: '论文' }))));
  const summary = { ...personal, latestHandoff: { id: handoff.id, title: handoff.title, updatedAt: handoff.updatedAt,
    refs: handoff.refs, agent: 'Codex', at: handoff.createdAt } };
  expect(projects).toContainEqual(expect.objectContaining({ id: projectId, ...summary }));
  expect(submissions).toMatchObject([{ id: handoff.id, purpose: 'handoff' }]);
  expect(full).toMatchObject({ id: handoff.id, purpose: 'handoff', content: handoff.content });
  expect(normal).toMatchObject([{ id: 'note' }]);
  expect(task.deliverableId).toBe('form');
  expect(legacy.openTasks).toContainEqual(expect.objectContaining({ id: task.id, deliverableId: task.deliverableId }));
  expect(legacy).toMatchObject({ ...summary, id: projectId, groupName: '研究', scheduleLinks: [{ projectId: data.projects[1].id }] });
  const materials = modelMaterials(data, { projects: [projectId], notes: [] }).项目资料![0];
  expect(legacy.paging.notes).toEqual({ total: 2, nextOffset: null });
  expect(dated.paging.notes).toEqual({ total: 2, nextOffset: 1 });
  expect(task.relatedNotes).toEqual([]);
  expect(report.markdown).toContain('评审意见');
  expect(buildProjectPhaseReportMarkdown(data.projects[0], data.tasks, data.focusSessions, null, data.notes))
    .toMatch(/隐藏旧标题[\s\S]*隐藏评审/);
  expect(legacy.paging.openTasks).toEqual({ total: 2, nextOffset: null });
  expect(legacy.phases).toContainEqual(expect.objectContaining({ id: data.tasks[0].milestoneId, tasks: '0/2', current: true }));
  expect(materials).toMatchObject({ 进度: legacy.progress, 任务数: 2, 非周期任务: 2, 已完成任务: 0, 任务节选: expect.arrayContaining([
    expect.objectContaining({ 任务: task.title, 转出自: '整理表格', 关联交付物: task.deliverable.title,
      安排日期: task.scheduledDate, 安排结束: task.scheduledEndDate, 截止: task.dueDate }),
  ]) });
  expect(legacy).not.toHaveProperty('confirmations');
  expect(legacy.paging).not.toHaveProperty('confirmations');
  expect(task).toMatchObject({ id: 'child', projectId, fromStep: { taskId: 'parent', stepId: 's1', index: 0 } });
  expect(today.todo).toContainEqual(expect.objectContaining({ id: 'child', scheduledDate: yesterday,
    scheduledEndDate: data.tasks[0].scheduledEndDate, dueDate: data.tasks[0].dueDate }));
  if (offline) expect(today).not.toHaveProperty('timer');
  else expect(today.timer.state).toBe('idle');
  expect(notes).toMatchObject([{ id: 'note', snippet: '第二条需补单位' }]);
  expect(note).toMatchObject({ id: 'note', projectId, content: '第二条需补单位' });
  expect(report).toMatchObject({ kind: 'project', project: '论文', markdown: expect.any(String) });
  expect(cards).toContainEqual(expect.objectContaining({ projectId, id: 'form', status: 'review' }));
  expect(dated).toMatchObject({
    confirmations: [{ projectId, deliverableId: 'pdf', currentStatus: 'rework', recordId: 'v2', version: 2, date: yesterday }],
    paging: { confirmations: { total: 1, nextOffset: null }, deliverables: { total: 2, nextOffset: 1 } },
  });
  expect(focus).toMatchObject({ totalMinutes: 30, byProject: [{ projectId, minutes: 30 }],
    daily: [{ date: yesterday, minutes: 30 }, { minutes: 0 }] });
}

async function checkHidden(offline: boolean) {
  const attempts = (id: string) => [
    call('get_note', { note_id: id }),
    call('write_note', { note_id: id, content: '追加' }),
    call('write_note', { note_id: id, title: '改名' }),
    call('update_project', { ...project, resume_note_id: id }),
    call('add_deliverable', { ...project, title: '新交付', evidence_note_ids: [id] }),
    call('update_deliverable', { ...project, deliverable_id: 'form', status: 'delivered', evidence_note_ids: [id] }),
  ];
  const missing = attempts('missing');
  const results = await bridge([...attempts(hidden.id), ...missing, call('write_note', { title: '绕过', content: '正文', private: true })]);
  for (const result of results) expect(result.isError).toBe(true);
  const errors = results.map(r => r.content[0].text);
  expect(errors[0]).toContain('找不到笔记：' + hidden.id);
  expect(errors[1]).toContain(offline ? '写入需要' : '找不到笔记：' + hidden.id);
  expect(errors.slice(0, missing.length).map(e => e.replace(hidden.id, 'missing'))).toEqual(errors.slice(missing.length, -1));
  expect(errors.at(-1)).toContain(offline ? '写入需要' : 'private');
}

it('未开启 MCP 时沙雀仍按项目查交付，专注在午夜拆分', () => {
  const scope = { projects: [projectId], notes: [] };
  const local = (question: string) => reportFor(data, scope, prepareTurn(data, scope, question).report!, 0);
  const result = local('昨天哪些交付待验收，哪些验收过？');
  expect(result.summary).toEqual({ 当前待验收数: 1, 确认交付数: 1 });
  expect(result.rows.map(row => [row.project, row.id])).toEqual([[projectId, 'form'], [projectId, 'pdf']]);
  expect(local('昨天专注多久？').summary?.专注秒数).toBe(15 * 60);
});

it('在线经过应用的读取入口，旧调用省略日期，确认请求不提前删除', async () => {
  const file = join(dir, 'agent.json');
  const server = createServer(async (req, res) => {
    try {
      if (req.url !== '/rpc' || req.headers.authorization !== 'Bearer test') throw new Error('登记不匹配');
      let body = '';
      for await (const chunk of req) body += chunk;
      const { method, args, client } = JSON.parse(body);
      const result = await handleAgentRequest(method, args, { client, generation: 1, expiresAt: Date.now() + 10000 });
      res.end(JSON.stringify({ ok: true, data: result }));
    } catch (err) {
      res.end(JSON.stringify({ ok: false, error: String(err) }));
    }
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('无法获取测试端口');
    writeFileSync(join(dir, 'agent-access'), 'enabled');
    writeFileSync(file, JSON.stringify({ token: 'test', port: addr.port, pid: process.pid }));
    const rows = await bridge([...queries, call('delete_task', { task_id: 'child' })]);
    const confirmation = rows.pop();
    await checkFacts(rows, false);
    await checkResources(false);
    await checkHidden(false);
    expect(useSandglassStore.getState().notes).toEqual(data.notes);
    expect(useSandglassStore.getState().pendingDeliveries).toHaveLength(0);
    expect(JSON.parse(confirmation.content[0].text)).toMatchObject({ id: 'child', pending: true });
    expect(useSandglassStore.getState().confirmDialog).toBeTruthy();
    expect(useSandglassStore.getState().tasks).toEqual(data.tasks);
    const claude = { method: 'initialize', params: { clientInfo: { name: 'Claude Code' } } };
    const legacy = { ...project, status: 'delivered', confirm_incomplete: true, outcome_note: '终稿' };
    const [, added, updated] = await bridge([claude, call('add_deliverable', { ...legacy, title: '附录' }),
      call('update_deliverable', { ...legacy, deliverable_id: 'form' })]);
    const queued = useSandglassStore.getState().pendingDeliveries;
    expect(queued).toHaveLength(2);
    for (const [result, status] of [[added, null], [updated, 'review']]) {
      const body = JSON.parse(result.content[0].text);
      expect(body).toMatchObject({ projectId, pending: true, status, message: '尚未交付，请在流沙确认后回读。' });
      expect(queued).toContainEqual(expect.objectContaining({ id: body.id, pendingId: body.pendingId, agent: 'Claude Code' }));
    }
    expect(useSandglassStore.getState().projects).toEqual(data.projects);
    expect(useSandglassStore.getState().confirmDialog).toBeTruthy();
    const [, linked] = await bridge([claude, call('add_task', { ...project, title: '复算', deliverable_id: 'pdf' })]);
    const task = JSON.parse(linked.content[0].text);
    expect(task).toMatchObject({ projectId, deliverableId: 'pdf' });
    const [, submitted] = await bridge([claude, call('update_task', { task_id: task.id, deliverable_id: 'form', board_status: 'review' })]);
    expect(JSON.parse(submitted.content[0].text)).toMatchObject({ board: 'review', phaseId: task.phaseId, deliverableId: 'form' });
    const [, written] = await bridge([claude,
      call('write_note', { ...project, title: '新稿', content: 'v3 尚未复算', purpose: 'handoff', refs: [{ kind: 'task', id: task.id }] })]);
    const { id } = JSON.parse(written.content[0].text);
    const [, projectRead, noteRead, taskRead] = await bridge([{ method: 'initialize', params: { clientInfo: { name: 'Codex' } } },
      call('get_project', project), call('get_note', { note_id: id }), call('get_task', { task_id: task.id })]);
    expect(JSON.parse(taskRead.content[0].text)).toMatchObject({ board: 'review', deliverableId: 'form' });
    expect(JSON.parse(projectRead.content[0].text)).toMatchObject({ ...personal, latestHandoff: { id, agent: 'Claude Code' } });
    const [cleared] = await bridge([call('update_deliverable', { ...project, deliverable_id: 'form', evidence_note_ids: [] })]);
    expect(JSON.parse(cleared.content[0].text)).toMatchObject({ evidenceNoteIds: [] });
    expect(cleared.content[0].text).not.toContain(hidden.id);
    expect(useSandglassStore.getState().notes.find(n => n.id === hidden.id)).toEqual(hidden);
    expect(JSON.parse(noteRead.content[0].text)).toMatchObject({ purpose: 'handoff', content: 'v3 尚未复算' });
  } finally {
    useSandglassStore.getState().resolveConfirm(false);
    server.close();
    rmSync(file, { force: true });
  }
});

it('离线时所有写入工具均拒写，撤权后读写均拒绝', async () => {
  const access = join(dir, 'agent-access');
  writeFileSync(access, 'enabled');
  for (const result of await bridge(writes.map(name => call(name)))) {
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('写入需要') }] });
  }
  writeFileSync(access, 'disabled');
  for (const row of await rpc(resourceReads)) {
    expect(row).toMatchObject({ error: { code: -32000, message: expect.stringContaining('关着') } });
    expect(row).not.toHaveProperty('result');
  }
  for (const result of await bridge([...queries, ...writes.map(name => call(name))])) {
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('关着') }] });
  }
});

// 与桥一致，macOS 用系统 sqlite3，Windows 离线读取要求 Node 22.13+ 或 23.6+。
const sqlite = process.platform === 'win32' ? process.getBuiltinModule('node:sqlite') : undefined;
it.runIf(sqlite || existsSync('/usr/bin/sqlite3'))('离线时所有读取工具使用同一快照，标注只读且不修改数据库', async () => {
  const dbPath = join(dir, 'sandglass.db');
  const create = 'CREATE TABLE sandglass_kv (key TEXT PRIMARY KEY, value TEXT);';
  const json = JSON.stringify(data);
  if (sqlite) {
    const db = new sqlite.DatabaseSync(dbPath);
    try {
      db.exec(create);
      db.prepare("INSERT INTO sandglass_kv VALUES ('snapshot', ?)").run(json);
    } finally { db.close(); }
  } else {
    execFileSync('/usr/bin/sqlite3', [dbPath], { input: create + "INSERT INTO sandglass_kv VALUES ('snapshot','" + json.replaceAll("'", "''") + "');" });
  }
  const before = readFileSync(dbPath);
  writeFileSync(join(dir, 'agent-access'), 'enabled');
  await checkFacts(await bridge(queries), true);
  await checkResources(true);
  await checkHidden(true);
  expect(readFileSync(dbPath)).toEqual(before);
});
