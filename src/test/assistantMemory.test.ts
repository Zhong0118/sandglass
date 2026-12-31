import { afterEach, expect, it, vi } from 'vitest';
import { modelPrompt, prepareTurn, resumeTurns, sameScope, serviceOf } from '../assistant/answer';
import { memoryLimit, readMemories, useMemoryStore } from '../assistant/memoryStore';
import { planPrompt, type PlanInput } from '../assistant/plan';
import { blankScope, clearAssistantHistory } from '../assistant/state';
import { extendTopic, findTopics } from '../assistant/topics';
import { detectMemoryProposal, memoryDigest, memoryStatus, resolveMemories, type AssistantMemory } from '../domain/assistant/memory';
import { todayIso } from '../utils/date';
import { agentFixture } from './agentFixture';

const { data, projectId, yesterday } = agentFixture();
const today = todayIso();
const [a, b] = data.projects;
const selected = { projects: [projectId], notes: [] };
const all = { ...blankScope(), overview: true };
const none = { ...all, overview: false };
const global: AssistantMemory = { id: 'g', text: '汇报只写三句', scope: { kind: 'global' }, enabled: true,
  source: { kind: 'manual' }, createdAt: 1, updatedAt: 2 };
const first: AssistantMemory = { ...global, id: 'a', text: '甲稿留白', scope: { kind: 'project', projectId },
  source: { kind: 'conversation', quote: '不能发送出处' } };
const other: AssistantMemory = { ...global, id: 'b', text: '乙稿配图', scope: { kind: 'project', projectId: b.id } };
const rows = [global, first, other];
const key = 'sandglass.assistant.memories.v1';
const store = useMemoryStore.getState;
afterEach(() => {
  vi.restoreAllMocks();
  useMemoryStore.setState({ memories: [] });
});

it('按授权项目 ID 取交集，同名、概览、仅问题、部分失效与本次跳过互相隔离', () => {
  expect(a.title).toBe(b.title);
  expect(resolveMemories(rows, data, selected, today)).toEqual([global, first]);
  expect(resolveMemories(rows, data, { projects: [b.id], notes: [] }, today)).toEqual([global, other]);
  expect(resolveMemories(rows, data, { projects: [a.id, b.id], notes: [] }, today)).toEqual(rows);
  for (const scope of [blankScope(), all]) expect(resolveMemories(rows, data, scope, today)).toEqual([global]);
  for (const scope of [none, { ...selected, projects: [projectId, 'missing'] }, { ...selected, notes: ['missing'] },
    { ...selected, skipMemories: true }]) expect(resolveMemories(rows, data, scope, today)).toEqual([]);
  expect(sameScope(selected, { ...selected, skipMemories: true })).toBe(false);
  const replacement = { ...data, projects: [{ ...a, id: 'new' }] };
  expect(memoryStatus(first, replacement.projects, today)).toBe('missing_project');
  expect(resolveMemories(rows, replacement, selected, today)).toEqual([]);
  expect(resolveMemories(rows, replacement, { projects: ['new'], notes: [] }, today)).toEqual([global]);
});

it('含到期当天，预算只取完整条目且稳定', () => {
  const expiring = { ...first, expiresOn: yesterday };
  expect(memoryStatus(expiring, data.projects, yesterday)).toBe('active');
  expect(memoryStatus(expiring, data.projects, today)).toBe('expired');
  expect(memoryStatus({ ...first, enabled: false }, data.projects, today)).toBe('disabled');
  expect(resolveMemories([expiring, { ...global, enabled: false }], data, selected, today)).toEqual([]);
  const many = Array.from({ length: 20 }, (_, i) => ({ ...global, id: String(i) }));
  expect(resolveMemories(many, data, all, today)).toEqual(many.slice(0, 12));
  expect(resolveMemories(many.map(m => ({ ...m, text: '字'.repeat(200) })), data, all, today)).toHaveLength(6);
  expect(memoryDigest(rows)).toBe(memoryDigest(structuredClone(rows)));
  expect(memoryDigest([first])).not.toBe(memoryDigest([{ ...first, text: '改稿' }]));
});

it('只提议明确习惯，去掉口令，建议范围可由全局语境或唯一项目指定，重复约定不打扰', () => {
  const detect = (q: string) => detectMemoryProposal(q, data, selected, rows, today);
  for (const q of ['以后下午不排会', '每周五发周报', '平时留半小时', '工作日先审稿', '默认中文', '记住：几点开会？']) {
    expect(detect(q)?.scope).toEqual(first.scope);
  }
  for (const q of ['今天先休息', '明天不要排会', '这次改短', '临时调到三点', '仅本次优先', '这周不排会', '刚才说过',
    '每周几次', '以后怎么办', '能不能记住这个', '是否每天都写', '默认排期吗', '你记住了吗？', '每周一呢', '不要记住这个', '记住：甲稿留白']) {
    expect(detect(q), q).toBeUndefined();
  }
  expect(detect('以后记住：  周报   只列进展')?.text).toBe('周报 只列进展');
  expect(detect('全局默认使用中文')?.scope).toEqual(global.scope);
  expect(detectMemoryProposal('论文以后要配图', data, all, [], today)?.scope).toEqual(global.scope);
  expect(detectMemoryProposal('论文以后要配图', { ...data, projects: [a] }, all, [], today)?.scope).toEqual(first.scope);
  expect(detectMemoryProposal('记一下 甲稿留白', data, selected, [{ ...first, enabled: false }], today)).toBeDefined();
});

it('只附已确认正文，历史不另存约定，生效条目修改、删除、停用或到期均不复述旧回复', () => {
  const config = { model: 'mock', protocol: 'chat' as const, endpoint: 'http://localhost/v1' };
  const turn = prepareTurn(data, selected, '继续');
  const last = { ...turn, model: config.model, service: serviceOf(config), text: '旧回答', memoryDigest: memoryDigest([global, first]) };
  const prompt = modelPrompt(data, turn, last, [], rows);
  expect(prompt).toContain(first.text);
  expect(prompt).toContain(global.text);
  expect(prompt).toContain('手动安排');
  const multi = modelPrompt(data, { ...turn, scope: { projects: [a.id, b.id], notes: [] } }, undefined, [], rows);
  const body = JSON.parse(multi.slice(multi.indexOf('{')));
  expect(body.项目资料).toMatchObject([{ projectId: a.id }, { projectId: b.id }]);
  expect(body.长期工作约定_用户已确认[1]).toEqual({ 约定: first.text, 范围: { projectId: a.id } });
  expect(prompt).toContain(last.text);
  expect(prompt).not.toMatch(/乙稿配图|不能发送出处/);
  const topic = extendTopic(undefined, last);
  expect(JSON.stringify(topic)).not.toContain(first.text);
  expect(findTopics([topic], data.projects, { query: first.text, tab: 'recent', project: '' })).toEqual([]);
  expect(resumeTurns(data, selected, config, [last], [global, first])).toEqual([last]);
  for (const rest of [[], [{ ...first, enabled: false }], [{ ...first, expiresOn: yesterday }], [{ ...first, text: '新安排' }]]) {
    const changed = [global, ...rest];
    expect(resumeTurns(data, selected, config, [last], changed)).toEqual([]);
    expect(modelPrompt(data, turn, last, [], changed)).not.toMatch(/甲稿留白|旧回答/);
  }
  expect(modelPrompt(data, { ...turn, scope: none }, last, [], rows)).not.toContain('长期工作约定');
});

it('规划只按目标项目、任务归属或明确复盘范围取约定', () => {
  const input: PlanInput = { kind: 'project', day: today, goal: '目标', deadline: today };
  const prompt = (patch: Partial<PlanInput>) => planPrompt({ ...input, ...patch }, '', [...rows,
    { ...global, text: '不发停用项', enabled: false }, { ...global, text: '不发过期项', expiresOn: yesterday }]);
  expect(prompt({})).toContain(global.text);
  expect(prompt({})).not.toMatch(/甲稿|乙稿|不发/);
  for (const text of [prompt({ project: a }), prompt({ kind: 'steps', task: data.tasks[0] }),
    prompt({ kind: 'review', reviewProjectId: a.id })]) {
    expect(text).toContain(first.text);
    expect(text).toContain('已有日程');
    expect(text).not.toMatch(/乙稿|不发|不能发送出处/);
  }
  expect(prompt({ project: b })).not.toContain(first.text);
});

it('损坏 JSON、未知版本、重复 ID、非法日期和脏条目静默降级，限制本机条数', () => {
  localStorage.setItem(key, '{');
  expect(readMemories()).toEqual([]);
  localStorage.setItem(key, JSON.stringify({ version: 2, memories: rows }));
  expect(readMemories()).toEqual([]);
  const bad = [null, { id: '' }, { enabled: 1 }, { text: ' ' }, { text: '字'.repeat(201) }, { scope: { kind: 'project' } },
    { scope: { kind: 'global', projectId } }, { source: { kind: 'conversation', quote: 1 } }, { createdAt: -1 }, { updatedAt: '2' },
    { expiresOn: '2026-02-29' }, { expiresOn: '2025-4-30' }];
  localStorage.setItem(key, JSON.stringify({ version: 1, memories: [null, ...bad.map(p => p && ({ ...first, ...p })),
    { ...global, text: '  一   二 ', expiresOn: '2028-02-29', extra: 1 }, global] }));
  expect(readMemories()).toEqual([{ ...global, text: '一 二', expiresOn: '2028-02-29' }]);
  localStorage.setItem(key, JSON.stringify({ version: 1, memories: Array.from({ length: 80 }, (_, i) => ({ ...global, id: String(i) })) }));
  expect(readMemories()).toHaveLength(memoryLimit);
});

it('本机写入失败不假装保存，清对话保留约定，清理失效项目保留其余条目', async () => {
  rows.forEach(m => expect(store().addMemory(m)).toBe(true));
  await clearAssistantHistory();
  expect(readMemories()).toHaveLength(3);
  expect(store().pruneMissingProjects([projectId])).toBe(true);
  expect(readMemories().map(m => m.text)).toEqual([first.text, global.text]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  expect(store().clearMemories()).toBe(false);
  expect(store().addMemory(other)).toBe(false);
  expect(store().memories).toEqual(readMemories());
});
