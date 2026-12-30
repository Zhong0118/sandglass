import { AgentInputError } from '../domain/agentApi';
import { writeDeliverable, type DeliverableInput } from '../domain/deliverables';
import { deliveryBaseline, type PendingDelivery } from '../domain/intake';
import { uid } from '../domain/taskPatch';
import type { Project } from '../domain/types';
import type { GetStore, SetStore } from './types';

export function createIntakeActions(set: SetStore, get: GetStore) {
  function validate(request: PendingDelivery) {
    const s = get();
    const p = s.projects.find(p => p.id === request.projectId);
    if (!s.pendingDeliveries.includes(request) || !p || p.status === 'done')
      throw new Error('请求、项目已移除或已归档，请取消这次请求');
    if (s.agentAccess?.enabled === false || request.generation !== s.agentAccess?.info?.generation)
      throw new Error('本地接口授权已变更，请取消并重新提交');
    if (deliveryBaseline(p, s.notes, request.id, request.input) !== request.baseline)
      throw new Error('交付物、材料或依据已变更，请取消旧请求，按最新内容重新提交');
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
        if (!prior) set({ pendingDeliveries: [...s.pendingDeliveries, request] });
        return { id: request.id, projectId: project.id, pending: true, pendingId: request.pendingId,
          status: project.deliverables.find(d => d.id === existingId)?.status ?? null,
          message: '尚未交付，请在流沙确认后回读。' };
      } catch (err) {
        throw new AgentInputError(err instanceof Error ? err.message : String(err));
      }
    },
    cancelPendingDelivery(pendingId: string) {
      set(s => ({ pendingDeliveries: s.pendingDeliveries.filter(r => r.pendingId !== pendingId),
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
      set(s => ({ pendingDeliveries: s.pendingDeliveries.filter(r => r !== request),
        confirmedDeliveries: new Map(s.confirmedDeliveries).set(request.key, { id, recordId: result.records!.at(-1)!.id }) }));
    },
  };
}

export type IntakeActions = ReturnType<typeof createIntakeActions>;
