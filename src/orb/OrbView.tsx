import { useRef } from 'react';
import { Pause } from 'lucide-react';
import { MotifIcon } from '../components/MotifIcon';
import type { MotifKey } from '../domain/types';
import { ORB_DRAG_THRESHOLD, type OrbFace } from './orbFace';

/**
 * 悬浮小条（2.7.7 U7）：工作台收起后留在「流沙」标记处（拖过就在拖到的地方），系统毛玻璃底 + 主题色淡淡一层，鼠标移上去更实。
 * 点一下展开工作台；按住移动超过几像素算拖动，交给窗口拖动；右键出菜单。
 */
export function OrbView({
  face,
  motif,
  onRestore,
  onDragStart,
  onMenu,
}: {
  face: OrbFace;
  motif: MotifKey;
  onRestore: () => void;
  onDragStart: () => void;
  onMenu: () => void;
}) {
  const press = useRef<{ x: number; y: number } | null>(null);
  const focus = face.kind === 'focus' ? face : null;
  const muted = focus?.paused ? 'var(--ink-muted)' : undefined;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${face.label}。点击展开工作台`}
      title={face.label}
      className="sg-orb"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        press.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) <= ORB_DRAG_THRESHOLD) return;
        press.current = null;
        onDragStart();
      }}
      onPointerUp={() => {
        if (!press.current) return;
        press.current = null;
        onRestore();
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        press.current = null;
        onMenu();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onRestore();
        }
      }}
    >
      {focus?.paused ? (
        <Pause size={13} strokeWidth={2.2} style={{ color: muted }} aria-hidden />
      ) : (
        <MotifIcon motif={motif} size={14} className="shrink-0 text-[var(--accent)]" />
      )}
      {focus ? (
        <>
          <span className="font-mono-num text-[13px] font-semibold" style={{ color: muted ?? 'var(--ink-primary)' }}>
            {focus.minutes}
            <span className="ml-0.5 text-[10px] font-medium" style={{ color: 'var(--ink-muted)' }}>
              分
            </span>
          </span>
          <span className="ml-auto h-[3px] w-[28px] overflow-hidden rounded-full" style={{ background: 'var(--hairline-strong)' }} aria-hidden>
            <span
              className="block h-full rounded-full"
              style={{ width: `${Math.round(focus.progress * 100)}%`, background: muted ?? 'var(--accent)', transition: 'width 600ms linear' }}
            />
          </span>
        </>
      ) : (
        <span className="text-[12px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
          今天
          <span className="font-mono-num ml-1 font-semibold" style={{ color: 'var(--ink-primary)' }}>
            {face.kind === 'idle' ? face.text : ''}
          </span>
        </span>
      )}
    </div>
  );
}
