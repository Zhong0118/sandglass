/**
 * 流沙 · Sandglass 的 MCP 桥（stdio）。给 Claude Code、Codex 等本地 Agent 用。
 *
 * - 应用开着并且在设置里打开了「本地 Agent 接口」：读写都交给应用（数据最新，写入和界面操作走同一条路）。
 * - 应用没开：只读，直接以只读方式打开数据库读快照；写操作会提示先打开应用。
 *
 * 构建：node scripts/build-mcp.mjs → dist-mcp/sandglass-mcp.mjs（打包进 App 的 Resources/mcp/）
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { runAgentRead } from '../src/domain/agentApi';
import { AGENT_INSTRUCTIONS, AGENT_TOOLS, AGENT_WRITE_METHODS } from '../src/domain/agentTools';
import { normalizeSnapshot } from '../src/data/normalize';

const DATA_DIR = process.env.SANDGLASS_DATA_DIR ?? join(homedir(), 'Library', 'Application Support', 'com.sandglass.workbench');
const AGENT_FILE = join(DATA_DIR, 'agent.json');
const DB_FILE = join(DATA_DIR, 'sandglass.db');

type Args = Record<string, unknown>;
const TOOLS = AGENT_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

class AppNotRunning extends Error {}

function agentConfig(): { port: number; token: string; pid: number } | null {
  if (!existsSync(AGENT_FILE)) return null;
  try {
    const cfg = JSON.parse(readFileSync(AGENT_FILE, 'utf8'));
    process.kill(cfg.pid, 0); // 进程不在了会抛错
    return cfg;
  } catch {
    return null;
  }
}

async function callApp(method: string, args: Args): Promise<unknown> {
  const cfg = agentConfig();
  if (!cfg) throw new AppNotRunning();
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${cfg.port}/rpc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AppNotRunning();
  }
  const body = (await res.json()) as { ok: boolean; data?: unknown; error?: string };
  if (!body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body.data;
}

function readSnapshotFromDb(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!existsSync(DB_FILE)) return reject(new Error(`没找到流沙的数据库：${DB_FILE}`));
    execFile(
      '/usr/bin/sqlite3',
      ['-readonly', DB_FILE, "SELECT value FROM sandglass_kv WHERE key = 'snapshot'"],
      { maxBuffer: 256 * 1024 * 1024 },
      (err, stdout) => (err ? reject(new Error(`读取数据库失败：${err.message}`)) : resolve(stdout)),
    );
  });
}

async function runTool(name: string, args: Args): Promise<{ data: unknown; note?: string }> {
  if (!TOOLS.some((t) => t.name === name)) throw new Error(`没有这个工具：${name}`);
  const isWrite = AGENT_WRITE_METHODS.includes(name);
  try {
    return { data: await callApp(name, args) };
  } catch (err) {
    if (!(err instanceof AppNotRunning)) throw err;
    if (isWrite) {
      throw new Error('写入需要流沙正在运行，并且打开了「本地 Agent 接口」（设置 → 本地 Agent（MCP））。');
    }
  }
  const raw = await readSnapshotFromDb();
  if (!raw.trim()) throw new Error('数据库里还没有数据：先打开一次流沙。');
  const snap = normalizeSnapshot(JSON.parse(raw));
  // 设置里关着「本地 Agent 接口」= 不对外提供任何数据，读也不行
  if (!snap.settings.agentApiEnabled) {
    throw new Error('流沙的「本地 Agent 接口」是关着的。需要的话在流沙的 设置 → 本地 Agent（MCP）里打开它。');
  }
  return { data: runAgentRead(snap, name, args), note: '（流沙没在运行：以上是最近一次保存的内容，只读）' };
}

/* ---------------- MCP stdio：每行一条 JSON-RPC ---------------- */

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function onMessage(msg: { id?: number | string; method?: string; params?: Record<string, unknown> }) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // 通知，不用回
  const reply = (result: unknown) => send({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'sandglass', title: '流沙 · Sandglass', version: __APP_VERSION__ },
        instructions: AGENT_INSTRUCTIONS,
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(params.name ?? '');
      const args = (params.arguments as Args) ?? {};
      try {
        const { data, note } = await runTool(name, args);
        const text = JSON.stringify(data, null, 2) + (note ? `\n${note}` : '');
        return reply({ content: [{ type: 'text', text }] });
      } catch (err) {
        return reply({ content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true });
      }
    }
    default:
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  void onMessage(msg);
});
