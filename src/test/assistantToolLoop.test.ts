import { afterEach, expect, it, vi } from 'vitest';
import { runReadOnlyTurn } from '../assistant/toolLoop';
import { availableTools, prepareRead } from '../assistant/readTools';
import type { Scope } from '../domain/assistant/scope';
import type { ModelResult, ToolCall, ToolTurn } from '../platform/assistantModel';
import { agentFixture } from './agentFixture';

const { data, projectId, yesterday } = agentFixture();
const selected = { projects: [projectId], notes: [] };
const linked = { ...selected, linkedNotes: true };
const config = { endpoint: 'http://localhost/v1', protocol: 'chat' as const, model: 'mock' };
const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ name, arguments: args });
const calls = (...toolCalls: ToolCall[]) => ({ text: '', tokens: 2, toolCalls: toolCalls.map((c, i) => ({ ...c, id: String(i) })) });
const answer = { text: '没找到修改记录，尚不能确定。', tokens: 3 };
type Request = { tools: ToolTurn; prompt: string; onChunk: { onmessage: (text: string) => void } };

function desktop(reply: (request: Request, i: number) => ModelResult, prepare?: (index: number) => void) {
  const requests: Request[] = [];
  const cancelled: string[] = [];
  const invoke = vi.fn(async (command, args) => {
    if (command === 'assistant_prepare') {
      prepare?.(requests.length);
      return 'request-' + requests.length;
    }
    if (command === 'assistant_cancel') return cancelled.push(args.id);
    if (command !== 'assistant_run') throw new Error(command);
    requests.push(args);
    return reply(args, requests.length - 1);
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke, transformCallback: () => 41 });
  return { requests, cancelled, invoke };
}

afterEach(() => vi.unstubAllGlobals());

const run = (scope: Scope = selected) => runReadOnlyTurn(config, '查证', () => ({ data, scope }), new AbortController().signal);

it('首次只发可用声明，模型从待验收结果选出交付 ID 再查笔记，保留来源和整轮用量', async () => {
  const { requests } = desktop(({ tools }, i) => {
    if (i === 0) return calls(call('deliverables', { status: 'review' }));
    if (i === 1) {
      const first = tools.history[0].results[0].output as { items: { id: string }[] };
      return calls(call('notes', { deliverableId: first.items[0].id, query: '第二条' }));
    }
    return answer;
  });
  const result = await run(linked);
  expect(result).toMatchObject({ ...answer, tokens: 7, steps: [
    { name: 'deliverables', sources: [{ kind: 'deliverable', id: 'form', projectId }] },
    { name: 'notes', sources: [{ kind: 'note', id: 'note', line: 1, projectId }] },
  ] });
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests.slice(0, 2))).not.toContain('补单位');
  expect(requests[2].tools.history[1].results[0].output).toMatchObject({ items: [{ snippet: '第二条需补单位' }] });
  expect(JSON.stringify(requests)).not.toMatch(/另一个项目|验收私注|材料路径|update_task|create_task|get_note/);
  expect(localStorage.length).toBe(0);
});

it('并行和串行共用 4 次预算，多余调用不执行不回放，最后一轮关闭工具、说明缺口', async () => {
  const { requests } = desktop((_, i) => {
    if (!i) return calls(call('projects'), call('tasks'));
    if (i === 1) return calls(call('deliverables'), call('confirmations'), call('notes'));
    return answer;
  });
  const result = await run(linked);
  expect(result.stop).toBe('limit');
  expect(result.steps.map(t => t.name)).toEqual(['projects', 'tasks', 'deliverables', 'confirmations']);
  expect(result.text).toContain(answer.text);
  expect(result.text).toMatch(/4 次.*核实/);
  expect(requests).toHaveLength(3);
  expect(requests[2].tools.definitions).toEqual([]);
  expect(requests[2].tools.history.map(r => r.results.length)).toEqual([2, 2]);
  expect(JSON.stringify(requests[2])).not.toMatch(/补单位|验收私注/);
});

it('四轮均请求新查询时最多五个模型请求，末轮再请求工具也停止', async () => {
  const { requests } = desktop((_, offset) => calls(call('tasks', { offset })));
  const result = await run();
  expect(requests).toHaveLength(5);
  expect(result.steps).toHaveLength(4);
  expect(result.stop).toBe('limit');
  expect(result.tokens).toBe(10);
});

it('不同调用编号和不同字段顺序的同参请求也立即停止，不运行同批后续项', async () => {
  const { requests } = desktop((_, i) => !i ? calls(call('tasks', { taskId: 'child', projectId }),
    call('tasks', { projectId, taskId: 'child' }), call('projects')) : answer);
  const result = await run();
  expect(result.stop).toBe('repeat');
  expect(result.steps).toHaveLength(1);
  expect(requests[1].tools).toMatchObject({ definitions: [], history: [{ results: [{ call: { id: '0' } }] }] });
});

it('仅暴露本轮授权的查询，写方法、私加授权、无效参数、过大日期范围都被拒绝', async () => {
  const names = (scope: Scope) => availableTools(data, scope).map(t => t.name);
  expect(names(selected)).not.toContain('notes');
  expect(names({ projects: [], notes: [], linkedNotes: true })).not.toContain('notes');
  expect(names({ projects: [], notes: ['note'] })).toEqual(['notes']);
  for (const bad of [
    call('update_task'), call('get_note'), call('constructor'), call('notes'), call('tasks', { linkedNotes: true }),
    call('tasks', { offset: -1 }), call('deliverables', { status: 'finished' }), call('tasks', { dateField: 'due' }),
    call('tasks', { projectId: ['other'] }), call('focus', { basis: 'ended', from: '2026-02-30', to: '2026-03-01' }),
    call('focus', { basis: 'elapsed', from: '2026-01-01', to: '2026-02-01' }), call('focus'),
  ]) expect(prepareRead(bad, data, selected, new Date())).toBeUndefined();
  const { requests } = desktop(() => calls(call('update_task'), call('projects')));
  expect(await run()).toMatchObject({ stop: 'invalid', steps: [] });
  expect(requests).toHaveLength(1);
});

it('越界 ID、零结果、未加载、无范围和同名项目不混淆；确认史不能变成当前定稿', async () => {
  const { invoke } = desktop(() => answer);
  expect(await run({ ...selected, projects: [], overview: false })).toMatchObject({ stop: 'unauthorized' });
  expect(await runReadOnlyTurn(config, '查', () => ({ scope: selected }), new AbortController().signal))
    .toMatchObject({ stop: 'unavailable' });
  expect(invoke).not.toHaveBeenCalled();
  const read = (c: ToolCall) => prepareRead(c, data, linked, new Date())!.read().output;
  expect(read(call('tasks', { projectId: data.projects[1].id }))).toEqual({ status: 'unauthorized' });
  expect(read(call('notes', { query: '不存在' }))).toMatchObject({ status: 'ok', items: [] });
  const focus = prepareRead(call('focus', { basis: 'elapsed', from: yesterday, to: yesterday }), data, linked, new Date())!.read();
  expect(focus.output).toMatchObject({ totalSeconds: 900 });
  expect(focus.sources[0].detail).toContain('时段内 15 分钟');
  expect(read(call('confirmations'))).toMatchObject({ items: [
    { currentStatus: '需返工', confirmation: { id: 'v2', date: yesterday, version: 2 } },
  ] });
});

it('撤权发生在原生取消句柄登记期间，不发送上一轮笔记或返回旧结果', async () => {
  let scope: Scope = linked;
  const { requests, cancelled } = desktop(() => calls(call('notes')), i => { if (i === 1) scope = selected; });
  await expect(runReadOnlyTurn(config, '查证', () => ({ data, scope }), new AbortController().signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests)).not.toContain('补单位');
  expect(cancelled).toEqual(['request-1']);
});

it('笔记解除关联或删除项目立即丢弃该轮', async () => {
  for (const changed of [{ ...data, notes: [{ ...data.notes[0], refs: [] }] }, { ...data, projects: [] }]) {
    let snapshot = data;
    const { requests } = desktop(() => { snapshot = changed; return calls(call('notes')); });
    await expect(runReadOnlyTurn(config, '查证', () => ({ data: snapshot, scope: linked }), new AbortController().signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toHaveLength(1);
  }
});

it('取消会停止当前请求，忽略迟到文本与后续工具', async () => {
  const controller = new AbortController();
  const onText = vi.fn();
  const { requests, cancelled } = desktop(({ onChunk }) => {
    controller.abort();
    onChunk.onmessage('late');
    return calls(call('tasks'));
  });
  await expect(runReadOnlyTurn(config, '查证', () => ({ data, scope: linked }), controller.signal, onText))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(onText).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
  expect(cancelled).toEqual(['request-0']);
});

it('直接文本无需二次请求；不支持工具时不盲重试，补查断网时只保留已查依据', async () => {
  const plain = desktop(() => answer);
  expect(await run()).toMatchObject({ ...answer, steps: [] });
  expect(plain.requests).toHaveLength(1);
  const unsupported = desktop(() => { throw { assistant: '模型服务拒绝请求' }; });
  await expect(run()).rejects.toThrow('模型服务拒绝请求');
  expect(unsupported.requests).toHaveLength(1);
  const offline = desktop((_, i) => { if (i) throw Error('private endpoint'); return calls(call('tasks')); });
  const result = await run();
  expect(result).toMatchObject({ stop: 'interrupted', tokens: 2, steps: [{ name: 'tasks' }] });
  expect(result.steps[0].sources[0]).toMatchObject({ kind: 'task', id: 'child' });
  expect(result.text).not.toContain('private');
  expect(offline.requests).toHaveLength(2);
});

it('流中缩小范围清空旧文字，恢复原选择也不会继续旧轮次', async () => {
  const onText = vi.fn();
  let scope: Scope = linked;
  const { requests } = desktop(({ onChunk }, i) => {
    if (!i) return calls(call('notes'));
    onChunk.onmessage('第二条');
    scope = { ...selected, projects: [], overview: false };
    onChunk.onmessage('补单位');
    scope = linked;
    onChunk.onmessage('过期内容');
    return answer;
  });
  await expect(runReadOnlyTurn(config, '查证', () => ({ data, scope }), new AbortController().signal, onText))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(onText.mock.calls).toEqual([['第二条'], ['']]);
  expect(requests).toHaveLength(2);
});

it('工具结果回传前移除交付物，不再沿用旧的项目快照', async () => {
  let snapshot = data;
  const { requests } = desktop(() => calls(call('deliverables')), i => {
    if (i === 1) snapshot = { ...data, projects: [{ ...data.projects[0], deliverables: [] }] };
  });
  await expect(runReadOnlyTurn(config, '查证', () => ({ data: snapshot, scope: selected }), new AbortController().signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(1);
});

it('每步完成即通知；按来源连续编号，正文只绑定本轮已查编号', async () => {
  const onStep = vi.fn();
  const { requests } = desktop((_, i) => {
    if (i === 0) return calls(call('tasks'), call('deliverables', { status: 'review' }));
    if (i === 1) return calls(call('notes', { deliverableId: 'form', query: '第二条' }));
    return { text: '任务[1][2]。交付【3】。评审[4]，待核实[99]。', tokens: 1 };
  });
  const result = await runReadOnlyTurn(config, '查询', () => ({ data, scope: linked }),
    new AbortController().signal, undefined, onStep);
  expect(onStep.mock.calls.map(([step]) => step)).toEqual(result.steps);
  expect(result.steps).toMatchObject([
    { index: 1, status: 'ok', sources: [{ number: 1 }, { number: 2 }] },
    { index: 2, summary: '查了待验收的交付物', sources: [{ number: 3 }] },
    { index: 3, sources: [{ number: 4, id: 'note', line: 1 }] },
  ]);
  expect(requests[1].tools.history[0].results[0].output).toMatchObject({ items: [{ sourceNumber: 1 }, { sourceNumber: 2 }] });
  expect(requests[2].tools.history[1].results[0].output).toMatchObject({ items: [{ sourceNumber: 4 }] });
  expect(requests[0].prompt).toContain('sourceNumber');
  expect(result.text).not.toContain('99');
  expect(result.citations.map(c => [c.number, result.text.slice(c.start, c.end)])).toEqual([
    [1, '[1]'], [2, '[2]'], [3, '[3]'], [4, '[4]'],
  ]);
});

it('撤权或停止发生在同批第一步的回调里时，没有第二步和旧片段回传', async () => {
  const { requests } = desktop(() => calls(call('notes'), call('tasks')));
  let scope: Scope = linked;
  const onStep = vi.fn(() => { scope = selected; });
  await expect(runReadOnlyTurn(config, '查证', () => ({ data, scope }), new AbortController().signal, undefined, onStep))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(onStep).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(1);
});

it('无命中与越界不能给出已修改的结论，查询摘要不保留模型提交的原始路径或关键词', async () => {
  desktop((_, i) => !i ? calls(call('notes', { query: '/Users/private/密件' }),
    call('tasks', { projectId: data.projects[1].id })) : { text: '已经改好[9]。', tokens: 2 });
  const result = await run(linked);
  expect(result.steps).toMatchObject([{ status: 'empty' }, { status: 'unauthorized' }]);
  expect(result.citations).toEqual([]);
  expect(result.text).toContain('无法判断');
  expect(JSON.stringify(result)).not.toMatch(/private|密件|已经改好|proj-agent/);
});

it('模型省略引用时保留依据列表，不为正文自动猜测编号', async () => {
  desktop((_, i) => i ? answer : calls(call('deliverables', { status: 'review' })));
  expect(await run()).toMatchObject({ text: answer.text, citations: [], steps: [
    { status: 'ok', sources: [{ number: 1, id: 'form' }] },
  ] });
});

it('未授权的笔记查询不执行，不将它当成零结果或参数错误', async () => {
  const { requests } = desktop(() => calls(call('notes', { query: '第二条' })));
  expect(await run()).toMatchObject({ stop: 'unauthorized', steps: [], citations: [] });
  expect(requests).toHaveLength(1);
  expect(requests[0].tools.definitions.map(t => t.name)).not.toContain('notes');
});

it('概览与项目可查目录，正文仍要另行授权，目录仅提供标题来源', async () => {
  for (const scope of [selected, { projects: [], notes: [] }]) {
    const names = availableTools(data, scope).map(t => t.name);
    expect(names).toContain('note_catalog');
    expect(names).not.toContain('notes');
  }
  expect(availableTools(data, { projects: [], notes: ['note'] }).map(t => t.name)).toEqual(['notes']);
  expect(availableTools(data, { projects: [], notes: [], overview: false })).toEqual([]);
  const { requests } = desktop((_, i) => i ? { text: '评审意见[1]', tokens: 3 } : calls(call('note_catalog')));
  const result = await run();
  expect(requests[0].prompt).toMatch(/note_catalog.*不含正文.*@\/\+.*按需检索关联笔记/);
  expect(requests[1].tools.history[0].results[0].output).toMatchObject({
    items: [{ id: 'note', projectId, project: '论文', title: '评审意见', sourceNumber: 1 }],
  });
  expect(result.steps[0]).toMatchObject({ summary: '查了非隐私笔记目录',
    sources: [{ kind: 'note', id: 'note', label: '评审意见', projectId, number: 1 }] });
  expect(result.citations[0].number).toBe(1);
  expect(JSON.stringify([requests, result])).not.toMatch(/第二条需补单位|"line"|"snippet"/);
});

it('目录笔记隐藏、删除、改名或移出时中断回传，单改正文不撤销目录', async () => {
  const note = data.notes[0];
  for (const notes of [[], [{ ...note, private: true }], [{ ...note, title: '新标题' }], [{ ...note, projectId: null }]]) {
    let snapshot = data;
    const { requests } = desktop(() => calls(call('note_catalog')), i => { if (i) snapshot = { ...data, notes }; });
    await expect(runReadOnlyTurn(config, '查证', () => ({ data: snapshot, scope: selected }), new AbortController().signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).not.toContain('评审意见');
  }
  let snapshot = data;
  desktop(() => {
    snapshot = { ...data, notes: [{ ...note, content: '更新', updatedAt: note.updatedAt + 1 }] };
    return answer;
  });
  expect(await runReadOnlyTurn(config, '查证', () => ({ data: snapshot, scope: selected }), new AbortController().signal))
    .toMatchObject(answer);
});
