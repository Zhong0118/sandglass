import { agentLabel, type Activity } from './activity';
import { deliverableNotes, projectMaterials, type DeliverableInput, type writeDeliverable } from './deliverables';
import { DELIVERABLE_STATUS_LABEL, TASK_BOARD_LABEL, type NoteItem, type Project } from './types';

// 历程只用于说明当前状态的来源。新记录排在前面，时间相同时保留写入顺序。
export function reviewSource(rows: Activity[], projectId: string, object: 'task' | 'delivery', objectId: string) {
  let latest: Activity | undefined;
  for (const row of rows) {
    if (row.projectId !== projectId || row.object !== object || row.objectId !== objectId) continue;
    if (!latest || row.at > latest.at) latest = row;
  }
  if (!latest?.agent || latest.agent === '流沙助理' || latest.agent === '流沙助理 · 撤销') return;
  const label = object === 'task' ? TASK_BOARD_LABEL.review : DELIVERABLE_STATUS_LABEL.review;
  if (latest.changes.some(c => c.field === '状态' && c.after === label) ||
      (object === 'delivery' && (latest.action === 'submit' || latest.action === 'resubmit'))) {
    return { agent: agentLabel(latest.agent), at: latest.at };
  }
}

export interface PendingDelivery {
  pendingId: string;
  projectId: string;
  id: string;
  title: string;
  create: boolean;
  agent: string;
  generation?: number;
  at: number;
  input: DeliverableInput;
  baseline: string;
  key: string;
}

export type DeliveryPreview = ReturnType<typeof writeDeliverable> & { request: PendingDelivery };

// 只锁定本次涉及的卡片、资料和依据，允许同时处理同一项目的其他请求。
export function deliveryBaseline(project: Project, notes: NoteItem[], id: string, input: DeliverableInput) {
  const card = project.deliverables.find(d => d.id === id);
  const ids = new Set(card?.materialRefs.map(r => r.id));
  for (const material of input.materials ?? []) if (material.id) ids.add(material.id);
  const related = new Set([...deliverableNotes(notes, project.id, id).map(n => n.id), ...(input.evidenceNoteIds ?? [])]);
  const phase = project.milestones.find(m => m.id === (input.milestoneId === undefined ? card?.milestoneId : input.milestoneId));
  // 快照规范化会重排卡片字段并省略空 records。历史清单只取版本 ID，不复制其中的笔记标题。
  return JSON.stringify([card && {
    id: card.id, title: card.title, status: card.status, milestoneId: card.milestoneId, targetDate: card.targetDate,
    outcomeNote: card.outcomeNote, updatedAt: card.updatedAt, materialRefs: card.materialRefs, criteria: card.criteria,
    statusHistory: card.statusHistory, recordId: card.records?.at(-1)?.id ?? null,
  }, projectMaterials(project).filter(m => ids.has(m.id)),
    notes.filter(n => !n.private && related.has(n.id)).map(n => [n.id, n.projectId, n.updatedAt, n.refs]),
    phase && [phase.id, phase.title, phase.startDate, phase.date, phase.done, phase.goal, phase.summary]]);
}
