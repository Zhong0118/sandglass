import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * 图表悬停浮层：跟随指针（配合 hooks/useChartTip）。
 * 浮层渲染到 body 上、用 fixed 定位，不会被滚动容器裁掉，也不会被侧边栏盖住；
 * 右边放不下时翻到指针左侧。
 */

const TIP_MAX_W = 240;

export function ChartTooltip({
  x,
  y,
  title,
  children,
}: {
  x: number;
  y: number;
  /** 旧参数，保留兼容；翻转改按窗口剩余空间判断 */
  containerWidth?: number;
  title: ReactNode;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; flip: boolean } | null>(null);

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ left: r.left, top: r.top, flip: r.left + 14 + TIP_MAX_W > window.innerWidth - 8 });
  }, [x, y]);

  // fixed 定位不随页面滚动：一滚动就先藏起来，下一次移动鼠标再出现
  useEffect(() => {
    const hide = () => setPos(null);
    window.addEventListener('scroll', hide, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', hide, { capture: true });
  }, []);

  return (
    <>
      <span ref={anchor} aria-hidden className="pointer-events-none absolute h-0 w-0" style={{ left: x, top: y }} />
      {pos &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-[90] min-w-[150px] rounded-[var(--radius-md)] px-3 py-2 text-[11.5px]"
            style={{
              left: pos.left,
              top: Math.max(8, pos.top),
              maxWidth: TIP_MAX_W,
              transform: `translate(${pos.flip ? 'calc(-100% - 14px)' : '14px'}, ${pos.top < 60 ? '0' : '-50%'})`,
              background: 'var(--bg-popover)',
              border: '1px solid var(--hairline-strong)',
              boxShadow: 'var(--shadow-float)',
              color: 'var(--ink-primary)',
            }}
          >
            <div className="num mb-1 font-semibold">{title}</div>
            <div className="flex flex-col gap-0.5" style={{ color: 'var(--ink-secondary)' }}>
              {children}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function TipRow({ label, value, color }: { label: ReactNode; value: ReactNode; color?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1.5">
        {color && <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: color }} />}
        <span className="truncate">{label}</span>
      </span>
      <span className="num shrink-0 font-semibold" style={{ color: 'var(--ink-primary)' }}>
        {value}
      </span>
    </div>
  );
}
