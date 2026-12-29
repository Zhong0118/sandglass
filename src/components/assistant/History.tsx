import { useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ChevronDown, Ellipsis, FolderClosed, MessageSquare, Pencil, Pin, Search, Trash2 } from 'lucide-react';
import { findTopics, type Topic, type HistoryFilter } from '../../assistant/topics';
import { useSandglassStore } from '../../store/useSandglassStore';
import { isoDateOfTs, shiftIso, todayIso } from '../../utils/date';
import { AnchoredPopover } from '../AnchoredPopover';
import { isImeKey } from '../../utils/ime';

function TopicMenu({ topic, update, remove }: { topic: Topic; update: (t: Topic) => void; remove: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, set] = useState(false);
  const [title, edit] = useState<string>();
  function close() { set(false); edit(undefined); }
  function change(data: Partial<Topic>) { update({ ...topic, ...data }); close(); }
  return <>
    <button className="as-icon" ref={anchor} aria-label={'管理「' + topic.title + '」'} onClick={() => set(!open)}><Ellipsis size={15} /></button>
    <AnchoredPopover anchor={anchor} open={open} onClose={close} align="end" width={204}>
      {title !== undefined ? <form className="flex items-center gap-1" onSubmit={e => {
        e.preventDefault(); if (title.trim()) change({ title: title.trim() });
      }}>
        <input className="min-w-0 flex-1 text-xs" maxLength={80} value={title} autoFocus aria-label="话题名称" onChange={e => edit(e.target.value)} />
        <button className="sg-link shrink-0" disabled={!title.trim()}>保存</button>
      </form> : <div className="flex flex-col">
        <button className="sg-menu-item" onClick={() => edit(topic.title)}><Pencil size={13} />重命名</button>
        <button className="sg-menu-item" onClick={() => change({ pinned: !topic.pinned })}><Pin size={13} />{topic.pinned ? '取消置顶' : '置顶'}</button>
        <button className="sg-menu-item" onClick={() => change({ archived: !topic.archived })}><ArchiveRestore size={13} />{topic.archived ? '恢复' : '归档'}</button>
        <button className="sg-menu-item text-[var(--danger)]" onClick={() => { close(); remove(); }}><Trash2 size={13} />删除</button>
      </div>}
    </AnchoredPopover>
  </>;
}
function section(t: Topic) {
  const date = isoDateOfTs(t.updated);
  const today = todayIso();
  return t.pinned ? '置顶' : date === today ? '今天' : date === shiftIso(today, -1) ? '昨天' : date >= shiftIso(today, -6) ? '近七天' : '更早';
}

export function History({ topics, filter, set, select, update, remove, back }: {
  topics: Topic[]; filter: HistoryFilter; set: (f: HistoryFilter) => void;
  select: (t: Topic, index: number) => void; update: (t: Topic) => void; remove: (t: Topic) => void; back: () => void;
}) {
  const projects = useSandglassStore(s => s.projects);
  const matches = useMemo(() => findTopics(topics, projects, filter), [topics, projects, filter]);
  const projectById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, toggle] = useState(false);
  const [search, type] = useState('');
  const options = [{ id: '', title: '全部项目' }, { id: '-', title: '未关联项目' }, ...projects];
  const choices = options.filter(p => p.title.toLowerCase().includes(search.trim().toLowerCase()));
  function pick(project: string) { set({ ...filter, project }); toggle(false); type(''); }
  return <div className="as-history" role="region" aria-label="历史对话">
    <div className="flex items-center gap-2.5">
      <label className="as-field flex-1"><Search size={14} /><input className="sg-bare" autoFocus placeholder="搜索标题、消息或项目" aria-label="搜索对话"
        value={filter.query} onKeyDown={e => {
          if (e.key === 'Enter' && !isImeKey(e.nativeEvent) && matches.length) select(matches[0].topic, matches[0].match);
        }} onChange={e => set({ ...filter, query: e.target.value })} /></label>
      <button className="as-field max-w-[40%]" ref={anchor} onClick={() => toggle(!open)}>
        <FolderClosed size={14} /><span className="truncate">{options.find(p => p.id === filter.project)?.title ?? '已删除项目'}</span><ChevronDown size={12} />
      </button>
      <AnchoredPopover open={open} anchor={anchor} align="end" onClose={() => toggle(false)}>
        <input aria-label="筛选项目" className="mb-1 w-full p-1 text-xs" autoFocus placeholder="输入项目名" value={search} onChange={e => type(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && choices[0] && !isImeKey(e.nativeEvent)) pick(choices[0].id); }} />
        <div className="max-h-52 overflow-y-auto">
          {choices.map(p => <button key={p.id} className="sg-menu-item w-full" onClick={() => pick(p.id)}><span className="truncate">{p.title}</span></button>)}
          {!choices.length && <p className="sg-empty">没有匹配的项目</p>}
        </div>
      </AnchoredPopover>
    </div>
    <div className="as-tabs">
      {(['recent', 'pin', 'archive'] as const).map(tab => <button key={tab} aria-pressed={tab === filter.tab}
        onClick={() => set({ ...filter, tab })}>{tab === 'recent' ? '最近' : tab === 'pin' ? '置顶' : <><Archive size={13} />归档</>}</button>)}
    </div>
    <div className="as-scroll -mx-2 min-h-0 flex-1">
      {matches.map(({ topic, ids, match, excerpt }, i) => <div key={topic.id}>
        {(!i || section(matches[i - 1].topic) !== section(topic)) && <div className="px-2 pb-0.5 pt-2 text-[11px] text-[var(--ink-muted)]">{section(topic)}</div>}
        <div className="as-row">
          <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => select(topic, match)}>
            {topic.pinned ? <Pin size={13} /> : <MessageSquare size={13} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{topic.title}</span>
              {excerpt && <span className="block truncate text-xs text-[var(--ink-muted)]">{excerpt}</span>}
            </span>
            {ids.slice(0, 2).map(id => <span className="as-tag" key={id}><i style={{ background: projectById.get(id)?.color }} />
              <span className="truncate">{projectById.get(id)?.title ?? '已删除'}</span></span>)}
            {ids.length > 2 && <small>+{ids.length - 2}</small>}
            <time className="w-12 text-right text-[11px]">{isoDateOfTs(topic.updated) === todayIso()
              ? new Date(topic.updated).toTimeString().slice(0, 5) : isoDateOfTs(topic.updated).slice(5).replace('-', '/')}</time>
          </button>
          <TopicMenu topic={topic} update={update} remove={() => remove(topic)} />
        </div>
      </div>)}
      {!matches.length && <p className="sg-empty py-10 text-center">{topics.length ? '没有符合条件的对话' : '还没有保存的话题。快问后点「接着聊」即可保留。'}</p>}
    </div>
    <div className="flex justify-between pt-3 text-xs text-[var(--ink-muted)]">
      <span>{matches.length} 段对话</span><button className="sg-link" onClick={back}>返回对话 →</button>
    </div>
  </div>;
}
