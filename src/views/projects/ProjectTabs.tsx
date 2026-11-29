import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronLeft, ChevronRight, GripVertical } from 'lucide-react';
import type { ProjectHealthItem } from '../../domain/telemetry';
import type { ProjectStatus } from '../../domain/types';
import { PROJECT_STATUS_TONE } from '../../components/statusOptions';
import { isoDateOfTs } from '../../utils/date';

/**
 * 项目标签栏的滚动外壳：项目多了以后横向滚动。
 * - 竖向滚轮转成横向滚动（触控板横滑照常）
 * - 两端有渐隐和箭头，提示还有没露出来的标签
 * - 切换项目后把选中的标签滚进视野
 */
export function ProjectTabScroller({ selectedId, children }: { selectedId: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    el.addEventListener('scroll', measure, { passive: true });
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', measure);
      el.removeEventListener('wheel', onWheel);
    };
  }, [measure, children]);

  useEffect(() => {
    if (!selectedId) return;
    const tab = ref.current?.querySelector<HTMLElement>(`[data-ptab="${CSS.escape(selectedId)}"]`);
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [selectedId]);

  const nudge = (dir: -1 | 1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' });
  };

  const fade = (side: 'left' | 'right') =>
    `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, var(--bg-window) 45%, transparent)`;

  return (
    <div className="relative -mb-px min-w-0 flex-1">
      <div ref={ref} className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
      {edges.left && (
        <button
          type="button"
          aria-label="向左滚动项目"
          onClick={() => nudge(-1)}
          className="absolute inset-y-0 left-0 flex w-9 items-center justify-start pb-1.5 hover:text-[var(--ink-primary)]"
          style={{ background: fade('left'), color: 'var(--ink-muted)' }}
        >
          <ChevronLeft size={15} />
        </button>
      )}
      {edges.right && (
        <button
          type="button"
          aria-label="向右滚动项目"
          onClick={() => nudge(1)}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-end pb-1.5 hover:text-[var(--ink-primary)]"
          style={{ background: fade('right'), color: 'var(--ink-muted)' }}
        >
          <ChevronRight size={15} />
        </button>
      )}
    </div>
  );
}

const STATUS_SHORT: Record<ProjectStatus, string> = { planned: '规划中', active: '推进中', blocked: '阻塞', done: '已归档' };
type SwitcherFilter = ProjectStatus | 'all';

/** 项目列表里的一行（「全部」菜单和竖排侧栏共用）：点击切换；未归档的可以上下拖动调整顺序（全应用共用这一顺序） */
export function SwitcherRow({
  h,
  selected,
  sortable,
  onPick,
  meta,
}: {
  h: ProjectHealthItem;
  selected: boolean;
  sortable: boolean;
  onPick: () => void;
  meta: ReactNode;
}) {
  const sort = useSortable({ id: `pmenu:${h.project.id}`, disabled: !sortable });
  const y = sort.transform?.y ?? 0;
  return (
    <div
      ref={sort.setNodeRef}
      data-prow={h.project.id}
      className="group relative"
      style={{
        transform: y ? `translate3d(0, ${y}px, 0)` : undefined,
        transition: sort.transition,
        zIndex: sort.isDragging ? 10 : undefined,
      }}
    >
      <button
        type="button"
        onClick={onPick}
        {...(sortable ? sort.attributes : {})}
        {...(sortable ? sort.listeners : {})}
        title={sortable ? '点击打开；按住上下拖动调整顺序' : '点击打开'}
        className="sg-menu-item relative w-full text-left"
        data-active={selected || undefined}
        style={{
          cursor: sort.isDragging ? 'grabbing' : undefined,
          background: sort.isDragging ? 'var(--bg-surface)' : undefined,
          boxShadow: sort.isDragging ? 'var(--shadow-float)' : undefined,
        }}
      >
        {selected && (
          <span
            aria-hidden="true"
            className="absolute left-0 w-[2px]"
            style={{ top: 'max(var(--radius-sm), 7px)', bottom: 'max(var(--radius-sm), 7px)', background: h.project.color }}
          />
        )}
        {sortable && (
          <GripVertical
            size={12}
            aria-hidden="true"
            className="-ml-1 -mr-1 shrink-0 opacity-0 transition-opacity group-hover:opacity-50"
          />
        )}
        <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: h.project.color }} />
        <span className={`min-w-0 flex-1 truncate ${selected ? 'font-semibold' : ''}`} title={h.project.title}>
          {h.project.title}
        </span>
        <span className="font-mono-num shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
          {meta}
        </span>
      </button>
    </div>
  );
}

/** 未归档项目的右侧小字：推进中显示进度，其余显示状态 */
function projectMeta(h: ProjectHealthItem): ReactNode {
  return h.project.status === 'active' ? (
    `${h.progressPercent}%`
  ) : (
    <span style={{ color: PROJECT_STATUS_TONE[h.project.status].fg }}>{STATUS_SHORT[h.project.status]}</span>
  );
}

/** 可上下拖动排序的未归档项目列表（「全部」菜单和竖排侧栏共用） */
export function SortableProjectRows({
  items,
  selectedId,
  onPick,
  onMove,
}: {
  items: ProjectHealthItem[];
  selectedId: string | null;
  onPick: (id: string) => void;
  onMove: (activeId: string, overId: string) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = (event: DragEndEvent) => {
    const a = String(event.active.id);
    const o = String(event.over?.id ?? '');
    if (!a.startsWith('pmenu:') || !o.startsWith('pmenu:') || a === o) return;
    onMove(a.slice(6), o.slice(6));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((h) => `pmenu:${h.project.id}`)} strategy={verticalListSortingStrategy}>
        {items.map((h) => (
          <SwitcherRow
            key={h.project.id}
            h={h}
            sortable
            selected={h.project.id === selectedId}
            onPick={() => onPick(h.project.id)}
            meta={projectMeta(h)}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}

/** 「全部项目」菜单：按状态筛选、一眼看全、直接跳过去、上下拖动排序；已归档的也在这里 */
export function ProjectSwitcherMenu({
  open,
  archived,
  selectedId,
  onSelect,
  onMove,
}: {
  open: ProjectHealthItem[];
  archived: ProjectHealthItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (activeId: string, overId: string) => void;
}) {
  const [show, setShow] = useState(false);
  const [statusFilter, setStatusFilter] = useState<SwitcherFilter>('all');
  const visibleOpen = statusFilter === 'all' ? open : open.filter(({ project }) => project.status === statusFilter);
  const visibleArchived = statusFilter === 'all' || statusFilter === 'done' ? archived : [];
  const selectedArchived = archived.some((h) => h.project.id === selectedId);
  const pick = (id: string) => {
    onSelect(id);
    setShow(false);
  };

  const counts: Record<SwitcherFilter, number> = {
    all: open.length + archived.length,
    active: open.filter((h) => h.project.status === 'active').length,
    blocked: open.filter((h) => h.project.status === 'blocked').length,
    planned: open.filter((h) => h.project.status === 'planned').length,
    done: archived.length,
  };
  const filters = (['all', 'active', 'blocked', 'planned', 'done'] as SwitcherFilter[]).filter(
    (f) => f === 'all' || counts[f] > 0 || f === statusFilter,
  );

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-expanded={show}
        title="查看全部项目，包括已归档的"
        className="flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
        style={{
          color: selectedArchived || show ? 'var(--ink-primary)' : 'var(--ink-muted)',
          background: selectedArchived || show ? 'var(--badge-bg)' : undefined,
        }}
      >
        全部 {open.length + archived.length}
        <ChevronDown size={13} className={`transition-transform duration-150 ${show ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence>
        {show && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setShow(false)} />
            <motion.section
              aria-label="全部项目"
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -3, scale: 0.98, transition: { duration: 0.1 } }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              className="sg-menu absolute right-0 top-9 z-40 flex max-h-[64vh] w-[340px] origin-top-right flex-col"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setShow(false);
              }}
            >
              <div role="radiogroup" aria-label="按项目状态筛选" className="flex flex-wrap gap-1 p-2 pb-1.5">
                {filters.map((f) => {
                  const on = statusFilter === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setStatusFilter(f)}
                      className="flex h-6 items-center gap-1 rounded-[var(--radius-btn)] px-2 text-[11.5px] font-medium transition-colors"
                      style={{
                        background: on ? 'var(--accent-soft)' : 'var(--badge-bg)',
                        color: on ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                        boxShadow: on ? 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent)' : undefined,
                      }}
                    >
                      {f !== 'all' && (
                        <span className="h-1.5 w-1.5 rounded-[var(--radius-dot)]" style={{ background: PROJECT_STATUS_TONE[f].fg }} />
                      )}
                      {f === 'all' ? '全部' : STATUS_SHORT[f]}
                      <span className="font-mono-num opacity-70">{counts[f]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5" style={{ borderTop: '1px solid var(--hairline)' }}>
                {visibleOpen.length === 0 && visibleArchived.length === 0 && (
                  <p className="px-2 py-3 text-xs text-[var(--ink-muted)]">没有符合此状态的项目</p>
                )}
                {visibleOpen.length > 0 && (
                  <div className="sg-menu-group flex items-center justify-between pt-2">
                    <span>未归档 {visibleOpen.length}</span>
                    <span>按住拖动排序</span>
                  </div>
                )}
                <SortableProjectRows items={visibleOpen} selectedId={selectedId} onPick={pick} onMove={onMove} />
                {visibleArchived.length > 0 && (
                  <div
                    className="sg-menu-group mt-1 pt-2"
                    style={{ borderTop: visibleOpen.length > 0 ? '1px solid var(--hairline)' : undefined }}
                  >
                    已归档 {visibleArchived.length} · 点开可以查看或重新启用
                  </div>
                )}
                {visibleArchived.map((h) => (
                  <SwitcherRow
                    key={h.project.id}
                    h={h}
                    sortable={false}
                    selected={h.project.id === selectedId}
                    onPick={() => pick(h.project.id)}
                    meta={h.project.completedAt ? isoDateOfTs(h.project.completedAt) : ''}
                  />
                ))}
              </div>
            </motion.section>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 项目标签：可点击切换，也可横向拖拽调整项目顺序（全应用共用这一顺序） */
export function ProjectTab({
  item,
  selected,
  onSelect,
}: {
  item: ProjectHealthItem;
  selected: boolean;
  onSelect: () => void;
}) {
  // 可排序标签：拖动时其余标签实时让位，松手后落到新位置
  const sort = useSortable({ id: `ptab:${item.project.id}` });
  const x = sort.transform?.x ?? 0;
  return (
    <button
      ref={sort.setNodeRef}
      type="button"
      data-ptab={item.project.id}
      onClick={onSelect}
      {...sort.attributes}
      {...sort.listeners}
      title="点击切换；按住拖动可调整项目顺序"
      className="relative flex shrink-0 items-center gap-2 px-3 pb-2.5 pt-1 text-[13px] transition-colors hover:text-[var(--ink-primary)]"
      style={{
        color: selected ? 'var(--ink-primary)' : 'var(--ink-muted)',
        fontWeight: selected ? 600 : 500,
        opacity: sort.isDragging ? 0.9 : item.project.status === 'done' && !selected ? 0.6 : 1,
        // 只沿水平方向移动
        transform: x ? `translate3d(${x}px, 0, 0)` : undefined,
        transition: sort.transition,
        zIndex: sort.isDragging ? 20 : undefined,
        cursor: sort.isDragging ? 'grabbing' : undefined,
        background: sort.isDragging ? 'var(--bg-surface)' : undefined,
        boxShadow: sort.isDragging ? 'var(--shadow-float)' : undefined,
        borderRadius: 'var(--radius-sm)',
      }}
    >
      <span className="h-2 w-2 rounded-[var(--radius-dot)]" style={{ background: item.project.color }} />
      <span className="max-w-[170px] truncate">{item.project.title}</span>
      <span
        className="font-mono-num text-[11px]"
        style={{ color: item.project.status === 'blocked' ? 'var(--danger)' : 'var(--ink-muted)' }}
        title={`${item.progress.label}${item.project.status === 'blocked' ? ` · 阻塞：${item.project.blockedReason}` : ''}`}
      >
        {item.project.status === 'blocked' ? '阻塞' : item.project.status === 'planned' ? '规划' : `${item.progressPercent}%`}
      </span>
      {selected && !sort.isDragging && (
        <motion.span
          layoutId="project-tab-underline"
          transition={{ duration: 0.2 }}
          className="absolute inset-x-2 -bottom-px h-[2px] rounded-[var(--radius-bar)]"
          style={{ background: item.project.color }}
        />
      )}
    </button>
  );
}
