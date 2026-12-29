import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { modelPrompt, prepareTurn } from '../assistant/answer';
import { runReadOnlyTurn } from '../assistant/toolLoop';
import type { ToolCall, ToolTurn } from '../platform/assistantModel';
import type { Turn } from '../assistant/topics';
import { agentFixture } from './agentFixture';

// 启动本机 Chat Completions 服务后，SANDGLASS_TEST_MODEL=... SANDGLASS_TEST_PORT=... npm test -- assistantLive
const model = process.env.SANDGLASS_TEST_MODEL;
it.runIf(model)('兼容模型自主查待验收项，再按上一轮的交付 ID 回查评审笔记', async () => {
  // Tauri 构建脚本要求桥资源存在，干净检出也能直接跑这一项。
  if (!existsSync('dist-mcp/sandglass-mcp.mjs')) await promisify(execFile)(process.execPath, ['scripts/build-mcp.mjs']);
  const { data, projectId } = agentFixture();
  const scope = { projects: [projectId], notes: [], linkedNotes: true };
  const port = Number(process.env.SANDGLASS_TEST_PORT ?? 1234);
  const config = { endpoint: 'http://127.0.0.1:' + port + '/v1', protocol: 'chat' as const, model: model! };
  const calls: ToolCall[] = [];
  const invoke = async (command: string, args: { tools: ToolTurn }) => {
    if (command === 'assistant_prepare') return 'live';
    expect(command).toBe('assistant_run');
    calls.push(...(args.tools.history.at(-1)?.results ?? []).map(r => r.call));
    const body = JSON.stringify(args);
    expect(body).not.toMatch(/另一个项目|验收私注/);
    const probe = promisify(execFile)('cargo', ['test', '--locked', '--lib', '--manifest-path', 'src-tauri/Cargo.toml',
      'assistant::tests::loopback_tool_probe', '--', '--ignored', '--nocapture']);
    probe.child.stdin!.end(body);
    const { stdout } = await probe;
    return JSON.parse(stdout.match(/^SANDGLASS_RESULT=(.+)$/m)![1]);
  };
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke, transformCallback: () => 1 });
  async function ask(question: string, last?: Turn) {
    const turn = prepareTurn(data, scope, question, last, true);
    const prompt = modelPrompt(data, turn, last);
    expect(prompt).not.toContain('补单位');
    const answer = await runReadOnlyTurn(config, prompt, () => ({ data, scope }), new AbortController().signal);
    return { ...turn, ...answer, model: config.model };
  }
  try {
    const first = await ask('这周哪些交付需要我验收？');
    expect(first.steps.flatMap(s => s.sources)).toContainEqual(expect.objectContaining({ id: 'form', kind: 'deliverable' }));
    expect(first.text).toContain('待审表格');
    expect(calls.some(c => c.name === 'deliverables')).toBe(true);
    calls.length = 0;
    const next = await ask('评审说的第二条改了吗？', first);
    expect(calls).toContainEqual(expect.objectContaining({
      name: 'notes', arguments: expect.objectContaining({ deliverableId: 'form' }),
    }));
    const note = next.steps.flatMap(s => s.sources).find(s => s.id === 'note');
    expect(note).toMatchObject({ kind: 'note', line: 1, projectId });
    expect(next.citations.some(c => c.number === note?.number)).toBe(true);
    expect(next.text).toMatch(/单位/);
    expect(next.text).toMatch(/无法|不能|不确定|未能|不足|尚无|没有.*证据/);
  } finally {
    vi.unstubAllGlobals();
  }
}, 360_000);
