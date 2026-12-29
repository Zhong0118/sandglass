import type { AssistantPatch, SandglassStore } from './types';

const conflict = '相关记录已经变化，已保留你后来的编辑';

// 草案只会新增或编辑。撤销按对象身份核对，其他项目或任务的后续编辑原样保留。
export function reverseAssistant(before: SandglassStore, patch: AssistantPatch, current: SandglassStore, rollback = false) {
  function restore<T>(old: T[], next: T[], live: T[], key: (r: T) => string,
    merge?: (before: T, applied: T, current: T) => T): T[] {
    if (rollback && next === live) return old;
    const original = new Map(old.map(r => [key(r), r]));
    const changed = new Map(next.filter(r => original.get(key(r)) !== r).map(r => [key(r), r]));
    if (!rollback && live.filter(r => changed.get(key(r)) === r).length !== changed.size) throw new Error(conflict);
    const restored = live.flatMap(r => {
      const applied = changed.get(key(r));
      if (!applied) return [r];
      const prior = original.get(key(r));
      if (r === applied) return prior ? [prior] : [];
      return rollback && prior && merge ? [merge(prior, applied, r)] : [r];
    });
    if (rollback) {
      // 撤销也可能保存失败。补回刚才删掉的行，不能吞掉下一次重试的对象。
      const present = new Set([...next, ...live].map(key));
      old.forEach((r, i) => { if (!present.has(key(r))) restored.splice(i, 0, r); });
    }
    return restored;
  }
  if (!rollback) {
    const added = new Set<string>();
    const parents = new Map(before.projects.map(p => [p.id, p]));
    for (const p of patch.projects ?? []) {
      const old = parents.get(p.id);
      if (p === old) continue;
      if (!old) added.add(p.id);
      for (const m of p.milestones) if (!old?.milestones.some(r => r.id === m.id)) added.add(m.id);
      for (const d of p.deliverables) if (!old?.deliverables.some(r => r.id === d.id)) added.add(d.id);
    }
    const prior = new Map(before.tasks.map(t => [t.id, t]));
    const editedSteps = new Set<string>();
    for (const t of patch.tasks ?? []) {
      const old = prior.get(t.id);
      if (!old) added.add(t.id);
      else if (old.subtasks !== t.subtasks) editedSteps.add(t.id);
    }
    const refs = (...ids: (string | null | undefined)[]) => ids.some(id => id && added.has(id));
    if (added.size && (refs(current.timer.taskId) ||
        current.notes.some(n => refs(n.projectId) || n.refs.some(r => refs(r.id))) ||
        current.focusSessions.some(f => refs(f.taskId, f.projectId)) ||
        current.projects.some(p => refs(p.resumeTaskId, p.resumeDeliverableId) ||
          p.scheduleLinks?.some(l => refs(l.projectId, l.milestoneId)) ||
          p.milestones.some(m => m.scheduleLinks?.some(l => refs(l.projectId, l.milestoneId)))) ||
        current.tasks.some(t => !added.has(t.id) && refs(t.projectId, t.milestoneId, t.deliverableId, t.waitingOn?.id, t.fromStep?.taskId)))) {
      throw new Error(conflict);
    }
    if (current.tasks.some(t => t.fromStep && editedSteps.has(t.fromStep.taskId) && prior.get(t.id) !== t)) throw new Error(conflict);
  }
  const result: AssistantPatch = {};
  if (patch.projects) result.projects = restore(before.projects, patch.projects, current.projects, p => p.id);
  // 保存期间任务可能又被编辑。只回滚本次拆解或撤销涉及的子步骤，保留其他字段和手改步骤。
  if (patch.tasks) result.tasks = restore(before.tasks, patch.tasks, current.tasks, t => t.id,
    (old, next, live) => old.subtasks === next.subtasks ? live : {
      ...live, subtasks: restore(old.subtasks, next.subtasks, live.subtasks, step => step.id),
    });
  if (patch.dailyReviews) result.dailyReviews = restore(before.dailyReviews, patch.dailyReviews, current.dailyReviews, r => r.date);
  if (patch.dueItems) result.dueItems = restore(before.dueItems, patch.dueItems, current.dueItems, d => d.id);
  return result;
}
