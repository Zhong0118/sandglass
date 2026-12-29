import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, LoaderCircle, RefreshCw } from 'lucide-react';
import { clearModelKey, listModels, modelStatus, runModel, saveModelKey, type ModelConfig, type ModelProtocol } from '../../platform/assistantModel';
import { isImeKey } from '../../utils/ime';
import { AnchoredPopover } from '../AnchoredPopover';
import { Select } from '../Select';

const field = 'sg-field min-w-0 w-full border border-[var(--hairline)] rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2 py-1.5 text-xs';
const button = 'px-btn rounded-[var(--radius-btn)] bg-[var(--badge-bg)] px-3 py-1.5 text-xs disabled:opacity-50';
const services = [
  { value: 'https://api.openai.com/v1', label: 'OpenAI', protocol: 'chat' },
  { value: 'https://api.anthropic.com/v1', label: 'Anthropic', protocol: 'anthropic' },
  { value: 'https://generativelanguage.googleapis.com/v1beta', label: 'Google Gemini', protocol: 'gemini' },
  { value: 'http://localhost:11434/v1', label: 'Ollama', protocol: 'chat' },
  { value: '', label: '自定义', protocol: 'chat' },
] satisfies { value: string; label: string; protocol: ModelProtocol }[];
const formats = [
  { value: 'chat', label: 'OpenAI Chat Completions' }, { value: 'responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic Messages' }, { value: 'gemini', label: 'Google Gemini' },
] satisfies { value: ModelProtocol; label: string }[];

export function ModelPicker({ draft, secret, change, inline = false }: { inline?: boolean; draft: ModelConfig; secret: string; change: (model: string) => void }) {
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  const id = useId();
  const [models, setModels] = useState<string[]>();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [cursor, move] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const search = filter.toLowerCase();
  const matches = (models ?? []).filter(m => m.toLowerCase().includes(search)).slice(0, 100);
  useEffect(() => {
    setOpen(false);
    setModels(undefined);
    setLoading(false);
    setError('');
    return () => { job.current?.abort(); job.current = null; };
  }, [draft.endpoint, draft.protocol, secret]);
  const activeId = open && matches[cursor] ? id + '-' + cursor : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);
  async function discover(refresh = false) {
    if (!draft.endpoint.trim()) return;
    setOpen(true);
    setFilter('');
    move(0);
    if (job.current || (models && !refresh)) return;
    const controller = new AbortController();
    job.current = controller;
    setLoading(true);
    setError('');
    try {
      const list = await listModels({ ...draft, endpoint: draft.endpoint.trim(), model: '' }, secret.trim(), controller.signal);
      if (!controller.signal.aborted) setModels(list);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (job.current === controller) { setLoading(false); job.current = null; }
    }
  }
  function select(model: string) { change(model); setOpen(false); }
  const choices = <div className="text-xs" onMouseDown={e => e.preventDefault()}>
        {loading ? <p role="status" className="p-2">正在获取模型…</p> : error ?
          <p role="status" className="p-2">{error}，仍可手动填写模型 ID</p> : !matches.length &&
          <p role="status" className="p-2">{models?.length ? '没有匹配项，可使用输入的 ID' : '没有可选模型，仍可手动填写模型 ID'}</p>}
        <div id={id} role="listbox" aria-label="可用模型" className="max-h-56 overflow-y-auto">
          {matches.map((model, i) => <button type="button" className="sg-menu-item w-full" key={model} role="option"
            id={id + '-' + i} aria-selected={draft.model === model} tabIndex={-1} data-active={cursor === i || undefined}
            onClick={() => select(model)}><span className="truncate" title={model}>{model}</span>
            {model === draft.model && <Check size={13} className="ml-auto shrink-0" />}</button>)}
        </div>
        {!!models && models.length > 100 && <p className="p-1 text-[var(--ink-muted)]">共 {models.length} 个模型，输入关键字筛选</p>}
      </div>;
  return <div ref={anchor} className="relative flex flex-wrap items-center gap-1">
    <input ref={input} role="combobox" aria-label="模型" aria-expanded={open} aria-controls={open ? id : undefined}
      aria-autocomplete="list" aria-activedescendant={activeId} className={field + ' flex-1 pr-7'} autoComplete="off" spellCheck={false}
      placeholder="选择或输入模型 ID" value={draft.model} onFocus={() => void discover()}
      onBlur={() => { if (!inline) setOpen(false); }}
      onChange={e => { change(e.target.value); setFilter(e.target.value.trim()); move(0); if (models) setOpen(true); }}
      onKeyDown={e => {
        if (isImeKey(e.nativeEvent)) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!open) void discover();
          else if (matches.length) move((cursor + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
        } else if (open && e.key === 'Enter') {
          e.preventDefault();
          if (matches[cursor]) select(matches[cursor]); else setOpen(false);
        }
      }} />
    <button type="button" className="grid size-7 place-items-center rounded-[var(--radius-btn)] text-[var(--ink-muted)] hover:bg-[var(--badge-bg)] absolute right-8 top-0.5" aria-label="选择模型" tabIndex={-1}
      onMouseDown={e => e.preventDefault()} onClick={() => {
        if (open) setOpen(false);
        else if (input.current === document.activeElement) void discover();
        else input.current?.focus();
      }}><ChevronDown size={14} /></button>
    <button type="button" className="grid size-7 place-items-center rounded-[var(--radius-btn)] text-[var(--ink-muted)] hover:bg-[var(--badge-bg)] shrink-0" aria-label="刷新模型列表" title="刷新模型列表"
      disabled={loading || !draft.endpoint.trim()} onMouseDown={e => e.preventDefault()}
      onClick={() => { void discover(true); input.current?.focus(); }}>
      {loading ? <LoaderCircle className="motion-safe:animate-spin" size={14} /> : <RefreshCw size={14} />}
    </button>
    {inline ? open && <div className="min-w-0 w-full">{choices}</div> :
      <AnchoredPopover anchor={anchor} open={open} width={320} onClose={() => setOpen(false)}>
        {choices}
      </AnchoredPopover>}
  </div>;
}

export function ModelSettings({ config, save }: { config: ModelConfig; save: (config: ModelConfig) => boolean }) {
  const [draft, edit] = useState(config);
  const [key, setKey] = useState('');
  const [credentialVersion, resetPicker] = useState(0);
  const [feedback, say] = useState('');
  const [status, show] = useState<Awaited<ReturnType<typeof modelStatus>>>();
  const [busy, setBusy] = useState('');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    let stale = false;
    show(undefined);
    if (config.model) void modelStatus(config).then(s => { if (!stale) show(s); }).catch(() => {});
    return () => { stale = true; };
  }, [config]);
  const preset = services.find(s => s.value === draft.endpoint)?.value ?? '';
  const sameService = draft.endpoint === config.endpoint && draft.protocol === config.protocol;
  const dirty = !sameService || config.model !== draft.model || !!key;
  function configure(endpoint: string, protocol: ModelProtocol) {
    if (endpoint === draft.endpoint && protocol === draft.protocol) return;
    setKey('');
    say('');
    edit({ endpoint, protocol, model: endpoint === draft.endpoint || !preset ? draft.model : '' });
  }
  const execute = async (action: 'save' | 'test' | 'clear') => {
    if (busy) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(action);
    say('');
    const next = { ...draft, model: draft.model.trim(), endpoint: draft.endpoint.trim() };
    try {
      if (action === 'clear') {
        await clearModelKey(config);
        resetPicker(v => v + 1);
        show(s => s && { ...s, hasKey: false });
        say('已从本机凭证库移除当前服务密钥');
        return;
      }
      if (!next.model || !next.endpoint) throw new Error('请填写服务地址和模型 ID');
      if (dirty || action === 'save') {
        const url = new URL(next.endpoint);
        if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) throw new Error('地址中不能含密钥、参数或片段');
        const current = await modelStatus(next);
        if (controller.signal.aborted) return;
        if (key.trim()) await saveModelKey(next, key.trim());
        show({ ...current, hasKey: !!key.trim() || current.hasKey });
        setKey('');
        edit(next);
        if (!save(next)) { say('仅本次有效，本机偏好未写入'); return; }
        say('已保存');
      }
      if (action === 'test') {
        await runModel({ ...next, maxTokens: 16 }, '只回复 OK', () => {}, controller.signal);
        say('已收到回复');
        void modelStatus(next).then(show).catch(() => {});
      }
    } catch (e) {
      say(controller.signal.aborted ? '已停止测试' : e instanceof TypeError ? '请检查服务地址' : (e as Error).message);
    } finally {
      setBusy('');
      job.current = null;
    }
  };
  return <section className="mb-3 space-y-3 rounded-[var(--radius-lg)] border border-[var(--hairline)] bg-[var(--bg-field)] p-4 text-xs">
    <fieldset disabled={!!busy} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,max(220px,45%)),1fr))] gap-3">
      <div className="grid min-w-0 gap-1.5">服务商
        <Select ariaLabel="服务商" value={preset} options={services} onChange={value => {
          const service = services.find(s => s.value === value)!;
          configure(value, value ? service.protocol : draft.protocol);
        }} />
      </div>
      <div className="grid min-w-0 gap-1.5">接口协议
        <Select<ModelProtocol> ariaLabel="接口协议" value={draft.protocol} options={formats}
          onChange={protocol => {
            const base = services.find(s => s.protocol === (protocol === 'responses' ? 'chat' : protocol));
            configure(preset && preset.startsWith('https:') && base ? base.value : draft.endpoint, protocol);
          }} />
      </div>
      <label className="col-span-full grid gap-1.5">服务地址
        <input className={field} value={draft.endpoint} placeholder="https://…/v1" autoComplete="off" spellCheck={false}
          onChange={e => configure(e.target.value, draft.protocol)} />
      </label>
      <label className="grid min-w-0 gap-1.5">API 密钥
        <input className={field} type="password" autoComplete="new-password" placeholder={
          status?.hasKey && sameService ? '已保存，留空沿用' : '本机服务可留空'}
          value={key} onChange={e => { setKey(e.target.value); say(''); }} />
      </label>
      <div className="grid min-w-0 gap-1.5">模型
        <ModelPicker key={credentialVersion} draft={draft} secret={key} change={model => { edit({ ...draft, model }); say(''); }} />
      </div>
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      <button className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5 disabled:opacity-50" disabled={!!busy} onClick={() => void execute('save')}>保存配置</button>
      {busy === 'test' ? <button className={button} onClick={() => job.current?.abort()}>停止测试</button> :
        <button className={button} disabled={!!busy || !draft.model.trim() || !draft.endpoint.trim()} onClick={() => void execute('test')}>{dirty ? '保存并测试' : '测试连接'}</button>}
      {sameService && status?.hasKey && <button className="sg-link" disabled={!!key || !!busy} onClick={() => void execute('clear')}>移除密钥</button>}
      <span role="status" className="text-[var(--ink-muted)] empty:hidden">{feedback}</span>
      {status && status.used > 0 && <span className="ml-auto text-[var(--ink-muted)]">本月约用 {status.used.toLocaleString()} token</span>}
    </div>
    <p className="leading-5 text-[var(--ink-muted)]">密钥保存在系统凭证库。打开模型列表会向所填地址查询，测试只发送「只回复 OK」</p>
  </section>;
}
