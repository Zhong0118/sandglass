import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { claimOf, emptyText, type Entry } from '../../assistant/evidence';
import type { Turn } from '../../assistant/topics';
import { names, useAssistant } from '../../assistant/state';
import { useSandglassStore } from '../../store/useSandglassStore';
import { Companion, type ArtProps } from './Companion';

/** 纸面、细台、角落里的是同一只，换位置时飞过去 */
export function Pet({ size, state, paused, className }: { size: number; state: ArtProps['state']; paused: boolean; className?: string }) {
  const animal = useAssistant(s => s.prefs.animal);
  // 尺寸代表它站的位置，变了才飞。纸面随内容变高时直接跟着走。
  return <motion.span layoutId="assistant-pet" layoutDependency={size} className={className} transition={{ type: 'spring', stiffness: 260, damping: 28 }}>
    <Companion animal={animal} state={state} paused={paused} size={size}/>
  </motion.span>;
}

/** 指着工作台时用的一行细台。固定用本主题的深色令牌，和页面分得开 */
export function Strip({ state, paused, children }: { state: ArtProps['state']; paused: boolean; children: ReactNode }) {
  const motif = useSandglassStore(s => s.settings.motif);
  const animal = useAssistant(s => s.prefs.animal);
  // 对齐主内容区。侧栏可以拖宽或收起，宽度变了跟着移。
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const align = () => setLeft(main.getBoundingClientRect().left);
    align();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(align);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);
  return createPortal(<div className="as-dock" style={{ left }}><section role="dialog" aria-label={names[animal]} className="as-strip-bar" data-motif={motif} data-theme="dark">
    <Pet size={34} state={state} paused={paused} className="as-strip-pet"/>{children}
  </section></div>, document.body);
}

export function WalkStrip({ turn, list, at, go, back, paused }: {
  turn: Turn; list: Entry[]; at: number; go: (i: number) => void; back: () => void; paused: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const { number, source, look, status } = list[at];
  const claim = claimOf(turn, number);
  const place = source ? [source.label, source.detail].filter(Boolean).join(' · ') : look + '，' + emptyText[status ?? 'empty'];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const el = e.target as HTMLElement;
      if (el.closest?.('input, textarea, select, [contenteditable="true"], [aria-modal="true"], [role="listbox"]')) return;
      const next = at + (e.key === 'ArrowLeft' ? -1 : 1);
      if (!list[next]) return;
      e.preventDefault();
      go(next);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [at, go, list]);
  // 目标页可能按需加载，等标记出现再滚到中间。焦点留在细台，左右键可以接着用。
  useEffect(() => {
    let tries = 0;
    row.current?.focus({ preventScroll: true });
    const timer = window.setInterval(() => {
      const target = document.querySelector('[data-mark]');
      if (!target && ++tries < 40) return;
      window.clearInterval(timer);
      target?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
      row.current?.focus({ preventScroll: true });
    }, 50);
    return () => window.clearInterval(timer);
  }, [at, turn]);
  return <Strip state="idle" paused={paused}><div ref={row} tabIndex={-1} className="as-strip-row">
    {number !== undefined && <span className="sg-cite" aria-hidden>{number}</span>}
    <span className="as-strip-text" aria-live="polite"><b title={claim || place}>{claim || source?.label || '这一处没有查到'}</b><small title={place}>{claim || !source ? place : source.detail}</small></span>
    <button type="button" className="as-icon" aria-label="上一处" title="上一处 ←" disabled={!at} onClick={() => go(at - 1)}><ChevronLeft size={16}/></button>
    <span className="as-count">{at + 1}/{list.length}</span>
    <button type="button" className="as-icon" aria-label="下一处" title="下一处 →" disabled={at === list.length - 1} onClick={() => go(at + 1)}><ChevronRight size={16}/></button>
    <button type="button" className="as-action" onClick={back}>回到回答</button>
  </div></Strip>;
}
