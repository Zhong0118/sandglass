import { AgentInputError, date } from '../domain/agentApi';
import { writeDeliverable, type DeliverableInput } from '../domain/deliverables';
import { deliveryBaseline, type PendingDelivery } from '../domain/intake';
import { uid } from '../domain/taskPatch';
import type { Project } from '../domain/types';
import { currentWindowLabel } from '../platform/desktop';
import type { GetStore, SetStore } from './types';

const QUEUE_KEY = 'sandglass.pendingDeliveries.v1';

export function savePendingDeliveries(rows: PendingDelivery[], enqueue = false) {
  if (currentWindowLabel() === 'popover') return rows;
  try {
    if (!rows.length) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(rows.map(({ pendingId, projectId, id, title, create, agent, at, input, baseline, key }) =>
      ({ pendingId, projectId, id, title, create, agent, at, input, baseline, key }))));
  } catch {
    if (enqueue) throw new AgentInputError('本机无法保存待确认请求，请检查可用空间后重试');
    // 清理不能阻碍撤权，缩短后的队列若写不进去也不要保留旧请求。
    try { localStorage.removeItem(QUEUE_KEY); } catch { /* 本机存储不可用 */ }
  }
  return rows;
}

const text = (v: unknown) => typeof v === 'string' && !!v.trim();
const optionalBool = (v: unknown) => v === undefined || typeof v === 'boolean';

function validInput(input: DeliverableInput) {
  return input?.status === 'delivered' && optionalBool(input.confirmIncomplete) &&
    Object.keys(input).every(k => ['status', 'title', 'milestoneId', 'targetDate', 'outcomeNote', 'confirmIncomplete',
      'materials', 'criteria', 'evidenceNoteIds'].includes(k)) &&
    (input.title === undefined || text(input.title)) && (input.milestoneId == null || text(input.milestoneId)) &&
    (input.targetDate == null || date(input.targetDate, 'targetDate') === input.targetDate) &&
    (input.outcomeNote === undefined || typeof input.outcomeNote === 'string') &&
    (input.evidenceNoteIds === undefined || Array.isArray(input.evidenceNoteIds) && input.evidenceNoteIds.every(text)) &&
    (input.criteria === undefined || Array.isArray(input.criteria) && input.criteria.every(c =>
      text(c.title) && (c.id === undefined || text(c.id)) && optionalBool(c.checked) &&
      Object.keys(c).every(k => ['id', 'title', 'checked'].includes(k)))) &&
    (input.materials === undefined || Array.isArray(input.materials) && input.materials.every(m =>
      optionalBool(m.evidence) && ('kind' in m
        ? ['link', 'file', 'folder', 'path'].includes(m.kind) && text(m.name) && text(m.value) &&
          (m.id === undefined || text(m.id)) && Object.keys(m).every(k => ['id', 'kind', 'name', 'value', 'evidence'].includes(k))
        : text(m.id) && Object.keys(m).every(k => ['id', 'evidence'].includes(k)))));
}

// 主窗口加载快照并取得本机实际授权后才恢复。单条损坏不影响其他项目。
export function restorePendingDeliveries(projects: Project[], generation?: number) {
  if (currentWindowLabel() === 'popover') return [];
  let rows: unknown;
  try { rows = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]'); }
  catch { rows = []; }
  const pending: PendingDelivery[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(rows)) return savePendingDeliveries([]);
  for (const row of rows) {
    try {
      const { pendingId, projectId, id, title, create, agent, at, input, baseline, key } = row;
      if (![pendingId, projectId, id, title, agent, baseline].every(text) || seen.has(pendingId) ||
        typeof create !== 'boolean' || !Number.isSafeInteger(at) || at <= 0 || !Number.isFinite(new Date(at).getTime()) || !validInput(input) ||
        key !== JSON.stringify([projectId, create ? null : id, input])) continue;
      const project = projects.find(p => p.id === projectId);
      if (!project || project.status === 'done') continue;
      const before = JSON.parse(baseline);
      if (!Array.isArray(before) || before.length !== 4 || !Array.isArray(before[1]) || !Array.isArray(before[2])) continue;
      const old = before[0];
      if ((create ? old !== null : old?.id !== id) || title !== (input.title ?? old?.title)) continue;
      const card = project.deliverables.find(d => d.id === id);
      // 确认清单可能先于队列删除落盘。新建已占用、原卡消失或已产生新确认时都不能重放。
      if ((create && card) || (!create && !card)) continue;
      if (card && ((card.records?.at(-1)?.id ?? null) !== old.recordId ||
        (card.status === 'delivered' && old.status !== 'delivered'))) continue;
      if (pending.some(r => r.key === key && r.baseline === baseline)) continue;
      seen.add(pendingId);
      pending.push({ pendingId, projectId, id, title, create, agent, at, input, baseline, key, generation });
    } catch { /* 跳过结构损坏的记录 */ }
  }
  return savePendingDeliveries(pending);
}

export function createIntakeActions(set: SetStore, get: GetStore) {
  function validate(request: PendingDelivery) {
    const s = get();
    const p = s.projects.find(p => p.id === request.projectId);
    if (!s.pendingDeliveries.includes(request) || !p || p.status === 'done')
      throw new Error('请求、项目已移除或已归档，请取消这次请求');
    if (s.agentAccessBusy || s.agentAccess?.error || s.agentAccess?.enabled === false || request.generation !== s.agentAccess?.info?.generation)
      throw new Error('本地接口授权已变更，请取消并重新提交');
    if (deliveryBaseline(p, s.notes, request.id, request.input) !== request.baseline)
      throw new Error('交付物、材料、依据或阶段已变更，请取消旧请求，按最新内容重新提交');
    return p;
  }

  return {
    enqueueDelivery(project: Project, existingId: string | null, input: DeliverableInput, agent: string) {
      const s = get();
      const generation = s.agentAccess?.info?.generation;
      const key = JSON.stringify([project.id, existingId, input]);
      const id = existingId ?? uid('del');
      try {
        const draft = writeDeliverable(project, s.notes.filter(n => !n.private), id, input);
        const completed = s.confirmedDeliveries.get(key);
        const saved = completed && project.deliverables.find(d => d.id === completed.id);
        if (saved && saved.status === 'delivered' && saved.records?.at(-1)?.id === completed.recordId)
          return { id: saved.id, projectId: project.id, status: saved.status, pending: false };
        const baseline = deliveryBaseline(project, s.notes, id, input);
        const prior = s.pendingDeliveries.find(r => r.key === key && r.generation === generation && r.baseline === baseline);
        const request = prior ?? { id, projectId: project.id, create: !existingId, title: draft.deliverable.title,
          pendingId: uid('pending'), at: Date.now(), input, agent, generation, key, baseline };
        if (!prior) set({ pendingDeliveries: savePendingDeliveries([...s.pendingDeliveries, request], true) });
        return { id: request.id, projectId: project.id, pending: true, pendingId: request.pendingId,
          status: project.deliverables.find(d => d.id === existingId)?.status ?? null,
          message: '尚未交付，请在流沙确认后回读。' };
      } catch (err) {
        throw new AgentInputError(err instanceof Error ? err.message : String(err));
      }
    },
    cancelPendingDelivery(pendingId: string) {
      set(s => ({ pendingDeliveries: savePendingDeliveries(s.pendingDeliveries.filter(r => r.pendingId !== pendingId)),
        deliveryCheck: s.deliveryCheck?.preview?.request.pendingId === pendingId ? null : s.deliveryCheck }));
    },
    openPendingDelivery(pendingId: string) {
      const request = get().pendingDeliveries.find(r => r.pendingId === pendingId);
      if (!request) return;
      try {
        const p = validate(request);
        const preview = { request, ...writeDeliverable(p, get().notes.filter(n => !n.private), request.id, request.input) };
        set({ deliveryCheck: { projectId: p.id, deliverableId: request.id, preview } });
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err));
      }
    },
    async confirmPendingDelivery(pendingId: string, choices: DeliverableInput) {
      const preview = get().deliveryCheck?.preview;
      if (!preview || preview.request.pendingId !== pendingId || !choices.confirmation) throw new Error('请重新核对交付请求');
      const { request, deliverable } = preview;
      const { input, id, projectId } = request;
      validate(request);
      // 弹窗按预览顺序返回选择。新条件由保存流程分配 ID，材料沿用核对文件时的 ID。
      const patch = {
        ...input, ...choices,
        criteria: choices.criteria?.map((c, i) => ({ ...c, id: input.criteria ? input.criteria[i].id : c.id })) ?? input.criteria,
        materials: choices.materials?.map((m, i) => ({ ...(input.materials?.[i] ?? m), evidence: m.evidence })) ?? input.materials,
      };
      const result = await get().agentActions(request.agent).prepareDeliverableSave(projectId, request.create ? null : id, patch,
        { id, materials: deliverable.materialRefs.map(m => m.id), validate: () => validate(request) }).save();
      set(s => ({ pendingDeliveries: savePendingDeliveries(s.pendingDeliveries.filter(r => r !== request)),
        confirmedDeliveries: new Map(s.confirmedDeliveries).set(request.key, { id, recordId: result.records!.at(-1)!.id }) }));
    },
  };
}

export type IntakeActions = ReturnType<typeof createIntakeActions>;
