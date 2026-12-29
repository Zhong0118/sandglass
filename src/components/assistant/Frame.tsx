import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronDown, History, Maximize2, Minimize2, Minus, SquarePen, X } from 'lucide-react';
import { names, useAssistant } from '../../assistant/state';
import { Companion } from './Companion';

type Rect = { left: number; top: number; width: number; height: number };
function within(box?: Rect) {
  const width = Math.min(innerWidth - 24, Math.max(460, box?.width ?? 694));
  const height = Math.min(innerHeight - 36, Math.max(390, box?.height ?? Math.min(innerHeight - 50, 765)));
  const left = Math.max(12, Math.min(innerWidth - width - 12, box?.left ?? innerWidth - width - 24));
  const top = Math.max(18, Math.min(innerHeight - height - 18, box?.top ?? innerHeight - height - 30));
  return { left, top, width, height };
}
export function Frame({ keep, title, hidden, quick, history, state, paused, busy, onHistory, onNew, close, children }: {
  keep?: () => void; title: string; hidden?: boolean; quick: boolean; history: boolean; state: 'idle' | 'quiet' | 'listening' | 'thinking' | 'pending' | 'done';
  paused: boolean; busy: boolean; onHistory: () => void; onNew: () => void; close: () => void; children: ReactNode;
}) {
  const { prefs: { animal }, hide } = useAssistant();
  const [full, fill] = useState(false);
  const [rect, setRect] = useState(() => within());
  const start = useRef<{ box: Rect; x: number; y: number; resize: boolean } | null>(null);
  useEffect(() => {
    const resize = () => setRect(r => within(r));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  function begin(e: PointerEvent, resize = false) {
    if (quick || full || e.button !== 0 || (e.target as Element).closest('button')) return;
    start.current = { box: rect, x: e.clientX, y: e.clientY, resize };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    const d = start.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const { left, top, width, height } = d.box;
    const x = e.clientX - d.x, y = e.clientY - d.y;
    const w = Math.max(460, Math.min(left + width - 12, width - x));
    setRect(within(d.resize ? { left: left + width - w, top, width: w, height: Math.min(innerHeight - top - 18, height + y) }
      : { left: left + x, top: top + y, width, height }));
  }
  const handlers = { onPointerMove: move, onLostPointerCapture: () => { start.current = null; } };
  return <section role="dialog" inert={hidden} aria-label={hidden ? undefined : names[animal] + (quick ? '快问' : '对话')} className={'as-window text-[13px]' + (quick ? ' is-quick' : '')}
    style={hidden ? { display: 'none' } : quick ? undefined : full ? { inset: '20px' } : rect}>
    <div className="as-head" {...handlers} onPointerDown={e => begin(e)} style={{ cursor: quick || full ? 'auto' : 'move' }}
      onDoubleClick={e => { if (!quick && !(e.target as Element).closest('button')) fill(!full); }}>
      <Companion animal={animal} state={state} paused={paused} size={32} />
      <b className="shrink-0 text-sm">{names[animal]}</b>
      {(['listening', 'thinking', 'pending'] as const).map(k => k === state &&
        <span className="as-state" key={k}>{{ listening: '倾听中', thinking: '思考中', pending: '待确认' }[k]}</span>)}
      <button className="as-title" onClick={onHistory} disabled={busy} aria-label="切换话题">
        <span className="truncate">{history ? '对话记录' : title}</span><ChevronDown size={13} />
      </button>
      <span className="flex-1" />
      <button className="as-icon" aria-label={history ? '返回对话' : '历史'} title="历史对话" onClick={onHistory} disabled={busy}><History size={17} /></button>
      <button className="as-icon" onClick={onNew} disabled={busy} aria-label="新对话" title="新对话"><SquarePen size={17} /></button>
      {quick && keep && <button className="as-keep" onClick={keep}>接着聊并保存</button>}
      {!quick && <>
        <button className="as-icon" aria-label="最小化" onClick={() => hide(true)}><Minus size={14} /></button>
        <button className="as-icon" aria-label={full ? '还原' : '放大'} onClick={() => fill(!full)}>{full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
      </>}
      <button className="as-icon" aria-label="关闭助理" onClick={close}><X size={15} /></button>
    </div>
    {children}
    {!quick && !full && <div aria-hidden className="as-resize" {...handlers} onPointerDown={e => begin(e, true)} />}
  </section>;
}
