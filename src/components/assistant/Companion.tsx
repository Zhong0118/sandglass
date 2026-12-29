import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { motion } from 'framer-motion';
import { Ear, Ellipsis, FileQuestion, PanelTopClose } from 'lucide-react';
import { useLocalPref } from '../../hooks/useLocalPref';
import { CompanionArt, type ArtProps } from './companionArt';
export type { ArtProps };
import './companion.css';

type CompanionProps = ArtProps & { paused?: boolean };
const names = { bird: '沙雀', deer: '林鹿', whale: '潮鲸' };
const labels = { idle: '静候', listening: '倾听中', thinking: '思考中', pending: '待确认', done: '完成', quiet: '安静' };
const badges = { listening: Ear, thinking: Ellipsis, pending: FileQuestion };

export function Companion({ animal, state, paused, size = 32 }: CompanionProps & { size?: number }) {
  const image = useRef<SVGSVGElement>(null);
  const previous = useRef(state);

  useLayoutEffect(() => {
    const svg = image.current!;
    if (paused) {
      svg.removeAttribute('data-moving');
      svg.removeAttribute('data-cheer');
      return;
    }
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let visible = typeof IntersectionObserver === 'undefined';
    function sync() {
      const moving = visible && !document.hidden && !motion?.matches;
      svg.toggleAttribute('data-moving', moving);
      if (!moving) svg.removeAttribute('data-cheer');
    }
    const observer = visible ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer?.observe(svg);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
    };
  }, [paused]);

  // 只响应新完成的动作。重开对话、换形象、恢复可见都不补播。
  useLayoutEffect(() => {
    const svg = image.current!;
    svg.toggleAttribute('data-cheer', state === 'done' && previous.current !== 'done' && svg.hasAttribute('data-moving'));
    previous.current = state;
  }, [animal, state]);

  return (
    <svg ref={image} role="img" aria-label={`${names[animal]}，${labels[state]}`}
      className="sg-companion" data-animal={animal} data-state={state}
      width={size} height={size} viewBox="0 2 46 46" shapeRendering="crispEdges"
      onAnimationEnd={event => {
        if (event.animationName === 'sg-companion-hop') event.currentTarget.removeAttribute('data-cheer');
      }}>
      <CompanionArt animal={animal} state={state} />
    </svg>
  );
}

type Point = { x: number; y: number };
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
const arrows: Record<string, Point> = {
  ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 },
  ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 },
};

export function FloatingCompanion({ animal, state, paused, hint, onOpen, onDock }: CompanionProps & {
  hint?: string;
  onOpen: () => void;
  onDock: () => void;
}) {
  const [saved, save] = useLocalPref<Point | null>('sandglass.assistant.position', null,
    (p): p is Point => !!p && typeof p === 'object' && 'x' in p && 'y' in p && Number.isFinite(p.x) && Number.isFinite(p.y));
  const [{ width, height }, setViewport] = useState(viewport);
  const [preview, setPreview] = useState<Point | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Point; last?: Point } | null>(null);
  const suppressClick = useRef(false);
  const size = Math.min(62, width, height);
  const Badge = state === 'listening' || state === 'thinking' || state === 'pending' ? badges[state] : null;
  function clamp({ x, y }: Point) {
    return { x: Math.max(0, Math.min(x, width - size)), y: Math.max(0, Math.min(y, height - size)) };
  }
  const position = clamp(preview ?? saved ?? { x: width - size - 26, y: height - size - 24 });

  useEffect(() => {
    function resize() { setViewport(viewport()); }
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || event.isPrimary === false || drag.current) return;
    suppressClick.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: position };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    const dx = event.clientX - from.x, dy = event.clientY - from.y;
    if (!suppressClick.current && Math.hypot(dx, dy) < 4) return;
    suppressClick.current = true;
    from.last = { x: from.start.x + dx, y: from.start.y + dy };
    setPreview(from.last);
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    if (event.type === 'pointerup' && from.last) save(clamp(from.last));
    drag.current = null;
    setPreview(null);
  }

  return (
    <div className="sg-floating-companion" style={{ left: position.x, top: position.y, width: size, height: size }}
      data-facing={position.x + size / 2 < width / 2 ? 'right' : 'left'}
      data-dragging={!!preview}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); onDock(); }}>
      <button type="button" className="sg-companion-open"
        aria-label={`${names[animal]}快问${Badge ? '，' + labels[state] : hint ? '，' + hint : ''}`}
        aria-description="拖动或按方向键移动，右键收起到顶部"
        onPointerDown={start} onPointerMove={move} onPointerUp={finish}
        onPointerCancel={finish} onLostPointerCapture={finish}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') suppressClick.current = false;
          const delta = arrows[event.key];
          if (!delta) return;
          event.preventDefault();
          event.stopPropagation();
          save(clamp({ x: position.x + delta.x, y: position.y + delta.y }));
        }}
        onClick={() => {
          if (!suppressClick.current) onOpen();
          suppressClick.current = false;
        }}>
        <motion.span layoutId="assistant-pet" layoutDependency={size} className="block" transition={{ type: 'spring', stiffness: 260, damping: 28 }}><Companion animal={animal} state={state} paused={paused} size={size} /></motion.span>
      </button>
      {hint && !Badge && <span className="sg-companion-hint" aria-hidden="true">{hint}</span>}
      {Badge && (
        <span className="sg-companion-badge" data-below={position.y < 40} aria-hidden="true">
          <Badge size={17} strokeWidth={2.3} />{labels[state]}
        </span>
      )}
      <button type="button" className="sg-companion-dock" aria-label="收起到顶部" title="收起到顶部" onClick={onDock}>
        <PanelTopClose size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
