import { reviewSource, type PendingDelivery } from '../domain/intake';
import { useSandglassStore } from '../store/useSandglassStore';

function sourceTime(at: number) {
  return new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function ReviewSource({ projectId, object, id }: { projectId: string; object: 'task' | 'delivery'; id: string }) {
  const rows = useSandglassStore(s => s.activity);
  const pending = useSandglassStore(s => s.pendingActivity);
  const enabled = useSandglassStore(s => s.agentAccess?.enabled ?? s.settings.agentApiEnabled);
  const source = enabled && reviewSource([...pending, ...rows], projectId, object, id);
  return source ? <span className="block text-xs text-[var(--ink-muted)]">{source.agent} · {sourceTime(source.at)}</span> : null;
}

export function PendingRow({ request }: { request: PendingDelivery }) {
  const open = useSandglassStore(s => s.openPendingDelivery);
  const cancel = useSandglassStore(s => s.cancelPendingDelivery);
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-xs">
    <span className="min-w-0 break-words">{request.create ? '待确认新增并交付' : '待确认定稿'} · {request.title}</span>
    <span className="text-[var(--ink-muted)]">{request.agent} · {sourceTime(request.at)}</span>
    <button type="button" className="sg-link" onClick={() => open(request.pendingId)}>去确认交付</button>
    <button type="button" className="sg-link" onClick={() => cancel(request.pendingId)}>取消</button>
  </div>;
}

export function PendingDeliveries({ projectId }: { projectId: string }) {
  const requests = useSandglassStore(s => s.pendingDeliveries).filter(r => r.projectId === projectId);
  return requests.length ? <div className="max-h-36 overflow-y-auto">
    {requests.map(r => <PendingRow key={r.pendingId} request={r} />)}
  </div> : null;
}
