import { useMemo, useRef, useState } from 'react';
import { ArchiveRestore, ChevronDown, Ellipsis, Pencil, Pin, Trash2 } from 'lucide-react';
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
    <button className="as-icon as-more" ref={anchor} aria-expanded={open} aria-label={'管理「' + topic.title + '」'} onClick={() => set(!open)}><Ellipsis size={15} /></button>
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
  return t.pinned ? '置顶' : date === today ? '今天' : date === shiftIso(today, -1) ? '昨天' : date.slice(5).replace('-', '/');
}

/** 标题栏右侧的项目筛选，只影响找回范围 */
export function ProjectFilter({ filter, set }: { filter: HistoryFilter; set: (f: HistoryFilter) => void }) {
  const projects = useSandglassStore(s => s.projects);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, toggle] = useState(false);
  const [search, type] = useState('');
  const options = [{ id: '', title: '全部项目', color: '' }, { id: '-', title: '未关联项目', color: '' }, ...projects];
  const choices = options.filter(p => p.title.toLowerCase().includes(search.trim().toLowerCase()));
  function pick(project: string) { set({ ...filter, project }); toggle(false); type(''); }
  return <>
    <button className="as-action max-w-[48%]" ref={anchor} aria-expanded={open} aria-label="按项目筛选" onClick={() => toggle(!open)}>
      <span className="truncate">{options.find(p => p.id === filter.project)?.title ?? '已删除项目'}</span><ChevronDown size={12} />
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

export function History({ topics, hiddenNotes, filter, set, select, update, remove, fresh }: {
  topics: Topic[]; hiddenNotes: Set<string>; filter: HistoryFilter; set: (f: HistoryFilter) => void;
  select: (t: Topic, index: number) => void; update: (t: Topic) => void; remove: (t: Topic) => void; fresh: () => void;
}) {
  const projects = useSandglassStore(s => s.projects);
  const matches = useMemo(() => findTopics(topics, projects, filter, hiddenNotes), [topics, projects, filter, hiddenNotes]);
  const projectById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);
  const archived = topics.filter(t => t.archived).length;
  const archive = filter.tab === 'archive';
  return <div className="as-history" role="region" aria-label="历史对话">
    <input className="as-find sg-bare" autoFocus placeholder="搜标题、聊过的话或项目" aria-label="搜索对话"
      value={filter.query} onKeyDown={e => {
        if (e.key === 'Enter' && !isImeKey(e.nativeEvent) && matches.length) select(matches[0].topic, matches[0].match);
      }} onChange={e => set({ ...filter, query: e.target.value })} />
    <div className="as-scroll as-topics">
      {matches.map(({ topic, ids, match, excerpt }, i) => <div className="as-row" key={topic.id}>
        <span className="as-when">{!i || section(matches[i - 1].topic) !== section(topic) ? section(topic) : ''}</span>
        <button className="as-topic" onClick={() => select(topic, match)}>
          <span className="flex min-w-0 items-center gap-1.5">{topic.pinned && <Pin size={12}/>}<span className="truncate" title={topic.title}>{topic.title}</span></span>
          {excerpt && <small className="block truncate">{excerpt}</small>}
        </button>
        {ids.slice(0, 2).map(id => <span className="as-tag" key={id} title={projectById.get(id)?.title ?? '已删除'}><i className="as-dot" style={{ background: projectById.get(id)?.color }} />
          {ids.length === 1 && <span className="truncate">{projectById.get(id)?.title ?? '已删除'}</span>}</span>)}
        {ids.length > 2 && <small className="as-tag">+{ids.length - 2}</small>}
        <time>{new Date(topic.updated).toTimeString().slice(0, 5)}</time>
        <TopicMenu topic={topic} update={update} remove={() => remove(topic)} />
      </div>)}
      {!matches.length && <p className="as-none">{topics.length ? '没有找到。换个词，或者把项目改回「全部项目」' : '还没有保存的话题，快问后点「接着聊」就会留下'}</p>}
    </div>
    <div className="as-history-foot">
      {(archive || archived > 0) && <button className="as-action" onClick={() => set({ ...filter, tab: archive ? 'recent' : 'archive' })}>{archive ? '返回最近的话题' : '已归档 ' + archived + ' 段'}</button>}
      <button className="as-action ml-auto" onClick={fresh}>新话题</button>
    </div>
  </div>;
}
