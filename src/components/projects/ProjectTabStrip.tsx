import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ProjectHealthItem } from '../../domain/telemetry';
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
          <div
            className="absolute right-0 top-8 z-40 max-h-[60vh] w-[300px] overflow-y-auto rounded-[var(--radius-lg)] p-1.5"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline-strong)', boxShadow: 'var(--shadow-float)' }}
          >
            {open.length > 0 && (
              <div className="px-2 pb-1 pt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                进行中 {open.length}
              </div>
            )}
            {open.map((h) =>
              row(
                h,
                <span style={{ color: h.project.status === 'blocked' ? 'var(--danger)' : undefined }}>
                  {h.project.status === 'active' ? `${h.progressPercent}%` : STATUS_LABEL[h.project.status]}
                </span>,
              ),
            )}
            {archived.length > 0 && (
              <div
                className="mt-1 px-2 pb-1 pt-2 text-[11px]"
                style={{ color: 'var(--ink-muted)', borderTop: open.length > 0 ? '1px solid var(--hairline)' : undefined }}
              >
                已归档 {archived.length} · 点开可以查看或重新启用
              </div>
            )}
            {archived.map((h) => row(h, h.project.completedAt ? isoDateOfTs(h.project.completedAt) : ''))}
          </div>
        </>
      )}
    </div>
  );
}
