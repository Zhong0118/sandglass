import { Pin } from 'lucide-react';
import { MAX_PINNED } from '../domain/projectStatus';
import { useSandglassStore } from '../store/useSandglassStore';

/** 主推开关（首页卡片与项目头共用） */
export function PinButton({ projectId, pinned, withLabel = false }: { projectId: string; pinned: boolean; withLabel?: boolean }) {
  const togglePinProject = useSandglassStore((s) => s.togglePinProject);
  return (
    <button
      type="button"
      onClick={() => void togglePinProject(projectId)}
      aria-pressed={pinned}
      aria-label={pinned ? '取消主推' : '设为主推'}
      title={pinned ? '取消主推' : `设为主推：首页只完整显示主推项目，其余收起（最多 ${MAX_PINNED} 个）`}
      className="flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
      style={{ color: pinned ? 'var(--accent-ink)' : 'var(--ink-muted)', background: pinned && withLabel ? 'var(--accent-soft)' : undefined }}
    >
      {pinned ? <Pin size={12} fill="currentColor" /> : <Pin size={12} />}
      {withLabel && (pinned ? '主推中' : '主推')}
    </button>
  );
}

