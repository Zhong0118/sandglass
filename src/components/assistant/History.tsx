import { useMemo, useRef, useState } from 'react';
import { ArchiveRestore, ChevronDown, Ellipsis, Pencil, Pin, PinOff, Search, Trash2, X } from 'lucide-react';
import { findTopics, type Topic, type HistoryFilter } from '../../assistant/topics';
import { useSandglassStore } from '../../store/useSandglassStore';
import { isoDateOfTs, shiftIso, todayIso } from '../../utils/date';
import { AnchoredPopover } from '../AnchoredPopover';
import { isImeKey } from '../../utils/ime';

function TopicActions({ topic, update, remove, rename }: {
  topic: Topic; update: (t: Topic) => void; remove: () => void; rename: () => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, set] = useState(false);
  const pin = topic.pinned ? '取消置顶' : '置顶';
  return <div className="as-topic-actions" data-open={open || undefined}>
    <button className="as-icon" aria-label={pin + '「' + topic.title + '」'} title={pin}
      onClick={() => update({ ...topic, pinned: !topic.pinned })}>{topic.pinned ? <PinOff size={14}/> : <Pin size={14}/>}</button>
    <button className="as-icon" data-danger aria-label={'删除「' + topic.title + '」'} title="删除" onClick={remove}><Trash2 size={14}/></button>
    <button className="as-icon" ref={anchor} aria-expanded={open} aria-label={'管理「' + topic.title + '」'} onClick={() => set(!open)}><Ellipsis size={15}/></button>
    <AnchoredPopover anchor={anchor} open={open} onClose={() => set(false)} align="end" width={156}>
      <div className="flex flex-col">
        <button className="sg-menu-item" onClick={rename}><Pencil size={13}/>重命名</button>
        <button className="sg-menu-item" onClick={() => { set(false); update({ ...topic, archived: !topic.archived }); }}>
          <ArchiveRestore size={13}/>{topic.archived ? '恢复' : '归档'}
        </button>
      </div>
    </AnchoredPopover>
  </div>;
}
function when(updated: number) {
  const date = isoDateOfTs(updated), today = todayIso();
  if (date !== today) return date === shiftIso(today, -1) ? '昨天' : date.slice(5).replace('-', '/');
  const minutes = Math.floor((Date.now() - updated) / 60000);
  return minutes < 1 ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : Math.floor(minutes / 60) + ' 小时前';
}

function ProjectFilter({ filter, set }: { filter: HistoryFilter; set: (f: HistoryFilter) => void }) {
  const projects = useSandglassStore(s => s.projects);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, toggle] = useState(false);
  const [search, type] = useState('');
  const options = [{ id: '', title: '全部项目', color: '' }, { id: '-', title: '未关联项目', color: '' }, ...projects];
  const choices = options.filter(p => p.title.toLowerCase().includes(search.trim().toLowerCase()));
  const active = options.find(p => p.id === filter.project);
  function pick(project: string) { set({ ...filter, project }); toggle(false); type(''); }
  return <>
    <button className="as-action min-w-0" ref={anchor} data-on={!!filter.project || undefined} aria-expanded={open} aria-label="按项目筛选" title={active?.title} onClick={() => toggle(!open)}>
      <span className="truncate">{active?.title ?? '已删除项目'}</span><ChevronDown size={12} />
    </button>
    <AnchoredPopover open={open} anchor={anchor} align="end" onClose={() => toggle(false)}>
      <input aria-label="筛选项目" className="mb-1 w-full p-1 text-xs" autoFocus placeholder="输入项目名" value={search} onChange={e => type(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && choices[0] && !isImeKey(e.nativeEvent)) pick(choices[0].id); }} />
      <div className="max-h-52 overflow-y-auto">
        {choices.map(p => <button key={p.id} className="sg-menu-item w-full" aria-pressed={p.id === filter.project} onClick={() => pick(p.id)}>{p.color && <i className="as-dot" style={{ background: p.color }}/>}<span className="truncate">{p.title}</span></button>)}
        {!choices.length && <p className="sg-empty">没有匹配的项目</p>}
      </div>
    </AnchoredPopover>
  </>;
}

export function History({ topics, hiddenNotes, filter, set, select, update, remove, current, wide, busy }: {
  topics: Topic[]; hiddenNotes: Set<string>; filter: HistoryFilter; set: (f: HistoryFilter) => void;
  select: (t: Topic, index: number) => void; update: (t: Topic) => void; remove: (t: Topic) => void;
  current?: string; wide: boolean; busy: boolean;
}) {
  const projects = useSandglassStore(s => s.projects);
  const matches = useMemo(() => findTopics(topics, projects, filter, hiddenNotes), [topics, projects, filter, hiddenNotes]);
  const projectById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);
  const archived = topics.filter(t => t.archived).length;
  const [editing, edit] = useState<{ id: string; title: string }>();
  const search = useRef<HTMLInputElement>(null);
  function save(topic: Topic) {
    const title = editing?.title.trim();
    if (!title || busy) return;
    update({ ...topic, title });
    edit(undefined);
  }
  return <div className="as-history" role="region" aria-label="历史对话">
    <label className="as-find">
      <Search size={14}/>
      <input ref={search} className="sg-bare" autoFocus={!wide} placeholder="搜标题、聊过的话或项目" aria-label="搜索对话"
        value={filter.query} onKeyDown={e => {
          if (!busy && e.key === 'Enter' && !isImeKey(e.nativeEvent) && matches.length) select(matches[0].topic, matches[0].match);
        }} onChange={e => set({ ...filter, query: e.target.value })} />
      {filter.query && <button className="as-icon" aria-label="清空搜索" title="清空搜索" onClick={() => { set({ ...filter, query: '' }); search.current?.focus(); }}><X size={13}/></button>}
    </label>
    <div className="as-filters">
      {(['recent', 'pin', 'archive'] as const).map(tab => <button key={tab} className="as-action" aria-pressed={filter.tab === tab}
        onClick={() => { edit(undefined); set({ ...filter, tab }); }}>
        {tab === 'recent' ? '全部' : tab === 'pin' ? '置顶' : archived ? '归档 ' + archived : '归档'}
      </button>)}
      <div className="as-project-filter"><ProjectFilter filter={filter} set={set}/></div>
    </div>
    <div className="as-scroll as-topics">
      {matches.map(({ topic, ids, match, excerpt }) => <div className="as-row" key={topic.id} data-active={current === topic.id || undefined}>
        {editing?.id === topic.id ? <div className="as-rename">
          <input autoFocus aria-label="话题名称" title="回车保存，Esc 取消" maxLength={80} onFocus={e => e.currentTarget.select()} value={editing.title} onChange={e => edit({ ...editing, title: e.target.value })}
            onKeyDown={e => {
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === 'Enter') save(topic);
              if (e.key === 'Escape') { e.preventDefault(); edit(undefined); }
            }}/>
          <button className="as-action" disabled={busy || !editing.title.trim()} onClick={() => save(topic)}>保存</button>
        </div> : <>
          <button className="as-topic" aria-label={topic.title} aria-current={current === topic.id || undefined} disabled={busy} onClick={() => select(topic, match)}>
            <span className="flex min-w-0 items-center gap-1.5">{topic.pinned && <Pin size={12}/>}<span className="truncate" title={topic.title}>{topic.title}</span></span>
            <small>
              {ids.slice(0, 2).map(id => <i className="as-dot" key={id} title={projectById.get(id)?.title ?? '已删除'} style={{ background: projectById.get(id)?.color }}/>)}
              <span className="truncate">{excerpt || topic.turns.length + ' 轮'}</span>
              <time title={new Date(topic.updated).toLocaleString('zh-CN')}>{when(topic.updated)}</time>
            </small>
          </button>
          {!busy && <TopicActions topic={topic} update={update} remove={() => remove(topic)} rename={() => edit({ id: topic.id, title: topic.title })}/>}
        </>}
      </div>)}
      {!matches.length && <p className="as-none">{topics.length ? '没有匹配的话题' : '收到第一条回答后，话题会自动保存在本机'}</p>}
    </div>
  </div>;
}
