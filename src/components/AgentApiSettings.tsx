import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useSandglassStore } from '../store/useSandglassStore';
import { setAgentApi, type AgentInfo } from '../platform/agentService';
import { isTauriRuntime } from '../data/repository';

const DEFAULT_BRIDGE = '/Applications/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs';

function CopyLine({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
        {label}
      </span>
      <div className="flex items-start gap-2 rounded-[var(--radius-md)] px-3 py-2" style={{ background: 'var(--badge-bg)' }}>
        <code className="font-mono-num min-w-0 flex-1 break-all text-[11.5px] leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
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
          aria-label={`复制：${label}`}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
    </div>
  );
}

/** 设置页「本地 Agent（MCP）」打开后的说明：连接状态 + 给 Claude Code / Codex 的配置命令 */
export function AgentApiDetails() {
  const enabled = useSandglassStore((s) => s.settings.agentApiEnabled);
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [bridge, setBridge] = useState(DEFAULT_BRIDGE);

  useEffect(() => {
    if (!enabled) return;
    void setAgentApi(true).then(setInfo).catch(() => setInfo(null));
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/path')
        .then(({ resolveResource }) => resolveResource('mcp/sandglass-mcp.mjs'))
        .then(setBridge)
        .catch(() => {});
    }
  }, [enabled]);

  if (!enabled) return null;
  const cmd = `node "${bridge}"`;
  return (
    <div className="flex flex-col gap-3 pb-4 pt-1 text-xs">
      <p style={{ color: 'var(--ink-secondary)' }}>
        {info
          ? `接口已在本机 127.0.0.1:${info.port} 上监听，连接信息写在 ${info.configPath}（只有你的账户能读，每次打开都会换新令牌）。`
          : isTauriRuntime()
            ? '正在启动接口…'
            : '浏览器预览里没有本地接口；在桌面版里打开后才能连接。'}
      </p>
      <CopyLine label="Claude Code" text={`claude mcp add sandglass -- ${cmd}`} />
      <CopyLine label="Codex" text={`codex mcp add sandglass -- ${cmd}`} />
      <p style={{ color: 'var(--ink-muted)' }}>
        需要 Node 18 或更高版本。能读：项目、阶段、今天要做的、交付物、专注统计；能写：新建任务、勾掉任务、补记计划外产出、写复盘。
        流沙没开时只能读（读的是最近一次保存的数据）；关掉这个开关后，读和写都不提供。
      </p>
    </div>
  );
}
