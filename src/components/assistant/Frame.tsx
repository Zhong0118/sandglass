import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ArrowLeft, History, Maximize2, Minimize2, PanelBottomClose, PanelTopClose, PictureInPicture2, SquarePen } from 'lucide-react';
import { names, useAssistant } from '../../assistant/state';
import { switchEntry } from './switchEntry';
import { Pet } from './Strip';

type Rect = { left: number; top: number; width: number; height: number };
const windowKey = 'sandglass.assistant.window.v1';
const edges = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// 顶部留出沙雀站的位置，小屏优先保证窗口在视口内。
function within(box: Rect): Rect {
  const width = clamp(box.width, 380, innerWidth - 24);
  const height = clamp(box.height, 360, innerHeight - 76);
  const left = clamp(box.left, 12, innerWidth - width - 12);
  const top = clamp(box.top, 58, innerHeight - height - 18);
  return { left, top, width, height };
}
function initialRect() {
  try {
    const box = JSON.parse(localStorage.getItem(windowKey) ?? 'null');
    if (box && [box.left, box.top, box.width, box.height].every(Number.isFinite) && box.width > 0 && box.height > 0) return within(box);
  } catch { /* 本机存储不可用时使用默认位置 */ }
  const height = Math.min(620, innerHeight - 122);
  return within({ left: innerWidth - 504, top: innerHeight - height - 24, width: 480, height });
}

export function Frame({ title, hidden, history, expanded, onWide, state, paused, busy, onHistory, onNew, close, children }: {
  title?: string; hidden?: boolean; history: boolean; expanded: boolean; onWide: (wide: boolean) => void;
  state: 'idle' | 'quiet' | 'listening' | 'thinking' | 'pending' | 'done';
  paused: boolean; busy: boolean; onHistory: () => void; onNew: () => void; close: () => void; children: ReactNode;
}) {
  const { animal, entry } = useAssistant(s => s.prefs);
  const dock = entry === 'float' ? '停靠顶栏' : '悬浮显示';
  const [full, fill] = useState(false);
  const [rect, setRect] = useState(initialRect);
  const box = full ? { left: 12, top: 58, width: innerWidth - 24, height: innerHeight - 76 } : rect;
  const wide = box.width >= 720;
  const label = names[animal] + '对话';
  const zoom = full ? '还原窗口大小' : '放大对话窗';
  const start = useRef<{ box: Rect; x: number; y: number; edge: string; id: number; next?: Rect } | null>(null);
  useLayoutEffect(() => onWide(wide), [wide, onWide]);
  useEffect(() => {
    const resize = () => setRect(within);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  function begin(e: PointerEvent, edge = '') {
    if (full || start.current || e.button !== 0 || (e.target as Element).closest('button')) return;
    start.current = { box: rect, x: e.clientX, y: e.clientY, edge, id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent) {
    const d = start.current;
    if (!d || d.id !== e.pointerId) return;
    const { left, top, width, height } = d.box;
    const x = e.clientX - d.x, y = e.clientY - d.y;
    if (!d.next && Math.hypot(x, y) < 3) return;
    const right = left + width, bottom = top + height;
    const l = d.edge.includes('w') ? clamp(left + x, 12, right - 380) : left;
    const t = d.edge.includes('n') ? clamp(top + y, 58, bottom - 360) : top;
    const r = d.edge.includes('e') ? clamp(right + x, left + 380, innerWidth - 12) : right;
    const b = d.edge.includes('s') ? clamp(bottom + y, top + 360, innerHeight - 18) : bottom;
    d.next = within(d.edge ? { left: l, top: t, width: r - l, height: b - t }
      : { left: left + x, top: top + y, width, height });
    setRect(d.next);
  }
  function end(e: PointerEvent) {
    const d = start.current;
    if (!d || d.id !== e.pointerId) return;
    start.current = null;
    if (e.type === 'pointercancel') setRect(within(d.box));
    else if (d.next) {
      try { localStorage.setItem(windowKey, JSON.stringify(d.next)); } catch { /* 仍可在本次会话使用 */ }
    }
  }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end };
  return <section role="dialog" inert={hidden} aria-label={label} className="as-window" data-full={full || undefined}
    data-wide={wide || undefined} style={{ ...box, display: hidden ? 'none' : undefined }}>
    {!hidden && <Pet size={50} state={state} paused={paused} className="as-sitter"/>}
    <div className="as-head" {...handlers} onPointerDown={e => begin(e)} title={full ? '双击还原' : '拖动移位，双击铺满'}
      onDoubleClick={e => { if (!(e.target as Element).closest('button')) fill(!full); }}>
      {history && <button className="as-action as-back" onClick={onHistory}><ArrowLeft size={14}/>返回对话</button>}
      <span className="as-title truncate" title={history ? undefined : title}>{history ? '历史话题' : title ?? label}</span>
      <span className="flex-1" />
      <button className="as-icon" onClick={onNew} disabled={busy} aria-label="新话题" title="新话题"><SquarePen size={16} /></button>
      {!history && <button className="as-icon" onClick={onHistory} disabled={busy && !wide} aria-expanded={expanded} aria-label="历史话题" title="历史话题"><History size={16} /></button>}
      <span className="as-head-window">
        {!history && <button className="as-icon" onClick={switchEntry} aria-label={dock} title={entry === 'float' ? '停靠顶栏，收起后回到顶部' : '悬浮显示，收起后停在页面上'}>
          {entry === 'float' ? <PanelTopClose size={16} /> : <PictureInPicture2 size={16} />}</button>}
        <button className="as-icon" aria-label={zoom} title={zoom} onClick={() => fill(!full)}>{full ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        <button className="as-icon" aria-label="收起助理" title="收起，内容留着" onClick={close}><PanelBottomClose size={16} /></button>
      </span>
    </div>
    {children}
    {!full && edges.map(edge => <div key={edge} aria-hidden className="as-resize" data-edge={edge}
      {...handlers} onPointerDown={e => begin(e, edge)} />)}
  </section>;
}
