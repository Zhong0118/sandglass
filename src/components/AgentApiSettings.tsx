import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronRight, CircleAlert, Copy, LoaderCircle, Plug, RefreshCw } from 'lucide-react';
import { useSandglassStore } from '../store/useSandglassStore';
import {
  checkAgentEnv,
  selfTestAgent,
  setAgentApi,
  type AgentClientInfo,
  type AgentEnv,
  type AgentInfo,
  type AgentSelfTest,
} from '../platform/agentService';
import { isTauriRuntime } from '../data/repository';

const DEFAULT_BRIDGE = '/Applications/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs';

function CopyLine({ label, text }: { label?: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
          {label}
        </span>
      )}
      <div className="flex items-start gap-2 rounded-[var(--radius-md)] px-3 py-2" style={{ background: 'var(--badge-bg)' }}>
        <code className="font-mono-num min-w-0 flex-1 whitespace-pre-wrap break-all text-[11.5px] leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
          {text}
        </code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] hover:bg-[var(--bg-hover)]"
          style={{ color: copied ? 'var(--success)' : 'var(--ink-muted)' }}
          aria-label={`复制${label ? `：${label}` : ''}`}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
    </div>
  );
}

/** 每个助手的接入方式：有命令行的给命令，没有的给配置片段。图形界面的应用拿不到终端 PATH，要写 Node 的完整路径 */
function setupFor(c: AgentClientInfo, bridge: string, nodePath: string | null): { hint: string; text: string } {
  const node = `node "${bridge}"`;
  const json = (cmd: string) =>
    JSON.stringify({ mcpServers: { sandglass: { command: cmd, args: [bridge] } } }, null, 2);
  switch (c.id) {
    case 'claude-code':
      return c.stale
        ? { hint: '登记的是旧位置，在终端执行：', text: `claude mcp remove -s user sandglass; claude mcp add -s user sandglass -- ${node}` }
        : { hint: c.localOnly.length ? '现在只在这些目录下可用，改成全局：' : '在终端执行：', text: `claude mcp add -s user sandglass -- ${node}` };
    case 'codex':
      return c.stale
        ? { hint: '登记的是旧位置，在终端执行：', text: `codex mcp remove sandglass; codex mcp add sandglass -- ${node}` }
        : { hint: '在终端执行：', text: `codex mcp add sandglass -- ${node}` };
    case 'opencode':
      return c.stale
        ? { hint: `登记的是旧位置：在 ${c.configPath} 的 mcp.sandglass 里把路径改成`, text: bridge }
        : { hint: '在终端执行：', text: `opencode mcp add --global sandglass -- ${node}` };
    case 'gemini':
      return { hint: `合并进 ${c.configPath}：`, text: json('node') };
    case 'claude-desktop':
    case 'cursor':
      return { hint: `合并进 ${c.configPath}，然后重启它（图形界面的应用要写 Node 的完整路径）：`, text: json(nodePath ?? 'node') };
  }
}

function ClientRow({ c, env }: { c: AgentClientInfo; env: AgentEnv }) {
  const good = c.registered && !c.stale && c.localOnly.length === 0;
  const warn = c.registered && !good;
  const [open, setOpen] = useState(warn);
  const status = good
    ? '已接入'
    : c.stale
      ? '登记的是旧位置'
      : c.localOnly.length
        ? `只在 ${c.localOnly.length} 个目录下可用`
        : c.installed
          ? '未接入'
          : '没装';
  const tone = good ? 'var(--success)' : warn ? 'var(--warning)' : 'var(--ink-muted)';
  const setup = setupFor(c, env.bridgePath, env.node.path);
  return (
    <div className="flex flex-col gap-1.5" style={{ opacity: c.installed || c.registered ? 1 : 0.6 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-[var(--radius-sm)] py-1 text-left hover:bg-[var(--bg-hover)]" aria-expanded={open}>
        <ChevronRight size={12} className="shrink-0 transition-transform" style={{ transform: open ? 'rotate(90deg)' : undefined, color: 'var(--ink-muted)' }} />
        <span className="flex-1 font-medium" style={{ color: 'var(--ink-primary)' }}>
          {c.name}
        </span>
        <span className="flex items-center gap-1 text-[11.5px]" style={{ color: tone }}>
          {good ? <Check size={12} /> : warn ? <CircleAlert size={12} /> : null}
          {status}
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 pl-5">
          {c.localOnly.length > 0 && (
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              {c.localOnly.join('、')}
            </span>
          )}
          {good ? (
            <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
              已经能用了。要重新登记，可以用：
            </span>
          ) : (
            <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
              {setup.hint}
            </span>
          )}
          <CopyLine text={setup.text} />
        </div>
      )}
    </div>
  );
}

/** 设置页「本地 Agent（MCP）」打开后的说明：连接状态、本机检测、各助手的接入方式、测试连接 */
export function AgentApiDetails() {
  const enabled = useSandglassStore((s) => s.settings.agentApiEnabled);
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [env, setEnv] = useState<AgentEnv | null>(null);
  const [checking, setChecking] = useState(false);
  const [test, setTest] = useState<AgentSelfTest | 'running' | null>(null);
  const desktop = isTauriRuntime();

  const detect = useCallback(async () => {
    setChecking(true);
    try {
      setEnv(await checkAgentEnv());
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void setAgentApi(true).then(setInfo).catch(() => setInfo(null));
    if (desktop) void detect();
  }, [desktop, detect, enabled]);

  if (!enabled) return null;
  const bridge = env?.bridgePath || DEFAULT_BRIDGE;
  const quiet = 'flex h-7 items-center gap-1.5 rounded-[var(--radius-btn)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50';

  return (
    <div className="flex flex-col gap-3 pb-4 pt-1 text-xs">
      <p style={{ color: 'var(--ink-secondary)' }}>
        {info
          ? `接口已在本机 127.0.0.1:${info.port} 上监听，连接信息写在 ${info.configPath}（只有你的账户能读，每次打开都会换新令牌）。`
          : desktop
            ? '正在启动接口…'
            : '浏览器预览里没有本地接口；在桌面版里打开后才能连接。'}
      </p>

      {desktop ? (
        <div className="flex flex-col gap-2 rounded-[var(--radius-md)] p-3" style={{ border: '1px solid var(--hairline)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--ink-secondary)' }}>
              本机的 AI 助手
            </span>
            <button type="button" onClick={() => void detect()} disabled={checking} className={quiet} style={{ color: 'var(--ink-secondary)' }}>
              {checking ? <LoaderCircle size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              重新检测
            </button>
          </div>
          {!env ? (
            <span style={{ color: 'var(--ink-muted)' }}>{checking ? '正在检测 Node 和已安装的助手…' : '没检测到结果'}</span>
          ) : (
            <>
              <div className="flex items-center gap-2 py-1" style={{ color: env.node.ok ? 'var(--ink-secondary)' : 'var(--warning)' }}>
                {env.node.ok ? <Check size={12} style={{ color: 'var(--success)' }} /> : <CircleAlert size={12} />}
                {env.node.ok
                  ? `Node ${env.node.version}（${env.node.path}）`
                  : env.node.version
                    ? `Node ${env.node.version} 太旧了，需要 18 或更高版本`
                    : '没找到 Node：MCP 桥要用 Node 18 或更高版本运行，先到 nodejs.org 装一个'}
              </div>
              {env.clients.map((c) => (
                <ClientRow key={c.id} c={c} env={env} />
              ))}
              <div className="mt-1 flex flex-wrap items-center gap-2 pt-2" style={{ borderTop: '1px solid var(--hairline)' }}>
                <button
                  type="button"
                  disabled={!env.node.ok || test === 'running'}
                  onClick={() => {
                    setTest('running');
                    void selfTestAgent(env.node.path!).then(setTest).catch((e) => setTest({ ok: false, toolCount: 0, todoCount: null, millis: 0, error: String(e) }));
                  }}
                  className={quiet}
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                >
                  {test === 'running' ? <LoaderCircle size={12} className="animate-spin" /> : <Plug size={12} />}
                  测试连接
                </button>
                {test && test !== 'running' && (
                  <span style={{ color: test.ok ? 'var(--success)' : 'var(--danger)' }}>
                    {test.ok
                      ? `通了：${test.toolCount} 个工具，读到今天要做 ${test.todoCount ?? 0} 项（${(test.millis / 1000).toFixed(1)} 秒）`
                      : `没通：${test.error}`}
                  </span>
                )}
              </div>
              <span style={{ color: 'var(--ink-muted)' }}>
                「测试连接」会像助手一样启动一次 MCP 桥，读一次今天要做的，确认整条路是通的。检测只读各助手的配置文件，不会改动它们。
              </span>
            </>
          )}
        </div>
      ) : (
        <>
          <CopyLine label="Claude Code" text={`claude mcp add -s user sandglass -- node "${bridge}"`} />
          <CopyLine label="Codex" text={`codex mcp add sandglass -- node "${bridge}"`} />
          <CopyLine label="OpenCode" text={`opencode mcp add --global sandglass -- node "${bridge}"`} />
        </>
      )}

      <p style={{ color: 'var(--ink-muted)' }}>
        接入后直接跟助手说就行：「看看我今天该先做什么」「论文那个拖了好几次的任务帮我拆一下」「阶段 2 超期了，帮我往后顺一周」「把这周的周报写成发给导师的一段话」。
        助手能读写项目、阶段、任务、交付物、笔记和专注计时；改动前会先列方案给你确认，删除任务和把项目标为已完成要你在流沙里点确认。
        流沙没开时只能读（读的是最近一次保存的数据）；关掉这个开关后，读和写都不提供。
      </p>
    </div>
  );
}
