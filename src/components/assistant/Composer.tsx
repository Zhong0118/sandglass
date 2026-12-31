import { materialChoices, type AttachedMaterial, type MaterialChoice } from '../../assistant/materialRead';
import { resolveScope } from '../../domain/assistant/scope';
import { memoryProjectLabel, type AssistantMemory } from '../../domain/assistant/memory';
import { Fragment, useRef, useState, type RefObject } from 'react';
import { Clock, Square, ArrowUp, Plus, Check, ChevronDown, Laptop, FileText, FolderClosed, GitCompareArrows, CalendarRange, ListTree, NotebookPen, Layers3, Search, Eye, X, Paperclip } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { blankScope, useAssistant, names, type Scope } from '../../assistant/state';
import { planKinds, type PlanKind } from '../../assistant/plan';
import { isImeKey } from '../../utils/ime';
import { ModelPicker } from './ModelSettings';
import { AnchoredPopover } from '../AnchoredPopover';

type Reference = { id: string; title?: string; hint?: string; side?: string } & (
  { kind: 'projects' | 'notes' } | { kind: 'material'; file: MaterialChoice }
);
const planIcons = { project: CalendarRange, steps: ListTree, schedule: GitCompareArrows, review: NotebookPen, slots: Clock };

/** 只留四样：加号、一句范围、回答方式、发送 */
export function Composer({ attachment, pickMaterial, memories, stop, continuing, localReport, model, engine, choose, scope, value, change, cite, send, input, inspect, plan, removePrevious, resumePrevious }: {
  attachment?: { file: MaterialChoice; material?: AttachedMaterial };
  pickMaterial: (file?: MaterialChoice) => void;
  memories: AssistantMemory[];
  stop?: () => void; continuing?: boolean; localReport?: boolean; model: boolean; engine: string; choose: (value: boolean, name?: string) => void; scope: Scope; value: string; change: (text: string) => void; cite: (refs: Scope) => void;
  plan: (kind: PlanKind) => void; send: (model: boolean) => void; input: RefObject<HTMLTextAreaElement | null>; inspect: () => string; removePrevious?: () => void; resumePrevious?: () => void;
}) {
  const prefs = useAssistant(s => s.prefs);
  const projects = useSandglassStore(s => s.projects);
  const notes = useSandglassStore(s => s.notes);
  const task = useSandglassStore(s => scope.taskId ? s.tasks.find(t => t.id === scope.taskId &&
    (!t.projectId || scope.projects.includes(t.projectId)) && (!scope.phaseId || t.milestoneId === scope.phaseId)) : undefined);
  const anchor = useRef<HTMLButtonElement>(null);
  const engines = useRef<HTMLButtonElement>(null);
  const range = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const caret = useRef(0);
  const [menu, toggle] = useState<'add' | 'refs' | 'range' | 'engine'>();
  const [nextModel, editModel] = useState<string>();
  const [cursor, highlight] = useState(0);
  const [query, setQuery] = useState('');
  const configured = prefs.mode === 'model' && !!prefs.config.model;
  const useModel = configured && model;
  function switchMode(next: boolean, name?: string) {
    if (next !== useModel || name) choose(next, name);
    toggle(undefined);
    editModel(undefined);
    input.current?.focus();
  }
  const phase = projects.find(p => p.id === scope.projects[0])?.milestones.find(m => m.id === scope.phaseId);
  const selected = new Set(projects.filter(p => scope.projects.includes(p.id)).map(p => p.id));
  const availableNotes = notes.filter(n => !n.private && (!scope.projects.length || n.projectId && selected.has(n.projectId)));
  const canSearch = selected.size > 0 &&
    (!scope.phaseId || !!phase) && (!scope.taskId || !!task);
  const search = canSearch && !!scope.linkedNotes;
  const needle = query.trim().toLowerCase();
  const files = menu === 'refs' ? resolveScope(useSandglassStore.getState(), scope).projects.flatMap(p =>
    materialChoices(p).map(file => ({
      kind: 'material' as const, id: JSON.stringify([p.id, file.id]), title: file.label, file,
      hint: [memoryProjectLabel(projects, p.id), ...file.deliverables].join(' · '),
      // 只引用一个项目时项目名每行都一样，只写交付物。
      side: scope.projects.length === 1 ? file.deliverables.join(' · ') : undefined,
    }))) : [];
  const list: Reference[] = menu === 'refs' ? [
    ...projects.filter(p => (!scope.phaseId && (!scope.taskId || task?.projectId === null)) || scope.projects.includes(p.id)).map(p => ({ kind: 'projects' as const, title: p.title, id: p.id, hint: p.groupName || '项目' })),
    ...availableNotes.map(n => ({ kind: 'notes' as const, title: n.title || '无标题笔记', id: n.id, hint: '笔记' })),
    ...files,
  ].filter(o => o.title.toLowerCase().includes(needle) || o.kind === 'material' && o.hint.toLowerCase().includes(needle)) : [];
  const checked = (o: Reference) => o.kind === 'material'
    ? attachment?.file.projectId === o.file.projectId && attachment.file.id === o.file.id : scope[o.kind].includes(o.id);
  // 本地资料排在最后，本机规则下只列出不可选。
  const firstFile = list.findIndex(o => o.kind === 'material');
  const selectable = useModel || firstFile < 0 ? list.length : firstFile;
  const current = cursor < selectable ? cursor : -1;
  const loading = !!attachment && !attachment.material;
  function open(at: number) {
    caret.current = at;
    highlight(0);
    toggle('refs');
  }
  function close() { toggle(undefined); setQuery(''); }
  function resume() {
    close();
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(caret.current, caret.current);
  }
  function update(box: HTMLTextAreaElement) {
    const { value: next, selectionStart: at } = box;
    // 中文输入法可能只产生 input / compositionend，键盘事件的 key 通常是 Process。
    if (!composing.current && /[@＠]/.test(next[at - 1] ?? '') && !/[\w.+%-]/.test(next[at - 2] ?? '')) {
      change(next.slice(0, at - 1) + next.slice(at));
      open(at - 1);
    } else change(next);
  }
  function select(option: Reference) {
    const { kind, id } = option;
    if (kind === 'material') {
      if (!useModel) return;
      pickMaterial(checked(option) ? undefined : option.file);
      resume();
      return;
    }
    const ids = scope[kind];
    const remove = ids.includes(id);
    const next = remove ? ids.filter(v => v !== id) : [...ids, id];
    if (kind === 'notes') {
      cite({ ...scope, overview: false, notes: next, linkedNotes: false });
    } else {
      const keep = scope.notes.filter(key => availableNotes.some(n => n.id === key && n.projectId && next.includes(n.projectId)));
      const reset = remove && id === scope.projects[0];
      cite({ ...scope, overview: false, projects: next, notes: keep, linkedNotes: false,
        ...(reset ? { phaseId: undefined, taskId: task?.projectId === null ? task.id : undefined } : {}) });
    }
    if (menu === 'refs') resume();
  }
  const refs = [
    ...scope.projects.map(id => {
      const p = projects.find(p => p.id === id);
      return { title: p?.title ?? '项目已删除', kind: '项目', color: p?.color, remove: () => select({ kind: 'projects', id }) };
    }),
    ...(scope.phaseId ? [{ title: phase?.title ?? '阶段已删除', kind: '阶段', color: '', remove: () => cite({ ...scope, overview: false, linkedNotes: false, phaseId: undefined }) }] : []),
    ...(scope.taskId ? [{ title: task?.title ?? '任务已删除', kind: '任务', color: '', remove: () => cite({ ...scope, overview: false, linkedNotes: false, taskId: undefined }) }] : []),
    ...scope.notes.map(id => ({ title: availableNotes.find(n => n.id === id)?.title ?? '笔记已失效', kind: '笔记', color: '',
      remove: () => select({ kind: 'notes', id }) })),
  ];
  // 说最具体的那一项，其余在浮层里看。
  const main = refs.find(r => r.kind === '任务') ?? refs.find(r => r.kind === '阶段') ?? refs[0];
  const summary = attachment ? (loading ? '读取中 · ' : '仅本轮 · ') + attachment.file.label : main ? main.title + (refs.length > 1 ? ' 等 ' + refs.length + ' 项' : '') + (search ? '，可查关联笔记' : '')
    : scope.overview === false || useModel && !scope.overview ? useModel ? '只发送问题' : '没有引用资料'
      : useModel ? '全部项目概览' : '全部项目';
  const rule = (m: AssistantMemory) => {
    const { scope: owner } = m;
    const label = owner.kind === 'global' ? '全局' : memoryProjectLabel(projects, owner.projectId);
    return <li key={m.id} title={m.text + '\n' + label}><span>{m.text}</span>
      {owner.kind === 'project' && <i style={{ background: projects.find(p => p.id === owner.projectId)?.color }}/>}<small>{label}</small></li>;
  };
  return <div className="as-composer">
    <textarea className="sg-bare" rows={1} aria-label="向项目助理提问" value={stop ? '' : value} readOnly={!!stop} maxLength={4000} ref={input}
      placeholder={stop ? '正在查，可以随时停下' : continuing ? '接着问' : '问' + names[prefs.animal] + '一件事，@ 引用资料'}
      onChange={e => update(e.currentTarget)}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={e => { composing.current = false; update(e.currentTarget); }}
      onKeyDown={e => {
        if (stop || isImeKey(e.nativeEvent) || composing.current) return;
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (value.trim() && !loading) send(useModel); }
      }} />
    <div className="as-toolbar">
      <button className="as-icon" aria-label="草拟计划或引用资料" title="草拟计划或引用资料" aria-expanded={menu === 'add' || menu === 'refs'} inert={!!stop} ref={anchor}
        onClick={() => menu === 'add' || menu === 'refs' ? close() : toggle('add')}><Plus size={16}/></button>
      <AnchoredPopover anchor={anchor} open={menu === 'add'} onClose={close} width={208} label="草拟计划或引用资料">
        {(Object.keys(planKinds) as PlanKind[]).map(kind => {
          const Icon = planIcons[kind];
          return <button key={kind} className="sg-menu-item w-full" onClick={() => { close(); plan(kind); }}><Icon size={14}/>{planKinds[kind]}</button>;
        })}
        <button className="sg-menu-item mt-1 w-full border-t border-[var(--hairline)]" onClick={() => open(input.current?.selectionStart ?? value.length)}><FolderClosed size={14}/>引用项目或笔记</button>
      </AnchoredPopover>
      <AnchoredPopover anchor={anchor} open={menu === 'refs'} onClose={close} width={344} label="引用资料">
        <label className="as-search">
          <Search size={14} />
          <input className="sg-bare min-w-0 flex-1" autoFocus placeholder="查找项目或笔记" aria-label="查找项目或笔记"
            aria-controls="as-references" aria-activedescendant={current < 0 ? undefined : 'as-option-' + current}
            value={query} onChange={e => { setQuery(e.target.value); highlight(0); }}
            onKeyDown={e => {
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === 'Escape') { e.preventDefault(); resume(); }
              if (e.key === 'Enter' && current >= 0) { e.preventDefault(); select(list[current]); }
              if (selectable && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                const i = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + selectable) % selectable;
                highlight(i);
                document.getElementById('as-option-' + i)?.scrollIntoView?.({ block: 'nearest' });
              }
            }} />
        </label>
        <div className="as-references" id="as-references">
          {list.map((o, i) => <Fragment key={o.kind + o.id}>
            {i === firstFile && <p className="as-references-label">{useModel ? '本地资料 · 单份 · 仅本轮' : '切到自有模型后可读本地资料'}</p>}
            <button title={o.kind === 'material' ? o.hint + ' · 单份 · 仅本轮' : undefined} id={'as-option-' + i} className="sg-menu-item w-full" data-active={current === i || undefined}
              onMouseMove={() => highlight(i)} disabled={o.kind === 'material' && !useModel} aria-pressed={checked(o)} onClick={() => select(o)}>
              {o.kind === 'projects' ? <FolderClosed size={14} /> : o.kind === 'notes' ? <FileText size={14} /> : <Paperclip size={14} />}
              <span className="min-w-0 flex-1 truncate text-left" title={o.title}>{o.title}</span>
              <span className="max-w-[42%] truncate text-xs text-[var(--ink-muted)]" title={o.hint}>{o.side ?? o.hint}</span>
              {checked(o) && <Check size={14} />}
            </button></Fragment>)}
          {!list.length && <p className="sg-empty">没有匹配的资料</p>}
        </div>
        {!needle && !scope.projects.length && !scope.taskId && projects.length > 1 &&
          <button className="sg-menu-item mt-1 w-full" onClick={() => {
            cite({ ...scope, overview: false, projects: projects.map(p => p.id) }); resume();
          }}><Layers3 size={14} />引用全部 {projects.length} 个项目</button>}
      </AnchoredPopover>
      {localReport && !attachment ? <span className="as-range is-static"><Laptop size={14}/>本次在本机统计</span> : <>
        <button className="as-range" ref={range} aria-expanded={menu === 'range'} aria-label={useModel ? '查看发送内容' : '查看引用范围'} title={summary}
          onClick={() => toggle(menu === 'range' ? undefined : 'range')}><Eye size={14}/><span className="truncate">{summary}</span></button>
        <AnchoredPopover anchor={range} open={menu === 'range'} width={344} label={useModel ? '发送范围' : '引用范围'} onClose={() => toggle(undefined)}>
          {menu === 'range' && <div className="as-inspect">
            <strong>{useModel && !localReport ? '这次会发送' : '在本机查这些'}</strong>
            {attachment && <div className="as-inspect-row as-inspect-file">
              <Paperclip size={14}/>
              <span className="min-w-0 flex-1 break-words"><b>{attachment.file.label}</b>
                <small>{attachment.material ? attachment.material.format.toUpperCase() + ' · ' + attachment.material.summary : '正在本机读取…'}</small>
                <small>{localReport ? '本次仅在本机统计，不发送文件' : '仅本轮发送，用完即清不落盘'}</small>
              </span>
              <button className="as-icon" aria-label="移除本地资料" onClick={() => pickMaterial()}><X size={13}/></button>
            </div>}
            {refs.map((r, i) => <div className="as-inspect-row" key={i}>
              {r.color ? <i style={{ background: r.color }}/> : null}<span className="min-w-0 flex-1 truncate" title={r.title}>{r.title}</span><small>{r.kind}</small>
              <button className="as-icon" title={'移除引用 · ' + r.title} aria-label={'移除引用 · ' + r.title} onClick={r.remove}><X size={13}/></button>
            </div>)}
            {!refs.length && useModel && projects.length > 0 && <div className="as-inspect-row"><span className="flex-1">项目概览<small>{projects.length} 个项目的名称、进度和截止统计{scope.overview && '，可按需查非隐私笔记标题目录，不含正文'}</small></span>
              <button className="as-switch" role="switch" aria-checked={!!scope.overview} aria-label="附上项目概览" title={scope.overview ? '移除项目概览，只发送问题' : '附上项目概览'}
                onClick={() => cite({ ...scope, overview: !scope.overview })}/></div>}
            {!refs.length && !useModel && <div className="as-inspect-row"><span className="flex-1">{scope.overview === false ? '没有引用资料' : '全部项目'}</span>
              {scope.overview === false && <button className="as-action" onClick={() => cite(blankScope())}>恢复全部项目</button>}</div>}
            {canSearch && <div className="as-inspect-row"><span className="flex-1">按需查关联笔记<small>{search ? useModel ?
              '可按需检索关联笔记。只限所选项目，查到时向模型发送限长片段和行号，不发送全文、路径或原图' : '可按需检索所选项目的关联笔记' : '默认可查非隐私笔记标题目录，正文仅显式引用时可读。开启后可按需查关联笔记片段'}</small></span>
              <button className="as-switch" aria-label="按需检索关联笔记" aria-pressed={search} disabled={!!stop && !search}
                onClick={() => cite({ ...scope, linkedNotes: !search })}/></div>}
            {(memories.length > 0 || scope.skipMemories) && <div className="as-inspect-memory">
              <div className="as-inspect-row"><span className="flex-1">工作约定{scope.skipMemories ? <small>本次不附带，发送后自动恢复</small> : ' · ' + memories.length + ' 条'}</span>
                <button className="as-switch" role="switch" aria-label="本次附带工作约定" aria-checked={!scope.skipMemories}
                  onClick={() => cite({ ...scope, skipMemories: !scope.skipMemories })}/></div>
              {!scope.skipMemories && <>
                <ul>{memories.slice(0, 3).map(rule)}</ul>
                {memories.length > 3 && <details><summary>其余 {memories.length - 3} 条<ChevronDown size={12}/></summary><ul>{memories.slice(3).map(rule)}</ul></details>}
              </>}
            </div>}
            {resumePrevious && useModel && <div className="as-inspect-row"><span className="flex-1">同一服务与范围<small>默认不发送旧问答</small></span>
              <button className="as-action" onClick={resumePrevious}>沿用上文</button></div>}
            {removePrevious && useModel && <div className="as-inspect-row"><span className="flex-1">上轮问答<small>节选，方便接着追问</small></span>
              <button className="as-action" onClick={removePrevious}>移除上轮问答</button></div>}
            {useModel && !loading && !localReport && <details><summary>看原文，发往 {engine}<ChevronDown size={12}/></summary>
              <p className="break-words">{prefs.config.endpoint}</p>
              {refs.length || scope.overview ? <p>模型最多按当前范围补查 4 次，这里是首次发送的正文</p> : null}
              <pre>{inspect()}</pre></details>}
          </div>}
        </AnchoredPopover>
      </>}
      <span className="as-toolbar-end" inert={!!stop}>
        {configured ? <>
          <button className="as-engine" ref={engines} aria-label="回答方式" aria-expanded={menu === 'engine'} title="这次用谁回答"
            onClick={() => toggle(menu === 'engine' ? undefined : 'engine')}>{!useModel && <Laptop size={13}/>}<span className="truncate">{useModel ? engine : '本机规则'}</span><ChevronDown size={12}/></button>
          <AnchoredPopover anchor={engines} open={menu === 'engine'} width={288} align="end" label="回答方式" onClose={() => { toggle(undefined); editModel(undefined); }}>
            <button className="sg-menu-item w-full" aria-pressed={!useModel} aria-label="本机规则" onClick={() => switchMode(false)}><span className="flex-1 text-left">本机规则<small className="as-hint">不联网，查记录和算时间</small></span>{!useModel && <Check size={14}/>}</button>
            <button className="sg-menu-item w-full" aria-pressed={useModel} aria-label="AI 模型" onClick={() => switchMode(true)}><span className="min-w-0 flex-1 truncate text-left">{engine}<small className="as-hint">发送给所选模型</small></span>{useModel && <Check size={14}/>}</button>
            {nextModel === undefined ? <button className="sg-menu-item w-full text-[var(--ink-muted)]" aria-label="选择对话模型" onClick={() => editModel(engine)}>换一个模型</button> :
              <div className="space-y-2 border-t border-[var(--hairline)] px-1 pt-2 text-xs">
                <ModelPicker inline draft={{ ...prefs.config, model: nextModel }} change={editModel} secret="" />
                <button className="as-primary ml-auto" disabled={!nextModel.trim()} onClick={() => switchMode(true, nextModel.trim())}>使用此模型</button>
              </div>}
          </AnchoredPopover>
        </> : !localReport && <span className="as-engine is-static"><Laptop size={13}/>本机规则</span>}
      </span>
      {stop ? <button className="as-send" aria-label="停止" title="停止回答" onClick={stop}><Square size={11} fill="currentColor"/></button> :
      <button className="as-send" aria-label={localReport ? '本机查询' : useModel ? '发送' : '提问'}
        title={localReport ? '在本机查询' : useModel ? '发送给 ' + engine : '本机提问'} disabled={!value.trim() || loading} onClick={() => send(useModel)}>
        <ArrowUp size={16} strokeWidth={2.4} />
      </button>}
    </div>
  </div>;
}
