import { sortPhases } from '../domain/phase';
import type { AssistantPatch, SandglassStore } from './types';

const conflict = '相关记录已经变化，已保留你后来的编辑';

// 保存期间又编辑了同一行，只撤回仍等于待写入值的字段。手改过的字段用最新值。
function rollbackFields<T extends object>(old: T, applied: T, live: T, keys: (keyof T)[]) {
  const row = { ...live };
  for (const key of keys) if (live[key] === applied[key] && old[key] !== applied[key]) {
    if (Object.hasOwn(old, key)) row[key] = old[key];
    else delete row[key];
  }
  return row;
}

// 草案只会新增或编辑。撤销按对象身份核对，其他项目或任务的后续编辑原样保留。
export function reverseAssistant(before: SandglassStore, patch: AssistantPatch, current: SandglassStore, rollback = false) {
  // 用户接手了草案中新建的任务或引用，回滚时也要保留它所依赖的上级记录。
  const keep = new Set<string>();
  if (rollback && ((patch.tasks?.length ?? 0) > before.tasks.length ||
      patch.projects?.some(p => p.milestones.length > (before.projects.find(o => o.id === p.id)?.milestones.length ?? 0)))) {
    const retain = (...ids: (string | null | undefined)[]) => { for (const id of ids) if (id) keep.add(id); };
    retain(current.timer.taskId);
    for (const n of current.notes) { retain(n.projectId); for (const r of n.refs) retain(r.id); }
    for (const f of current.focusSessions) retain(f.taskId, f.projectId);
    const saved = new Set(patch.tasks);
    for (const t of current.tasks) {
      if (!saved.has(t)) retain(t.projectId, t.milestoneId, t.deliverableId, t.fromStep?.taskId, t.waitingOn?.id);
    }
    for (const t of current.tasks) if (keep.has(t.id)) retain(t.projectId, t.milestoneId, t.deliverableId);
    const savedDeliveries = new Set(patch.projects?.flatMap(p => p.deliverables));
    for (const p of current.projects) {
      for (const d of p.deliverables) if (!savedDeliveries.has(d) || keep.has(d.id)) retain(d.milestoneId);
      if (p.milestones.some(m => keep.has(m.id)) || p.deliverables.some(d => keep.has(d.id))) retain(p.id);
    }
  }
  function restore<T>(old: T[], next: T[], live: T[], key: (r: T) => string,
    merge?: (before: T, applied: T, current: T) => T, empty?: T): T[] {
    if (rollback && next === live && !next.some(r => keep.has(key(r)))) return old;
    const original = new Map(old.map(r => [key(r), r]));
    const changed = new Map(next.filter(r => original.get(key(r)) !== r).map(r => [key(r), r]));
    if (!rollback && live.filter(r => changed.get(key(r)) === r).length !== changed.size) throw new Error(conflict);
    const restored = live.flatMap(r => {
      const applied = changed.get(key(r));
      if (!applied) return [r];
      const prior = original.get(key(r));
      if (r === applied && !prior) return keep.has(key(r)) ? [r] : [];
      if (r === applied && prior && (!merge || !keep.has(key(r)))) return [prior];
      const base = prior ?? empty;
      return rollback && base && merge ? [merge(base, applied, r)] : [r];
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
  if (patch.projects) result.projects = restore(before.projects, patch.projects, current.projects, p => p.id,
    (old, next, live) => {
      const project = rollbackFields(old, next, live, ['startDate', 'deadline', 'scheduleLinks']);
      if (old.milestones !== next.milestones) {
        project.milestones = sortPhases(restore(old.milestones, next.milestones, live.milestones, m => m.id,
          (a, b, c) => rollbackFields(a, b, c, ['startDate', 'date', 'scheduleLinks'])));
      }
      if (old.deliverables !== next.deliverables) {
        project.deliverables = restore(old.deliverables, next.deliverables, live.deliverables, d => d.id);
      }
      return project;
    });
  if (patch.tasks) result.tasks = restore(before.tasks, patch.tasks, current.tasks, t => t.id,
    (old, next, live) => {
      const task = rollbackFields(old, next, live, ['scheduledDate', 'scheduledEndDate', 'dueDate', 'deferCount']);
      if (old.subtasks !== next.subtasks) task.subtasks = restore(old.subtasks, next.subtasks, live.subtasks, step => step.id);
      return task;
    });
  if (patch.dailyReviews) result.dailyReviews = restore(before.dailyReviews, patch.dailyReviews, current.dailyReviews, r => r.date,
    (old, next, live) => rollbackFields(old, next, live, ['winNote', 'blockerNote', 'nextStepNote']),
    { date: '', winNote: '', blockerNote: '', nextStepNote: '', mood: null, emotions: [], updatedAt: 0 });
  if (patch.dueItems) result.dueItems = restore(before.dueItems, patch.dueItems, current.dueItems, d => d.id);
  return result;
}
