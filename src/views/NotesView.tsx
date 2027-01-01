import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { NoteHistory } from '../components/NoteHistory';
import { NoteCanvas } from '../components/NoteCanvas';
import { NoteAppearance, type Appearance } from '../components/NoteAppearance';
import { noteSummary } from '../domain/noteText';
import { Segmented } from '../components/Segmented';
import { ListTree, Pin, EyeOff, Plus, Search, Trash2, ExternalLink, BookOpen, FlaskConical, FileText, Users, ChevronDown, NotebookPen, SearchX, PanelLeftOpen, PanelLeftClose } from 'lucide-react';
import {
  notePapers,
  NOTE_TEMPLATE_LABEL,
  READING_STATUS_LABEL,
  type NoteItem,
  type NoteTemplate,
  type Project,
  type ReadingStatus,
} from '../domain/types';
import { desktopBridge } from '../platform/desktop';
import { isStressPreview } from '../data/repository';
import { NoteRefsBar } from '../components/NoteRefsBar';
import { Select } from '../components/Select';
import { ResizeHandle } from '../components/ResizeHandle';
import { useLocalPref } from '../hooks/useLocalPref';
import { clampWidth, isWidthIn, type SidebarSize } from '../utils/resizable';
import { useSessionState } from '../hooks/useSessionState';
import { useToday } from '../hooks/useToday';
import { useSandglassStore } from '../store/useSandglassStore';
import { formatTimeHHMM, isoDateOfTs } from '../utils/date';
import { EmptyState } from '../components/EmptyState';
import { isImeKey } from '../utils/ime';

const modes = [
  { key: 'edit', label: '即时' },
  { key: 'source', label: '源码' },
  { key: 'split', label: '分屏' },
  { key: 'preview', label: '阅读' },
] satisfies { key: 'edit' | 'source' | 'split' | 'preview'; label: string }[];

const TEMPLATES: Array<{ key: NoteTemplate; icon: React.ReactNode }> = [
  { key: 'quick', icon: <FileText size={13} /> },
  { key: 'experiment', icon: <FlaskConical size={13} /> },
  { key: 'meeting', icon: <Users size={13} /> },
  { key: 'literature', icon: <BookOpen size={13} /> },
];

type NoteSort = 'updated' | 'created' | 'project' | 'type';
const NOTE_SORT_LABEL: Record<NoteSort, string> = {
  updated: '最近编辑',
  created: '创建时间',
  project: '按项目',
  type: '按类型',
};
const NOTE_SORT_KEY = 'sandglass.notes.sort';

/** 左侧笔记列表可拖宽（220–420px），双击复原，窄窗分屏时临时收起 */
const NOTE_LIST: SidebarSize = { rail: 220, min: 220, max: 420 };
const NOTE_LIST_DEFAULT = 276;
const isNoteListWidth = isWidthIn(NOTE_LIST);

/** 交接有自己的分组，不参与置顶 */
const isPinned = (n: NoteItem) => !!n.pinned && n.purpose !== 'handoff';

const PINNED = '置顶';

/** 选中标记：只取直线段，上下各让出一个圆角，不跟着弧度弯 */
const selectedBar = { top: 'max(var(--radius-md), 6px)', bottom: 'max(var(--radius-md), 6px)', background: 'var(--accent)' };

/** 列表顶上的筛选和排序是次要控件，只留文字 */
const quietSelect = { color: 'var(--ink-muted)', fontWeight: 500 };

/** 笔记标题：长标题自动换行（最多 3 行后滚动），不再被右侧控件挤成截断 */
function NoteTitle({ value, onChange }: { value: string; onChange: (title: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resize = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => {
        if (isImeKey(e.nativeEvent)) return;
        if (e.key === 'Enter') e.preventDefault();
      }}
      aria-label="笔记标题"
      placeholder="笔记标题"
      className="sg-display max-h-[5.4em] min-w-0 flex-1 basis-full @min-[600px]:basis-0 resize-none overflow-y-auto bg-transparent py-0.5 text-[18px] leading-[1.35] outline-none"
      style={{ color: 'var(--ink-primary)' }}
    />
  );
}

/** 一行笔记。改正文时只重画正在编辑的那行 */
const NoteRow = memo(function NoteRow({ note: n, project: proj, isSel, group, heading, first, sortBy, order, today, select }: {
  note: NoteItem; project?: Project; isSel: boolean; group: string | null; heading: string | null; first: boolean;
  sortBy: NoteSort; order: string; today: string; select: (id: string) => void;
}) {
  const summary = useMemo(() => n.private ? '' : noteSummary(n.content), [n.content, n.private]);
  const stamp = sortBy === 'created' ? n.createdAt : n.updatedAt;
  const pinned = isPinned(n);
  return (
    <motion.div layout="position" layoutDependency={order} className="flex flex-col"
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
      {heading && (
        <div className={`sg-label flex items-center gap-1.5 px-3 pb-1 ${first ? 'pt-1' : 'pt-3'}`}>
          {(sortBy === 'project' || heading === PINNED) && (
            <span className="grid w-[13px] shrink-0 place-items-center">
              {heading === PINNED ? <Pin size={12} aria-hidden="true" /> : (
                <span className="h-1.5 w-1.5 rounded-[var(--radius-dot)]" style={{ background: proj?.color ?? 'var(--hairline-strong)' }} />
              )}
            </span>
          )}
          <span className="truncate">{heading}</span>
        </div>
      )}
      <div className="group/row relative">
        <button
          onClick={() => select(n.id)}
          aria-current={isSel || undefined}
          className="relative block w-full rounded-[var(--radius-md)] px-3 py-2.5 text-left transition-colors group-hover/row:bg-[var(--bg-hover)]"
          style={{
            background: isSel ? 'var(--bg-surface)' : undefined,
            boxShadow: isSel ? 'var(--shadow-card)' : undefined,
          }}
        >
          {isSel && (
            <span
              aria-hidden="true"
              className="absolute left-0 w-[2px]"
              style={selectedBar}
            />
          )}
          <div className={`flex items-center gap-1.5 text-[13px] font-medium ${pinned ? 'pr-5' : n.purpose === 'handoff' ? '' : 'group-hover/row:pr-5 group-has-[:focus-visible]/row:pr-5'}`}
            style={{ color: 'var(--ink-primary)' }}>
            <span className="shrink-0" style={{ color: 'var(--ink-muted)' }}>
              {TEMPLATES.find((t) => t.key === n.template)?.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{n.title || '未命名笔记'}</span>
            {n.private && <EyeOff size={12} aria-label="对 AI 和 MCP 隐藏" className="shrink-0 text-[var(--ink-muted)]" />}
          </div>
          {summary && <div aria-hidden="true" className="mt-0.5 truncate pl-[19px] text-xs leading-normal"
            style={{ color: 'color-mix(in srgb, var(--ink-secondary) 78%, transparent)' }}>{summary}</div>}
          {/* 与标题文字左对齐，组标题写过的不再重复 */}
          <div className="num mt-1 flex items-center justify-between gap-2 pl-[19px] text-[12px] leading-normal" style={{ color: 'var(--ink-muted)' }}>
            <span className="flex min-w-0 items-center gap-1.5">
              {proj && group !== proj.title ? (
                <>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: proj.color }} />
                  <span className="truncate">{proj.title}</span>
                </>
              ) : (
                group !== NOTE_TEMPLATE_LABEL[n.template] && NOTE_TEMPLATE_LABEL[n.template]
              )}
            </span>
            <span className="shrink-0" title={`${isoDateOfTs(stamp)} ${formatTimeHHMM(stamp)}`}>
              {isoDateOfTs(stamp) === today ? formatTimeHHMM(stamp) : isoDateOfTs(stamp).slice(5)}
            </span>
          </div>
        </button>
        {n.purpose !== 'handoff' && (
          <button type="button" aria-label="置顶" aria-pressed={pinned} title={pinned ? '取消置顶' : '置顶'}
            onClick={() => void useSandglassStore.getState().updateNote(n.id, { pinned: !pinned })}
            className={`sg-icon-btn absolute right-2 top-2 h-6 w-6 hover:text-[var(--accent-ink)] aria-pressed:bg-transparent ${pinned
              ? '' : 'opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100'}`}>
            <Pin size={12} />
          </button>
        )}
      </div>
    </motion.div>
  );
});

const defaults: Appearance = { paper: 'theme', size: 'md', width: 'narrow', font: 'theme' };
function validAppearance(value: unknown): value is Appearance {
  const pref = value as Appearance;
  return !!pref && notePapers.includes(pref.paper) && ['sm', 'md', 'lg'].includes(pref.size)
    && ['narrow', 'wide'].includes(pref.width) && ['theme', 'sans', 'serif'].includes(pref.font);
}

export function NotesView() {
  const [appearance, saveAppearance] = useLocalPref('sandglass.notes.appearance', defaults, validAppearance);
  const [focused, setFocused] = useState(false);
  const [outline, setOutline] = useState(false);
  const [listWidth, setListWidth] = useLocalPref('sandglass.notes.listWidth', NOTE_LIST_DEFAULT, isNoteListWidth);
  const [listPreview, setListPreview] = useState<number | null>(null);
  const listW = listPreview ?? listWidth;
  const { notes, projects, addNote, updateNote, deleteNote, pendingNoteId, pendingNoteEdit, pendingNoteReturn, consumePendingNote, openDeliverable } = useSandglassStore();
  const today = useToday();
  const serviceButton = useRef<HTMLButtonElement>(null);
  // 选中的笔记、筛选、搜索词、编辑模式换页再回来还在（S3）
  const [filter, setFilter] = useSessionState<'all' | NoteTemplate>('notes.filter', 'all');
  const [selectedId, setSelectedId] = useSessionState<string | null>('notes.selected', () => pendingNoteReturn?.noteId ?? pendingNoteId ?? notes.find(n => n.purpose !== 'handoff')?.id ?? null);
  const [listMode, setListMode] = useSessionState<'all' | 'pinned'>('notes.listMode', 'all');
  const [showHandoffs, setShowHandoffs] = useState(false);
  // 搜索时先摊开命中的交接，清空搜索回到原来的收起状态
  const [showHits, setShowHits] = useState(true);
  const handoffGroup = useRef<HTMLDivElement>(null);
  const [showSplitList, setShowSplitList] = useState(false);
  const [editorMode, setEditorMode] = useSessionState<typeof modes[number]['key']>('notes.editorMode', 'edit');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [query, setQuery] = useSessionState('notes.query', '');
  const [sortBy, setSortBy] = useState<NoteSort>(() => {
    if (isStressPreview()) return 'updated';
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(NOTE_SORT_KEY) : null;
    return saved && saved in NOTE_SORT_LABEL ? (saved as NoteSort) : 'updated';
  });
  const changeSort = (next: NoteSort) => {
    setSortBy(next);
    if (isStressPreview()) return;
    try {
      window.localStorage.setItem(NOTE_SORT_KEY, next);
    } catch {
      // 偏好写不进去不影响使用
    }
  };
  useLayoutEffect(() => {
    const id = pendingNoteReturn?.noteId ?? pendingNoteId;
    if (!id) return;
    setSelectedId(id);
    setListMode('all');
    if (pendingNoteId && pendingNoteEdit) {
      setEditorMode('edit');
      if (selectedId !== id || editorMode !== 'edit') return;
    }
    if (notes.some(n => n.id === id && n.purpose === 'handoff')) setShowHandoffs(true);
    setFilter(pendingNoteReturn?.filter ?? 'all');
    setQuery(pendingNoteReturn?.query ?? '');
    if (pendingNoteReturn && selectedId !== id) return;
    if (pendingNoteReturn?.sourceId) document.getElementById(pendingNoteReturn.sourceId)?.focus({ preventScroll: true });
    else if (!pendingNoteEdit) serviceButton.current?.focus();
    consumePendingNote();
  }, [consumePendingNote, editorMode, notes, pendingNoteEdit, pendingNoteId, pendingNoteReturn, selectedId, setEditorMode, setFilter, setListMode, setQuery, setSelectedId]);

  const projectById = useMemo(() => new Map(projects.map((p, i) => [p.id, { ...p, order: i }])), [projects]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = notes
      .filter(n => listMode === 'all' || isPinned(n))
      .filter((n) => filter === 'all' || n.template === filter)
      .filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q));
    const byTime = (a: NoteItem, b: NoteItem) =>
      sortBy === 'created' ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt;
    const projectRank = (n: NoteItem) => (n.projectId && projectById.has(n.projectId) ? projectById.get(n.projectId)!.order : Number.MAX_SAFE_INTEGER);
    const typeRank = (n: NoteItem) => TEMPLATES.findIndex((t) => t.key === n.template);
    return list.sort((a, b) => {
      if (isPinned(a) !== isPinned(b)) return isPinned(a) ? -1 : 1;
      if (sortBy === 'project') return projectRank(a) - projectRank(b) || byTime(a, b);
      if (sortBy === 'type') return typeRank(a) - typeRank(b) || byTime(a, b);
      return byTime(a, b);
    });
  }, [filter, listMode, notes, projectById, query, sortBy]);
  /** 按项目 / 类型排序时，在每组第一条前插入组标题。「全部」里置顶的自成一组，同一个项目不会出现两次标题 */
  const groupOf = (n: NoteItem): string | null => {
    if ((sortBy !== 'project' && sortBy !== 'type') || n.purpose === 'handoff') return null;
    if (listMode === 'all' && isPinned(n)) return PINNED;
    if (sortBy === 'project') return n.projectId && projectById.has(n.projectId) ? projectById.get(n.projectId)!.title : '未关联项目';
    return NOTE_TEMPLATE_LABEL[n.template];
  };

  const inMode = listMode === 'all' ? notes : notes.filter(isPinned);
  const ordinary = filtered.filter(n => n.purpose !== 'handoff');
  const handoffs = filtered.filter(n => n.purpose === 'handoff');
  const searching = !!query.trim();
  const handoffsOpen = searching ? showHits : showHandoffs;

  // 正在编辑的笔记只认用户选中的那篇，不随搜索和筛选变化；没有选中时才取结果第一篇
  const activeNote = notes.find((n) => n.id === selectedId) ?? ordinary[0] ?? (handoffsOpen ? handoffs[0] : null) ?? null;
  const compactSplit = editorMode === 'split' && activeNote && !showSplitList;
  const origin = { label: activeNote?.title || '笔记', noteReturn: { noteId: activeNote?.id ?? '', filter, query } };
  const activeOutside = !!activeNote && !filtered.some((n) => n.id === activeNote.id);
  const activeHandoff = activeNote?.purpose === 'handoff';
  const toggleHandoffs = () => {
    flushSync(() => (searching ? setShowHits : setShowHandoffs)(!handoffsOpen));
    // 分组在列表最末，展开后把前几条带进视野
    if (!handoffsOpen && !activeHandoff) handoffGroup.current?.children[Math.min(2, handoffs.length - 1)]?.scrollIntoView?.({ block: 'nearest' });
  };
  // 从项目头点开某份交接，或重新展开分组时，正打开的那份可能排在很多笔记后面
  useLayoutEffect(() => {
    if (activeHandoff) handoffGroup.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' });
  }, [activeHandoff, selectedId, handoffsOpen]);
  /** 开始编辑就选中这篇：回退显示的第一篇改着改着不再匹配搜索，也不会换成别的 */
  const editActive = (patch: Partial<NoteItem>) => {
    if (!activeNote) return;
    if (activeNote.id !== selectedId) setSelectedId(activeNote.id);
    void updateNote(activeNote.id, patch);
  };

  const handleCreate = async (tpl: NoteTemplate, pinned = false) => {
    const created = await addNote(tpl, { pinned });
    setSelectedId(created.id);
    setListMode(pinned ? 'pinned' : 'all');
    setFilter('all');
    setCreateMenuOpen(false);
  };

  // 只有置顶变了才让列表滑动重排，搜索、筛选和换排序直接换
  const pinnedOrder = ordinary.filter(isPinned).map(n => n.id).join();
  const noteRow = (n: NoteItem, idx: number, list: NoteItem[]) => {
    const group = groupOf(n);
    return (
      <NoteRow key={n.id} note={n} project={n.projectId ? projectById.get(n.projectId) : undefined} isSel={activeNote?.id === n.id}
        group={group} heading={idx && groupOf(list[idx - 1]) === group ? null : group} first={!idx} sortBy={sortBy} order={pinnedOrder} today={today} select={setSelectedId} />
    );
  };

  return (
    <motion.div
      className={`grid h-[calc(100vh-88px)] min-h-[480px] grid-cols-1 gap-4 ${focused && activeNote ? '' : compactSplit
        ? 'xl:grid-cols-[min(var(--note-list-w),37%)_minmax(0,1fr)]'
        : 'md:grid-cols-[min(var(--note-list-w),37%)_minmax(0,1fr)]'}`}
      style={{ '--note-list-w': `${listW}px` } as React.CSSProperties}
    >
      {/* Left Note Index */}
      <aside className={`relative min-h-0 flex-col pt-1 ${focused && activeNote ? 'hidden' : compactSplit ? 'hidden xl:flex' : 'flex'}`}>
        <ResizeHandle
          label="调整笔记列表宽度"
          value={listW}
          min={NOTE_LIST.min}
          max={NOTE_LIST.max}
          className="hidden md:block"
          onDrag={(raw) => setListPreview(clampWidth(raw, NOTE_LIST))}
          onDragEnd={(raw) => {
            setListPreview(null);
            setListWidth(clampWidth(raw, NOTE_LIST));
          }}
          onReset={() => setListWidth(NOTE_LIST_DEFAULT)}
          onStep={(d) => setListWidth(clampWidth(listWidth + d, NOTE_LIST))}
        />
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <Segmented label="笔记视图" value={listMode} onChange={setListMode}
            options={[{ key: 'all', label: '全部' }, { key: 'pinned', label: '置顶备忘' }]} />
          <div className="relative">
            <motion.button
              whileTap={{ scale: 0.95 }}
              onClick={() => setCreateMenuOpen((v) => !v)}
              className="flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--ink-secondary)', border: '1px solid var(--hairline-strong)' }}
            >
              <Plus size={13} />
              新建
              <ChevronDown size={12} />
            </motion.button>
            <AnimatePresence>
              {createMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.96 }}
                  className="absolute right-0 top-9 z-30 w-36 rounded-[var(--radius-xl)] p-1"
                  style={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--hairline-strong)',
                    boxShadow: 'var(--shadow-float)',
                  }}
                >
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.key}
                      onClick={() => void handleCreate(t.key)}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-lg)] px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--bg-hover)]"
                    >
                      <span style={{ color: 'var(--accent-ink)' }}>{t.icon}</span>
                      {NOTE_TEMPLATE_LABEL[t.key]}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <div className="relative">
          <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) setShowHits(true);
            }}
            placeholder="搜索标题或正文"
            aria-label="搜索笔记"
            className="w-full rounded-[var(--radius-md)] py-1.5 pl-[30px] pr-2.5 text-xs outline-none"
          />
        </div>
        <div className="mb-1.5 mt-1 flex items-center justify-between gap-2 px-0.5">
          <Select
            ariaLabel="按笔记模板筛选"
            variant="ghost"
            value={filter}
            onChange={setFilter}
            menuWidth={200}
            style={quietSelect}
            options={[
              { value: 'all', label: '全部类型', hint: String(inMode.length) },
              ...TEMPLATES.map((t) => ({
                value: t.key,
                label: NOTE_TEMPLATE_LABEL[t.key],
                hint: String(inMode.filter((n) => n.template === t.key).length),
              })),
            ]}
          />
          <Select
            ariaLabel="笔记排序"
            variant="ghost"
            value={sortBy}
            onChange={changeSort}
            align="end"
            menuWidth={150}
            style={quietSelect}
            options={(Object.keys(NOTE_SORT_LABEL) as NoteSort[]).map((k) => ({ value: k, label: NOTE_SORT_LABEL[k] }))}
          />
        </div>
        <motion.div layoutScroll className="-mx-1 flex flex-1 flex-col overflow-y-auto">
          {activeOutside && (searching || filter !== 'all') && (
            <p className="px-2 pb-2 text-[12px]" style={{ color: 'var(--ink-muted)' }}>
              正在编辑的笔记不在当前搜索结果里
            </p>
          )}
          {filtered.length === 0 && (
            <EmptyState icon={query ? SearchX : listMode === 'pinned' ? Pin : NotebookPen} className="px-2">
              {query ? '没有匹配的笔记' : listMode === 'pinned' ? (
                <>
                  {filter === 'all' ? '常翻的笔记置顶后收在这里，鼠标移到笔记上点图钉即可' : '这个类型没有置顶的笔记'}
                  <button type="button" className="sg-link mt-1.5 flex items-center gap-1" onClick={() => void handleCreate('quick', true)}>
                    <Plus size={12} />
                    新建随手记并置顶
                  </button>
                </>
              ) : filter === 'all' ? '还没有笔记，点「新建」选一个模板开始' : '这个类型还没有笔记'}
            </EmptyState>
          )}
          {ordinary.map(noteRow)}
          {handoffs.length > 0 && (
            <button type="button" aria-expanded={handoffsOpen} onClick={toggleHandoffs}
              className="relative mt-2 flex w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] px-3 py-2 text-xs text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-hover)]">
              {/* 正打开的交接收在组里时，选中标记落在组头上 */}
              {activeHandoff && !handoffsOpen && <span aria-hidden="true" className="absolute left-0 w-[2px]" style={selectedBar} />}
              <ChevronDown size={13} className={`shrink-0 motion-safe:transition-transform motion-safe:duration-150 ${handoffsOpen ? '' : '-rotate-90'}`} />
              <span className={activeHandoff && !handoffsOpen ? 'text-[var(--ink-primary)]' : undefined}>外部交接</span>
              <span className="num">{handoffs.length}</span>
            </button>
          )}
          <AnimatePresence initial={false}>
            {handoffs.length > 0 && handoffsOpen && (
              <motion.div ref={handoffGroup} className="flex flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.16 }}>
                {handoffs.map(noteRow)}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </aside>

      {/* Right Editor / Preview Canvas */}
      {/* 纸色铺满整张笔记卡片：题头、关联、正文、大纲与状态条同在一张纸上。 */}
      <div
        className={'sg-l1 @container flex min-h-0 min-w-0 flex-col p-5' + (activeNote ? ' sg-note-paper' : '')}
        {...activeNote && { 'data-paper': activeNote.paper ?? appearance.paper, 'data-width': appearance.width,
          'data-size': appearance.size, 'data-font': appearance.font }}
      >
        {!activeNote ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState icon={FileText} center>
              {notes.length === 0 ? '点左上角「新建」选一个模板，写第一篇笔记或文献摘录' : '没有选中的笔记'}
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2 pb-3" style={{ borderBottom: '1px solid var(--hairline)' }}>
              <NoteTitle
                key={activeNote.id}
                value={activeNote.title}
                onChange={(title) => editActive({ title })}
              />

              <div className="flex grow items-center justify-between gap-3 @min-[600px]:grow-0">
                <div className="flex items-center gap-1.5">
                  {editorMode === 'split' && !focused && <button type="button" className="sg-icon-btn xl:hidden"
                    aria-expanded={showSplitList} title={showSplitList ? '收起笔记列表' : '展开笔记列表'}
                    aria-label={showSplitList ? '收起笔记列表' : '展开笔记列表'} onClick={() => setShowSplitList(v => !v)}>
                    {showSplitList ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
                  </button>}
                  <Segmented label="笔记模式" options={modes} value={editorMode} onChange={mode => {
                    setEditorMode(mode);
                    setShowSplitList(false);
                  }} />
                </div>
                <div className="flex items-center gap-0.5">
                  <NoteAppearance key={'appearance-' + activeNote.id} value={appearance} save={saveAppearance} paper={activeNote.paper}
                    change={paper => editActive({ paper })} />
                  <button className="sg-icon-btn" title="大纲" aria-label="大纲" aria-pressed={outline} onClick={() => setOutline(v => !v)}>
                    <ListTree size={15} />
                  </button>
                  {!activeHandoff && <>
                    <button type="button" className="sg-icon-btn" aria-label="置顶笔记" aria-pressed={!!activeNote.pinned}
                      title={activeNote.pinned ? '取消置顶' : '置顶笔记'} onClick={() => editActive({ pinned: !activeNote.pinned })}>
                      <Pin size={15} />
                    </button>
                    <button type="button" className="sg-icon-btn" aria-label="对 AI 和 MCP 隐藏" aria-pressed={!!activeNote.private}
                      title={activeNote.private ? '取消对 AI 和 MCP 隐藏' : '对 AI 和 MCP 隐藏'} onClick={() => editActive({ private: !activeNote.private })}>
                      <EyeOff size={15} />
                    </button>
                  </>}
                  <NoteHistory key={activeNote.id} note={activeNote} select={setSelectedId} />
                  <button type="button" onClick={() => void deleteNote(activeNote.id)} title="删除笔记" aria-label="删除笔记"
                    className="sg-icon-btn hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            </div>

            {activeNote.private && (
              <p className="mb-2 flex gap-1.5 text-[12px] leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
                <EyeOff size={13} aria-hidden="true" className="mt-[3px] shrink-0" />
                只对内置助理和外部 MCP 隐藏，数据仍在本机明文保存，不替代专业密码管理器
              </p>
            )}

            <NoteRefsBar key={activeNote.id} note={activeNote} returnId={pendingNoteReturn?.deliverableId} returnButton={serviceButton}
              onOpenDeliverable={deliverableId => activeNote.projectId && openDeliverable(activeNote.projectId, deliverableId, {
                label: activeNote.title || '笔记', noteReturn: { noteId: activeNote.id, deliverableId, filter, query },
              })} />

            {/* Optional Literature Metadata Strip */}
            {activeNote.template === 'literature' && activeNote.literature && (
              <div
                className="mb-3 grid grid-cols-2 gap-2 rounded-[var(--radius-md)] p-2 text-xs @min-[580px]:grid-cols-4"
                style={{ background: 'var(--badge-bg)' }}
              >
                <div className="flex items-center gap-1">
                  <input
                    value={activeNote.literature.authors}
                    onChange={(e) =>
                      editActive({
                        literature: { ...activeNote.literature!, authors: e.target.value },
                      })
                    }
                    placeholder="作者"
                    className="min-w-0 flex-1 rounded-[var(--radius-lg)] px-2 py-1 outline-none"
                    style={{ background: 'var(--bg-surface)' }}
                  />
                  <input
                    value={activeNote.literature.year ?? ''}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                      editActive({
                        literature: { ...activeNote.literature!, year: digits ? Number(digits) : null },
                      });
                    }}
                    inputMode="numeric"
                    placeholder="年份"
                    aria-label="发表年份"
                    className="num w-14 shrink-0 rounded-[var(--radius-lg)] px-2 py-1 outline-none"
                    style={{ background: 'var(--bg-surface)' }}
                  />
                </div>
                <input
                  value={activeNote.literature.doi}
                  onChange={(e) =>
                    editActive({
                      literature: { ...activeNote.literature!, doi: e.target.value },
                    })
                  }
                  placeholder="DOI (10.xxxx/...)"
                  className="rounded-[var(--radius-lg)] px-2 py-1 outline-none"
                  style={{ background: 'var(--bg-surface)' }}
                />
                <div className="flex items-center gap-1">
                  <input
                    value={activeNote.literature.url}
                    onChange={(e) =>
                      editActive({
                        literature: { ...activeNote.literature!, url: e.target.value },
                      })
                    }
                    placeholder="https://arxiv.org/..."
                    className="min-w-0 flex-1 rounded-[var(--radius-lg)] px-2 py-1 outline-none"
                    style={{ background: 'var(--bg-surface)' }}
                  />
                  {activeNote.literature.url && (
                    <button
                      onClick={() => void desktopBridge.openExternal(activeNote.literature!.url)}
                      className="rounded-[var(--radius-lg)] p-1.5"
                      style={{ color: 'var(--accent-ink)' }}
                      title="在浏览器打开链接"
                    >
                      <ExternalLink size={14} />
                    </button>
                  )}
                </div>
                <Select
                  ariaLabel="阅读状态"
                  variant="field"
                  value={activeNote.literature.readingStatus}
                  onChange={(readingStatus) =>
                    editActive({
                      literature: { ...activeNote.literature!, readingStatus },
                    })
                  }
                  options={(Object.keys(READING_STATUS_LABEL) as ReadingStatus[]).map((st) => ({ value: st, label: READING_STATUS_LABEL[st] }))}
                />
              </div>
            )}

            <NoteCanvas key={'canvas-' + activeNote.id} note={activeNote} edit={editActive} origin={origin} mode={editorMode}
              outline={outline} focused={focused} setFocused={setFocused}
              autoFocus={pendingNoteEdit && pendingNoteId === activeNote.id && editorMode === 'edit'}
              project={activeNote.projectId ? projectById.get(activeNote.projectId) : undefined} />
          </>
        )}
      </div>
    </motion.div>
  );
}
