import { expect, it } from 'vitest';
import { modelPrompt, prepareTurn, resumeTurns, serviceOf } from '../assistant/answer';
import { agentFixture } from './agentFixture';
import type { Turn } from '../assistant/topics';

const { data, projectId } = agentFixture();
const scope = { projects: [projectId], notes: [] };
const ask = (question: string): Turn => ({ question, scope, text: '答复', sources: [], time: 1, model: 'mock' });
const turns = Array.from({ length: 50 }, (_, i) => ask('第' + (i + 1) + '次讨论'));
turns[3] = ask('官网周五上线不能改');
turns[6] = ask('论文必须保留图表');
for (let i = 10; i < 32; i++) turns[i] = ask('优先看第' + i + '项');

it('连续 50 轮后保留中间提出的要求，修订官网日期不抹去论文要求，也不复述已取消的限制', () => {
  const next = ask('继续');
  const prompt = modelPrompt(data, next, turns.at(-1), turns.slice(0, -1));
  expect(prompt).toContain('官网周五上线不能改');
  expect(prompt).toContain('第50次讨论');
  const revision = ask('官网改为周一上线');
  expect(modelPrompt(data, revision, turns.at(-1), turns.slice(0, -1))).not.toContain('周五上线不能改');
  const after = modelPrompt(data, next, revision, turns);
  expect(after).toContain('官网改为周一上线');
  expect(after).toContain('论文必须保留图表');
  expect(after).not.toContain('周五上线不能改');
});

it('大范围查询预算先留本轮问题和用户约束，按完整记录节选，历史不变', () => {
  const large = { ...data, projects: Array.from({ length: 65 }, (_, i) => ({
    ...data.projects[0], id: 'p' + i, title: '项目' + i + '甲'.repeat(90),
  })) };
  const all = { projects: [], notes: [], overview: true };
  const history = turns.map(t => ({ ...t, scope: all, text: '长'.repeat(7000) }));
  const original = JSON.stringify(history);
  const question = '长'.repeat(3000) + '继续看剩下的';
  const prompt = modelPrompt(large, prepareTurn(large, all, question), history.at(-1), history.slice(0, -1));
  expect(prompt.length).toBeLessThan(17000);
  expect(prompt).toContain('官网周五上线不能改');
  expect(prompt).toContain('节选');
  expect(JSON.parse(prompt.slice(prompt.indexOf('{'))).问题).toBe(question);
  expect(JSON.stringify(history)).toBe(original);
});

it('旧问答只可在同一服务、同一范围且来源仍可见时重新带入，遇到已移除的上文即停', () => {
  const config = { endpoint: 'http://localhost:1234/v1', protocol: 'chat' as const, model: 'mock' };
  const ref = { ...scope, notes: ['note'] };
  const saved = { ...ask('继续'), scope: ref, service: serviceOf(config), continued: false,
    sources: [{ kind: 'note' as const, id: 'note', label: '评审', projectId }], noteVersions: { note: data.notes[0].updatedAt } };
  expect(resumeTurns(data, ref, config, [ask('已移除'), saved])).toEqual([saved]);
  expect(resumeTurns(data, scope, config, [saved])).toEqual([]);
  expect(resumeTurns(data, ref, { ...config, endpoint: 'http://localhost:1234/other' }, [saved])).toEqual([]);
  expect(resumeTurns(data, ref, { ...config, model: 'another' }, [saved])).toEqual([]);
  expect(resumeTurns({ ...data, notes: [] }, ref, config, [saved])).toEqual([]);
  expect(resumeTurns({ ...data, notes: [{ ...data.notes[0], updatedAt: data.notes[0].updatedAt + 1 }] }, ref, config, [saved])).toEqual([]);
});
