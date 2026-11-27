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
import { AGENT_WRITE_METHODS, runAgentRead } from '../src/domain/agentApi';
import { normalizeSnapshot } from '../src/data/normalize';

const DATA_DIR = process.env.SANDGLASS_DATA_DIR ?? join(homedir(), 'Library', 'Application Support', 'com.sandglass.workbench');
const AGENT_FILE = join(DATA_DIR, 'agent.json');
const DB_FILE = join(DATA_DIR, 'sandglass.db');

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

const s = (description: string) => ({ type: 'string', description });
const TOOLS: Tool[] = [
  {
    name: 'list_projects',
    description: '列出项目：状态（规划中/推进中/阻塞/已完成）、阻塞原因、按阶段算的进度、当前阶段、截止日与剩余天数、停滞天数、累计专注、停手现场。默认不含已归档（已完成）的项目。',
    inputSchema: { type: 'object', properties: { include_archived: { type: 'boolean', description: '是否包含已完成（已归档）的项目' } } },
  },
  {
    name: 'get_project',
    description: '一个项目的详情：各阶段（起止、完成情况、阶段结论）、交付物、未完成任务、链接与本地路径。',
    inputSchema: { type: 'object', properties: { project_id: s('项目 id，或完整的项目名称') }, required: ['project_id'] },
  },
  {
    name: 'get_today',
    description: '今天：要做的任务（逾期、今天截止、排在今天）、今天已完成的、今日专注分钟数与目标、今天的复盘。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_deliverables',
    description: '未交付的交付物，按目标日期排序，标出逾期。',
    inputSchema: { type: 'object', properties: { within_days: { type: 'number', description: '只看今天起多少天内到期的' } } },
  },
  {
    name: 'focus_stats',
    description: '最近 N 天的专注统计：每天分钟数、按项目汇总、活跃天数、完成任务数。',
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: '天数，默认 7，最多 90' } } },
  },
  {
    name: 'add_task',
    description: '新建任务（需要流沙正在运行）。不指定阶段时挂到项目的当前阶段。',
    inputSchema: {
      type: 'object',
      properties: {
        title: s('任务标题'),
        project_id: s('项目 id 或完整名称，可省略'),
        phase_id: s('阶段 id 或阶段名称，可省略'),
        notes: s('备注'),
        due_date: s('截止日期 YYYY-MM-DD'),
        scheduled_date: s('排在哪天做 YYYY-MM-DD'),
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_task',
    description: '把一个任务标为完成（需要流沙正在运行）。任务 id 从 get_today 或 get_project 里拿。',
    inputSchema: { type: 'object', properties: { task_id: s('任务 id') }, required: ['task_id'] },
  },
  {
    name: 'log_unplanned',
    description: '补记一条计划外产出：直接记为今天已完成，并计入专注时长（需要流沙正在运行）。',
    inputSchema: {
      type: 'object',
      properties: { title: s('做了什么'), project_id: s('项目 id 或完整名称，可省略'), minutes: { type: 'number', description: '花了多少分钟，默认 15' } },
      required: ['title'],
    },
  },
  {
    name: 'write_review',
    description: '写当天（或指定日期）的复盘：收获、卡点、下一步、心情 1–5。只更新给出的字段（需要流沙正在运行）。',
    inputSchema: {
      type: 'object',
      properties: {
        date: s('日期 YYYY-MM-DD，默认今天'),
        win: s('今天的收获'),
        blocker: s('卡点'),
        next_step: s('下一步'),
        mood: { type: 'number', description: '心情 1–5' },
      },
    },
  },
];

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
  const isWrite = (AGENT_WRITE_METHODS as readonly string[]).includes(name);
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
        instructions:
          '流沙是本地的多项目推进工作台。先用 list_projects / get_today 了解现状；写操作（add_task、complete_task、log_unplanned、write_review）需要流沙正在运行并打开了本地 Agent 接口。',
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
