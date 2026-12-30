import { useState } from 'react';
import { ChevronDown, PackageCheck } from 'lucide-react';
import { reviewSource, type PendingDelivery } from '../domain/intake';
import { useSandglassStore } from '../store/useSandglassStore';

function sourceTime(at: number) {
  return new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 来源像脚注：只写助手名和时间，字号和颜色都比正文弱一级 */
function Source({ agent, at, className = '' }: { agent: string; at: number; className?: string }) {
  return <span className={'block text-xs font-normal leading-4 tabular-nums text-[var(--ink-muted)] ' + className}>{agent} · {sourceTime(at)}</span>;
}

export function ReviewSource({ projectId, object, id, className }: { projectId: string; object: 'task' | 'delivery'; id: string; className?: string }) {
  const rows = useSandglassStore(s => s.activity);
  const pending = useSandglassStore(s => s.pendingActivity);
  const enabled = useSandglassStore(s => s.agentAccess?.enabled ?? s.settings.agentApiEnabled);
  const source = enabled && reviewSource([...pending, ...rows], projectId, object, id);
  return source ? <Source agent={source.agent} at={source.at} className={className} /> : null;
}

/** merged 挂在同一交付物的提醒下，名称不再重复。inline 用在项目头，一条占一行 */
export function PendingRow({ request, merged, inline }: { request: PendingDelivery; merged?: boolean; inline?: boolean }) {
  const open = useSandglassStore(s => s.openPendingDelivery);
  const cancel = useSandglassStore(s => s.cancelPendingDelivery);
  const state = request.create ? '待确认新增并交付' : '待确认定稿';
  return <div className="flex flex-wrap items-start justify-end gap-x-3">
    <div className={'flex min-w-0 flex-1 basis-[11.5rem] gap-2 leading-5 ' + (inline ? 'py-0.5' : 'py-1')}>
      {inline && <PackageCheck size={12} aria-hidden className="mt-1 shrink-0 text-[var(--ink-muted)]" />}
      <div className={'flex min-w-0 flex-1 items-baseline gap-x-2 ' + (inline ? '@max-[480px]:flex-wrap' : 'flex-wrap')}>
        <span className={'flex min-w-0 max-w-full ' + (inline ? 'text-[var(--ink-secondary)]' : 'font-medium text-[var(--ink-primary)]')} title={merged ? undefined : request.title}>
          {merged ? state : <><span className="truncate">交付「{request.title}</span><span className="shrink-0">」{state}</span></>}
        </span>
        <Source agent={request.agent} at={request.at} className={inline ? 'shrink-0 @max-[480px]:basis-full' : merged ? 'shrink-0' : 'basis-full'} />
      </div>
    </div>
    <div className={'flex shrink-0 items-center gap-3 ' + (inline ? 'h-6' : 'h-7')}>
      <button type="button" className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)]" onClick={() => cancel(request.pendingId)}>取消</button>
      <button type="button" className="sg-link font-medium" onClick={() => open(request.pendingId)}>去确认交付</button>
    </div>
  </div>;
}

/** 项目头最多摆三条，再多先收起，任务板不被往下推 */
export function PendingDeliveries({ projectId }: { projectId: string }) {
  const requests = useSandglassStore(s => s.pendingDeliveries).filter(r => r.projectId === projectId);
  const [expanded, setExpanded] = useState(false);
  if (!requests.length) return null;
  const folded = requests.length > 3;
  return <div className="@container max-w-3xl px-2 text-xs">
    {(folded && !expanded ? requests.slice(0, 2) : requests).map(r => <PendingRow key={r.pendingId} request={r} inline />)}
    {folded && <button type="button" className="sg-link flex h-6 items-center gap-1 pl-5" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起' : `另有 ${requests.length - 2} 条待确认`}<ChevronDown size={12} aria-hidden className={expanded ? 'rotate-180' : ''} />
    </button>}
  </div>;
}
