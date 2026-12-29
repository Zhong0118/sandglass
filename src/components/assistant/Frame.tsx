import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronDown, PanelBottomClose, SquarePen } from 'lucide-react';
import { names, useAssistant } from '../../assistant/state';
import { Pet } from './Strip';

type Rect = { left: number; top: number; width: number; height: number };
// 顶部留出沙雀站的位置。
function within(box: Rect) {
  const width = Math.min(innerWidth - 24, Math.max(400, box.width));
  const height = Math.min(innerHeight - 76, Math.max(320, box.height));
  const left = Math.max(12, Math.min(innerWidth - width - 12, box.left));
  const top = Math.max(58, Math.min(innerHeight - height - 18, box.top));
  return { left, top, width, height };
}
/** 右侧一张纸。默认按内容长高，拖过或缩放过以后记住位置，双击标题栏铺满 */
export function Frame({ keep, title, hidden, quick, single, history, filter, state, paused, busy, onHistory, onNew, close, children }: {
  keep?: () => void; title: string; hidden?: boolean; quick: boolean; single: boolean; history: boolean; filter?: ReactNode;
  state: 'idle' | 'quiet' | 'listening' | 'thinking' | 'pending' | 'done';
  paused: boolean; busy: boolean; onHistory: () => void; onNew?: () => void; close: () => void; children: ReactNode;
}) {
  const animal = useAssistant(s => s.prefs.animal);
  const [full, fill] = useState(false);
  const [rect, setRect] = useState<Rect>();
  const paper = useRef<HTMLElement>(null);
  const start = useRef<{ box: Rect; x: number; y: number; resize: boolean } | null>(null);
  useEffect(() => {
    const resize = () => setRect(r => r && within(r));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  function begin(e: PointerEvent, resize = false) {
    if (quick || full || e.button !== 0 || (e.target as Element).closest('button')) return;
    const { left, top, width, height } = paper.current!.getBoundingClientRect();
    start.current = { box: rect ?? { left, top, width, height }, x: e.clientX, y: e.clientY, resize };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    const d = start.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const { left, top, width, height } = d.box;
    const x = e.clientX - d.x, y = e.clientY - d.y;
    if (!rect && Math.hypot(x, y) < 4) return;
    const w = Math.max(400, Math.min(left + width - 12, width - x));
    setRect(within(d.resize ? { left: left + width - w, top, width: w, height: Math.min(innerHeight - top - 18, height + y) }
      : { left: left + x, top: top + y, width, height }));
  }
  const handlers = { onPointerMove: move, onLostPointerCapture: () => { start.current = null; } };
  return <section ref={paper} role="dialog" inert={hidden} aria-label={hidden ? undefined : names[animal] + (quick ? '快问' : '对话')}
    className={'as-window' + (quick ? ' is-quick' : '')} data-single={single || undefined} data-full={full && !quick || undefined}
    style={hidden ? { display: 'none' } : quick || full ? undefined : rect}>
    {!hidden && <Pet size={50} state={state} paused={paused} className="as-sitter"/>}
    <div className="as-head" {...handlers} onPointerDown={e => begin(e)} style={{ cursor: quick || full ? 'auto' : 'move' }}
      title={quick ? undefined : full ? '双击还原' : '拖动移位，双击铺满'}
      onDoubleClick={e => { if (!quick && !(e.target as Element).closest('button')) fill(!full); }}>
      <button className="as-title" onClick={onHistory} disabled={busy} aria-expanded={history} aria-label={history ? '返回对话' : '切换话题'}>
        <span className="truncate">{history ? '话题' : title}</span><ChevronDown size={13} />
      </button>
      <span className="flex-1" />
      {history ? filter : <>
        {keep && <button className="as-action" onClick={keep} aria-label="接着聊并保存" title="留下这段，展开成完整对话">接着聊</button>}
        {onNew && <button className="as-icon" onClick={onNew} disabled={busy} aria-label="新话题" title="新话题"><SquarePen size={15} /></button>}
      </>}
      <button className="as-icon" aria-label="收起助理" title="收起，内容留着" onClick={close}><PanelBottomClose size={16} /></button>
    </div>
    {children}
    {!quick && !full && <div aria-hidden className="as-resize" {...handlers} onPointerDown={e => begin(e, true)} />}
  </section>;
}
