import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ProjectHealthItem } from '../../domain/telemetry';
import { PROJECT_STATUS_LABEL, type ProjectStatus } from '../../domain/types';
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

const STATUS_LABEL: Record<string, string> = { active: '推进中', blocked: '阻塞', planned: '规划中' };

/** 「全部项目」菜单：项目多时一眼看全、直接跳过去；已归档的也在这里 */
export function ProjectSwitcherMenu({
  open,
  archived,
  selectedId,
  onSelect,
}: {
  open: ProjectHealthItem[];
  archived: ProjectHealthItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [show, setShow] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>('all');
  const visibleOpen = statusFilter === 'all' ? open : open.filter(({ project }) => project.status === statusFilter);
  const visibleArchived = statusFilter === 'all' || statusFilter === 'done' ? archived : [];
  const selectedArchived = archived.some((h) => h.project.id === selectedId);
  const pick = (id: string) => {
    onSelect(id);
    setShow(false);
  };

  const row = (h: ProjectHealthItem, meta: ReactNode) => (
    <button
      key={h.project.id}
      type="button"
      onClick={() => pick(h.project.id)}
      className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)]"
      style={{ background: h.project.id === selectedId ? 'var(--badge-bg)' : undefined }}
    >
      <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: h.project.color }} />
      <span className="min-w-0 flex-1 truncate">{h.project.title}</span>
      <span className="font-mono-num shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
        {meta}
      </span>
    </button>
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
          color: selectedArchived ? 'var(--ink-primary)' : 'var(--ink-muted)',
          background: selectedArchived ? 'var(--badge-bg)' : undefined,
        }}
      >
        全部 {open.length + archived.length}
        <ChevronDown size={13} />
      </button>
      {show && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setShow(false)} />
          <section
            aria-label="全部项目"
            className="absolute right-0 top-8 z-40 max-h-[60vh] w-[300px] overflow-y-auto rounded-[var(--radius-lg)] p-1.5"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)', boxShadow: 'var(--shadow-float)' }}
          >
            <label className="mb-1 flex items-center justify-between gap-2 px-2 py-1 text-xs">
              <span>状态筛选</span>
              <select
                aria-label="按项目状态筛选"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ProjectStatus | 'all')}
                className="rounded-[var(--radius-sm)] bg-[var(--badge-bg)] px-2 py-1"
              >
                <option value="all">全部状态</option>
                {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((status) => (
                  <option key={status} value={status}>{PROJECT_STATUS_LABEL[status]}</option>
                ))}
              </select>
            </label>
            {visibleOpen.length === 0 && visibleArchived.length === 0 && <p className="px-2 py-1 text-xs text-[var(--ink-muted)]">没有符合此状态的项目</p>}
            {visibleOpen.length > 0 && (
              <div className="px-2 pb-1 pt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                未归档 {visibleOpen.length}
              </div>
            )}
            {visibleOpen.map((h) =>
              row(
                h,
                <span style={{ color: h.project.status === 'blocked' ? 'var(--danger)' : undefined }}>
                  {h.project.status === 'active' ? `${h.progressPercent}%` : STATUS_LABEL[h.project.status]}
                </span>,
              ),
            )}
            {visibleArchived.length > 0 && (
              <div
                className="mt-1 px-2 pb-1 pt-2 text-[11px]"
                style={{ color: 'var(--ink-muted)', borderTop: visibleOpen.length > 0 ? '1px solid var(--hairline)' : undefined }}
              >
                已归档 {visibleArchived.length} · 点开可以查看或重新启用
              </div>
            )}
            {visibleArchived.map((h) => row(h, h.project.completedAt ? isoDateOfTs(h.project.completedAt) : ''))}
          </section>
        </>
      )}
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
