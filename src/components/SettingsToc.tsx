import { useEffect, useState, type RefObject } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';

type TocItem = { el: HTMLElement; label: string };

/**
 * 设置页内目录（2.7.6 U2）：从页面里带 data-toc 的分节生成，不另维护一份列表。
 * 宽的时候是左侧一列、跟着滚动停在顶部；窄的时候收成页面顶部的一行。点击滚到对应位置，滚动时高亮当前所在的一节。
 */
export function SettingsToc({ contentRef }: { contentRef: RefObject<HTMLElement | null> }) {
  const [items, setItems] = useState<TocItem[]>([]);
  const [active, setActive] = useState(0);
  const reduceMotion = useReducedMotionConfig();

  // 目录排在内容前面，布局阶段内容的 ref 还没挂上，所以放到 useEffect 里收集
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    setItems(
      [...root.querySelectorAll<HTMLElement>('[data-toc]')].map((el) => ({ el, label: el.dataset.toc ?? '' })),
    );
  }, [contentRef]);

  useEffect(() => {
    if (items.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const scroller = items[0].el.closest('main');
    const seen = new Map<Element, boolean>();
    // 视口 8%–40% 是判定带：最上面一个落在带里的分节算当前；滚到底时最后几节进不了带，直接算最后一节
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target, e.isIntersecting);
        if (scroller && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
          setActive(items.length - 1);
          return;
        }
        const i = items.findIndex((it) => seen.get(it.el));
        if (i >= 0) setActive(i);
      },
      { rootMargin: '-8% 0px -60% 0px' },
    );
    for (const it of items) io.observe(it.el);
    return () => io.disconnect();
  }, [items]);

  // 只滚主区：scrollIntoView 会连带滚动外层 overflow: hidden 的容器，把顶栏顶出窗口
  const go = (i: number) => {
    setActive(i);
    const el = items[i].el;
    const scroller = el.closest('main');
    if (!scroller) return;
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTo({ top: Math.max(0, top - 4), behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  if (items.length === 0) return null;

  // 两种排法都渲染，由外层容器宽度决定显示哪一种（容器查询，和窗口宽度、侧栏宽度都对得上）
  return (
    <>
      <nav aria-label="设置目录" className="-mx-1 mb-1 flex gap-1 overflow-x-auto pb-1 @min-[940px]:hidden">
        {items.map((it, i) => (
          <button
            key={it.label}
            type="button"
            onClick={() => go(i)}
            aria-current={i === active ? 'location' : undefined}
            className="shrink-0 rounded-[var(--radius-sm)] px-2 py-1 text-xs transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: i === active ? 'var(--ink-primary)' : 'var(--ink-muted)', fontWeight: i === active ? 600 : 500 }}
          >
            {it.label}
          </button>
        ))}
      </nav>
      <nav aria-label="设置目录" className="sticky top-1 hidden flex-col gap-0.5 pt-1 @min-[940px]:flex">
        {items.map((it, i) => (
          <button
            key={it.label}
            type="button"
            onClick={() => go(i)}
            aria-current={i === active ? 'location' : undefined}
            className="relative rounded-[var(--radius-sm)] py-1.5 pl-3 pr-2 text-left text-[12.5px] transition-colors hover:text-[var(--ink-primary)]"
            style={{ color: i === active ? 'var(--ink-primary)' : 'var(--ink-muted)', fontWeight: i === active ? 600 : 500 }}
          >
            {i === active && (
              <motion.span
                layoutId="settings-toc-mark"
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-y-1.5 left-0 w-[2px] rounded-full"
                style={{ background: 'var(--accent)' }}
              />
            )}
            {it.label}
          </button>
        ))}
      </nav>
    </>
  );
}
