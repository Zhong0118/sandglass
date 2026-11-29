import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronRight, PanelLeftClose, PanelLeftOpen, PanelTop, Plus } from 'lucide-react';
import type { ProjectHealthItem } from '../../domain/telemetry';
import { isoDateOfTs } from '../../utils/date';
import { clampSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN } from './projectListPrefs';
import { SortableProjectRows, SwitcherRow } from './ProjectTabs';

export type ProjectListLayout = 'tabs' | 'sidebar';

const RAIL_WIDTH = 40;

const iconBtn =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-btn)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]';

/**
 * 竖排项目侧栏：项目上下排开，按住拖动排序；已归档的折叠在底部。
 * 右缘可拖动改宽度（双击恢复默认），一键收起成窄条，窄条上点色点也能切换项目。
 */
export function ProjectSidebar({
  open,
  archived,
  selectedId,
  width,
  collapsed,
  onSelect,
  onMove,
  onCreate,
  onWidthChange,
  onCollapsedChange,
  onLayoutChange,
}: {
  open: ProjectHealthItem[];
  archived: ProjectHealthItem[];
  selectedId: string | null;
  width: number;
  collapsed: boolean;
  onSelect: (id: string) => void;
  onMove: (activeId: string, overId: string) => void;
  onCreate: () => void;
  onWidthChange: (width: number) => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onLayoutChange: (layout: ProjectListLayout) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const selectedArchived = archived.some((h) => h.project.id === selectedId);
  const [showArchived, setShowArchived] = useState(selectedArchived);
  // 拖动中的宽度只放在组件里，松手再存，避免每一帧都写偏好
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const shownWidth = dragWidth ?? width;

  // 选中的是已归档项目时，把归档区展开，选中项才看得见
  if (selectedArchived && !showArchived) setShowArchived(true);

  useEffect(() => {
    if (!selectedId || collapsed) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-prow="${CSS.escape(selectedId)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, collapsed]);

  const onHandleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragWidth(width);
  };
  const onHandleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setDragWidth(clampSidebarWidth(drag.current.w + e.clientX - drag.current.x));
  };
  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (dragWidth !== null && dragWidth !== width) onWidthChange(dragWidth);
    setDragWidth(null);
  };

  // 主区滚动时侧栏停在顶部，列表自己内部滚动
  const frame = 'sticky top-1 flex h-[calc(100vh-5.25rem)] shrink-0 flex-col self-start';

  if (collapsed) {
    const railItems = selectedArchived ? [...open, ...archived.filter((h) => h.project.id === selectedId)] : open;
    return (
      <aside
        aria-label="项目列表（已收起）"
        className={`${frame} items-center gap-1 pr-1.5`}
        style={{ width: RAIL_WIDTH, borderRight: '1px solid var(--hairline)', color: 'var(--ink-muted)' }}
      >
        <button type="button" onClick={() => onCollapsedChange(false)} title="展开项目侧栏" aria-label="展开项目侧栏" className={iconBtn}>
          <PanelLeftOpen size={15} />
        </button>
        <div className="flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto overscroll-contain pt-1">
          {railItems.map((h) => {
            const selected = h.project.id === selectedId;
            return (
              <button
                key={h.project.id}
                type="button"
                onClick={() => onSelect(h.project.id)}
                title={h.project.title}
                aria-label={h.project.title}
                aria-current={selected || undefined}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-btn)] hover:bg-[var(--bg-hover)]"
                style={{ background: selected ? 'var(--bg-hover)' : undefined }}
              >
                <span
                  className="rounded-[var(--radius-dot)]"
                  style={{
                    width: selected ? 10 : 8,
                    height: selected ? 10 : 8,
                    background: h.project.color,
                    opacity: h.project.status === 'done' ? 0.55 : 1,
                  }}
                />
              </button>
            );
          })}
        </div>
        <button type="button" onClick={onCreate} title="新建项目" aria-label="新建项目" className={iconBtn}>
          <Plus size={15} />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="项目列表"
      className={`${frame} relative`}
      style={{ width: shownWidth, borderRight: '1px solid var(--hairline)' }}
    >
      <div className="flex h-8 shrink-0 items-center gap-0.5 pl-2 pr-2" style={{ color: 'var(--ink-muted)' }}>
        <span className="flex-1 truncate text-xs font-medium">
          项目 <span className="font-mono-num">{open.length}</span>
        </span>
        <button type="button" onClick={onCreate} title="新建项目" aria-label="新建项目" className={iconBtn}>
          <Plus size={15} />
        </button>
        <button type="button" onClick={() => onLayoutChange('tabs')} title="改为横排标签" aria-label="改为横排标签" className={iconBtn}>
          <PanelTop size={15} />
        </button>
        <button type="button" onClick={() => onCollapsedChange(true)} title="收起项目侧栏" aria-label="收起项目侧栏" className={iconBtn}>
          <PanelLeftClose size={15} />
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 pr-2">
        {open.length === 0 && <p className="px-2 py-3 text-xs text-[var(--ink-muted)]">没有进行中的项目</p>}
        <SortableProjectRows items={open} selectedId={selectedId} onPick={onSelect} onMove={onMove} />

        {archived.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              aria-expanded={showArchived}
              className="sg-menu-group mt-2 flex w-full items-center gap-1 pt-2 text-left hover:text-[var(--ink-secondary)]"
              style={{ borderTop: '1px solid var(--hairline)' }}
            >
              <ChevronRight size={12} className={`transition-transform duration-150 ${showArchived ? 'rotate-90' : ''}`} />
              已归档 <span className="font-mono-num">{archived.length}</span>
            </button>
            {showArchived &&
              archived.map((h) => (
                <SwitcherRow
                  key={h.project.id}
                  h={h}
                  sortable={false}
                  selected={h.project.id === selectedId}
                  onPick={() => onSelect(h.project.id)}
                  meta={h.project.completedAt ? isoDateOfTs(h.project.completedAt) : ''}
                />
              ))}
          </>
        )}
      </div>

      {/* 右缘拖动改宽度；双击恢复默认；聚焦后左右键微调 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整项目侧栏宽度"
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={shownWidth}
        tabIndex={0}
        title="拖动调整宽度，双击恢复默认"
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={onHandleUp}
        onDoubleClick={() => onWidthChange(SIDEBAR_DEFAULT)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          onWidthChange(clampSidebarWidth(width + (e.key === 'ArrowLeft' ? -16 : 16)));
        }}
        className="group absolute inset-y-0 -right-[4px] z-10 w-[7px] cursor-col-resize outline-none"
      >
        <span
          className="absolute inset-y-0 left-[3px] w-px transition-colors group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]"
          style={{ background: dragWidth !== null ? 'var(--accent)' : undefined }}
        />
      </div>
    </aside>
  );
}
