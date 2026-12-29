import { useRef, useState, type RefObject } from 'react';
import { Square, ArrowUp, Plus, AtSign, Check, ChevronDown, Laptop, Sparkles, FileText, FolderClosed, Layers3, Search, Eye, X } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { blankScope, useAssistant, names, type Scope } from '../../assistant/state';
import { isImeKey } from '../../utils/ime';
import { ModelPicker } from './ModelSettings';
import { AnchoredPopover } from '../AnchoredPopover';

type Reference = { kind: 'projects' | 'notes'; title: string; id: string; hint?: string };

export function Composer({ stop, continuing, localReport, model, engine, choose, scope, value, change, cite, send, quick, input, inspect, plan, removePrevious }: {
  stop?: () => void; continuing?: boolean; localReport?: boolean; model: boolean; engine: string; choose: (value: boolean, name?: string) => void; scope: Scope; value: string; change: (text: string) => void; cite: (refs: Scope) => void;
  plan: () => void; send: (model: boolean) => void; quick: boolean; input: RefObject<HTMLTextAreaElement | null>; inspect: () => string; removePrevious?: () => void;
}) {
  const prefs = useAssistant(s => s.prefs);
  const projects = useSandglassStore(s => s.projects);
  const notes = useSandglassStore(s => s.notes);
  const task = useSandglassStore(s => scope.taskId ? s.tasks.find(t => t.id === scope.taskId &&
    (!t.projectId || scope.projects.includes(t.projectId)) && (!scope.phaseId || t.milestoneId === scope.phaseId)) : undefined);
  const anchor = useRef<HTMLButtonElement>(null);
  const engines = useRef<HTMLButtonElement>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [nextModel, editModel] = useState('');
  const inspectAnchor = useRef<HTMLButtonElement>(null);
  const [inspecting, setInspecting] = useState(false);
  const composing = useRef(false);
  const caret = useRef(0);
  const [picker, toggle] = useState(false);
  const [cursor, highlight] = useState(0);
  const [query, setQuery] = useState('');
  const configured = prefs.mode === 'model' && !!prefs.config.model;
  const useModel = configured && model;
  function switchMode(next: boolean) {
    if (next !== useModel) choose(next);
    setInspecting(false);
    setPickingModel(false);
    input.current?.focus();
  }
  const phase = projects.find(p => p.id === scope.projects[0])?.milestones.find(m => m.id === scope.phaseId);
  const selected = new Set(projects.filter(p => scope.projects.includes(p.id)).map(p => p.id));
  const availableNotes = scope.projects.length ? notes.filter(n => n.projectId && selected.has(n.projectId)) : notes;
  const canSearch = selected.size > 0 &&
    (!scope.phaseId || !!phase) && (!scope.taskId || !!task);
  const search = canSearch && !!scope.linkedNotes;
  const needle = query.trim().toLowerCase();
  const list: Reference[] = picker ? [
    ...projects.filter(p => (!scope.phaseId && (!scope.taskId || task?.projectId === null)) || scope.projects.includes(p.id)).map(p => ({ kind: 'projects' as const, title: p.title, id: p.id, hint: p.groupName || '项目' })),
    ...availableNotes.map(n => ({ kind: 'notes' as const, title: n.title || '无标题笔记', id: n.id, hint: '笔记' })),
  ].filter(o => o.title.toLowerCase().includes(needle)) : [];
  function open(at: number) {
    caret.current = at;
    highlight(0);
    toggle(true);
  }
  function close() { toggle(false); setQuery(''); }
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
  function select({ kind, id }: Pick<Reference, 'kind' | 'id'>) {
    const ids = scope[kind];
    const remove = ids.includes(id);
    const next = remove ? ids.filter(v => v !== id) : [...ids, id];
    if (kind === 'notes') {
      cite({ ...scope, overview: false, notes: next, linkedNotes: false });
    } else {
      const keep = scope.notes.filter(key => notes.some(n => n.id === key && n.projectId && next.includes(n.projectId)));
      const reset = remove && id === scope.projects[0];
      cite({ ...scope, overview: false, projects: next, notes: keep, linkedNotes: false,
        ...(reset ? { phaseId: undefined, taskId: task?.projectId === null ? task.id : undefined } : {}) });
    }
    if (picker) resume();
    else input.current?.focus();
  }
  const refs = [
    ...scope.projects.map(id => {
      const p = projects.find(p => p.id === id);
      return { title: p?.title ?? '项目已删除', color: p?.color, remove: () => select({ kind: 'projects', id }) };
    }),
    ...(scope.phaseId ? [{ title: phase?.title ?? '阶段已删除', color: '', remove: () => cite({ ...scope, overview: false, linkedNotes: false, phaseId: undefined }) }] : []),
    ...(scope.taskId ? [{ title: task?.title ?? '任务已删除', color: '', remove: () => cite({ ...scope, overview: false, linkedNotes: false, taskId: undefined }) }] : []),
    ...scope.notes.map(id => ({ title: availableNotes.find(n => n.id === id)?.title ?? '笔记已失效', color: '',
      remove: () => select({ kind: 'notes', id }) })),
  ];
  return <div className="as-composer" data-engine={useModel && !localReport ? 'model' : 'local'}>
    {refs.length > 0 && <div className="as-scroll as-refs">
      {canSearch && <button className="as-chip" aria-label="按需检索关联笔记" aria-pressed={search}
        title="按需检索所选项目的关联笔记，仅显示限长片段" disabled={!!stop && !search}
        onClick={() => cite({ ...scope, linkedNotes: !search })}>
        <FileText size={12}/>{search ? '可查关联笔记' : '仅显式引用笔记'}
      </button>}
      {refs.map((r, i) => <button className="as-chip" key={i} title={'移除引用 · ' + r.title} onClick={r.remove}>
        {r.color && <i style={{ background: r.color }} />}<span className="truncate">{r.title}</span><X size={11} />
      </button>)}
    </div>}
    <textarea className="sg-bare" rows={quick ? 1 : 2} aria-label="向项目助理提问" value={stop ? '' : value} readOnly={!!stop} maxLength={4000} ref={input}
      placeholder={stop ? '正在回答…' : (continuing ? '继续聊' : '问' + names[prefs.animal]) + '，输入 @ 引用项目或笔记'}
      onChange={e => update(e.currentTarget)}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={e => { composing.current = false; update(e.currentTarget); }}
      onKeyDown={e => {
        if (stop || isImeKey(e.nativeEvent) || composing.current) return;
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (value.trim()) send(useModel); }
      }} />
    <div className="as-toolbar">
      <div className="as-input-tools" inert={!!stop}>
      <button className="as-icon" aria-label="草拟计划" title="草拟计划、拆任务、调排期或写复盘" onClick={plan}><Plus size={17}/></button>
      <button className="as-icon" aria-label="引用项目或笔记" aria-expanded={picker} title="引用项目或笔记" ref={anchor}
        onClick={() => picker ? close() : open(input.current?.selectionStart ?? value.length)}><AtSign size={15} /></button>
      <AnchoredPopover anchor={anchor} open={picker} onClose={close} width={316} label="引用资料">
        <label className="as-search">
          <Search size={14} />
          <input className="sg-bare min-w-0 flex-1" autoFocus placeholder="查找项目或笔记" aria-label="查找项目或笔记"
            aria-controls="as-references" aria-activedescendant={list[cursor] && 'as-option-' + cursor}
            value={query} onChange={e => { setQuery(e.target.value); highlight(0); }}
            onKeyDown={e => {
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === 'Escape') { e.preventDefault(); resume(); }
              if (e.key === 'Enter' && list[cursor]) { e.preventDefault(); select(list[cursor]); }
              if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                const i = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
                highlight(i);
                document.getElementById('as-option-' + i)?.scrollIntoView?.({ block: 'nearest' });
              }
            }} />
        </label>
        <div className="as-references" id="as-references">
          {list.map((o, i) =>
            <button key={o.kind + o.id} id={'as-option-' + i} className="sg-menu-item w-full" data-active={cursor === i || undefined}
              onMouseMove={() => highlight(i)} aria-pressed={scope[o.kind].includes(o.id)} onClick={() => select(o)}>
              {o.kind === 'projects' ? <FolderClosed size={14} /> : <FileText size={14} />}
              <span className="min-w-0 flex-1 truncate text-left">{o.title}</span>
              <span className="max-w-20 truncate text-[11px] opacity-70">{o.hint}</span>
              {scope[o.kind].includes(o.id) && <Check size={14} />}
            </button>)}
          {!list.length && <p className="sg-empty">没有匹配的资料</p>}
        </div>
        {!needle && !scope.projects.length && !scope.taskId && projects.length > 1 &&
          <button className="sg-menu-item mt-1 w-full" onClick={() => {
            cite({ ...scope, overview: false, projects: projects.map(p => p.id) }); resume();
          }}><Layers3 size={14} />引用全部 {projects.length} 个项目</button>}
      </AnchoredPopover>
      {!refs.length && scope.overview === false && !useModel ?
        <button className="as-action" aria-label="恢复全部项目" onClick={() => cite(blankScope())}>
          未引用资料 · 恢复全部项目
        </button> : localReport ? <span className="as-local"><Laptop size={13}/>本次在本机统计</span> : !refs.length && (useModel && projects.length ?
        <button className="as-action as-overview" aria-pressed={!!scope.overview}
          onClick={() => cite({ ...scope, overview: !scope.overview })}
          title={scope.overview ? '移除项目概览，只发送问题' : '附上项目名、各层级的截止与逾期统计、阶段进度和交付状态'}>
          <Layers3 size={13} /><span className="truncate">{scope.overview ? '项目概览 · ' + projects.length : '仅问题'}</span>
          {scope.overview && <X size={11} />}
        </button> : <span className="as-context"><FolderClosed size={13}/>{useModel ? '仅问题' : '全部项目'}</span>)}
      </div>
      <div className="as-answer-tools" inert={!!stop}>
      {useModel && !localReport && <>
        <button className="as-icon" ref={inspectAnchor} onClick={() => setInspecting(!inspecting)}
          aria-expanded={inspecting} aria-label="查看发送内容" title="查看发送内容"><Eye size={15} /></button>
        <AnchoredPopover anchor={inspectAnchor} open={inspecting} width={340} align="end" label="发送范围" onClose={() => setInspecting(false)}>
          {inspecting && <div className="as-inspect text-xs">
            <strong className="break-all">{engine}</strong>
            <div className="mb-2 break-all text-[var(--ink-muted)]">{prefs.config.endpoint}</div>
            <p className="mb-2">{search ? '可按需检索关联笔记。仅限所选项目，查到时向模型发送限长片段和行号，不发送全文、路径或原图。' : '笔记范围 · 仅显式引用'}</p>
            {refs.length || scope.overview ? <p className="mb-2">模型最多按当前范围补查 4 次。下方为首次发送的正文。</p> : null}
            {removePrevious && <button className="sg-link mb-2" onClick={removePrevious}>移除上轮问答</button>}
            <pre>{inspect()}</pre>
          </div>}
        </AnchoredPopover>
      </>}
      {useModel && !localReport && <>
        <button className="as-action as-engine" ref={engines} title={'切换模型 · ' + engine} aria-label="选择对话模型"
          aria-expanded={pickingModel} onClick={() => { editModel(engine); setPickingModel(!pickingModel); }}>
          <span className="truncate">{engine}</span><ChevronDown size={13} />
        </button>
        <AnchoredPopover anchor={engines} open={pickingModel} width={308} align="end" label="选择对话模型" onClose={() => setPickingModel(false)}>
          <div className="space-y-2 text-xs">
            <strong>本次对话</strong>
            <ModelPicker inline draft={{ ...prefs.config, model: nextModel }} change={editModel} secret="" />
            <div className="flex items-center justify-between">
              <button className="as-action" onClick={() => setPickingModel(false)}>取消</button>
              <button className="as-primary" disabled={!nextModel.trim()} onClick={() => {
                choose(true, nextModel.trim()); setPickingModel(false); input.current?.focus();
              }}>使用此模型</button>
            </div>
          </div>
        </AnchoredPopover>
      </>}
      {configured ? <div className="as-modes" role="group" aria-label="回答方式" data-model={useModel}>
        <button type="button" aria-pressed={!useModel} onClick={() => switchMode(false)} title="用本机规则回答，不请求模型">
          <Laptop size={14}/>本机规则
        </button>
        <button type="button" aria-pressed={useModel} onClick={() => switchMode(true)} title="使用所选模型对话">
          <Sparkles size={14}/>AI 模型
        </button>
      </div> : !localReport && <span className="as-offline"><Laptop size={14}/>本机规则</span>}
      </div>
      {stop ? <button className="as-primary" aria-label="停止" title="停止回答" onClick={stop}><Square size={13} fill="currentColor"/></button> :
      <button className="as-primary" aria-label={localReport ? '本机查询' : useModel ? '发送' : '提问'}
        title={localReport ? '在本机查询' : useModel ? '发送给 ' + engine : '本机提问'} disabled={!value.trim()} onClick={() => send(useModel)}>
        <ArrowUp size={17} strokeWidth={2.4} />
      </button>}
    </div>
  </div>;
}
