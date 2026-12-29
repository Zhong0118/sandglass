import { activity, deliveryChanges, diff, projectChanges, taskChanges, textDiff, type Activity } from '../domain/activity';
import type { SandglassStore, SetStore } from './types';

export function changes(s: SandglassStore, patch: Partial<SandglassStore>, agent?: string) {
  const rows: Activity[] = [];
  const projects = patch.projects ?? s.projects;
  if (projects !== s.projects) {
    const old = new Map(s.projects.map(p => [p.id, p]));
    for (const p of projects) {
      const before = old.get(p.id);
      if (p === before) continue;
      const builtIn = agent === '流沙助理' || agent === '流沙助理 · 撤销';
      rows.push(...projectChanges(p, before, s.tasks, agent));
      if (!builtIn) continue;
      const empty = before ?? { ...p, milestones: [], deliverables: [] };
      if (!before) rows.push(...projectChanges(p, empty, s.tasks, agent));
      if (empty.deliverables !== p.deliverables) {
        const existing = new Set(empty.deliverables.map(d => d.id));
        for (const d of p.deliverables) if (!existing.has(d.id)) {
          rows.push(...deliveryChanges(empty, p, d, undefined, {}, s.notes, s.notes, agent));
        }
      }
      if (before && agent === '流沙助理 · 撤销') {
        for (const m of before.milestones) if (!p.milestones.some(n => n.id === m.id)) {
          rows.push(activity({ agent, object: 'phase', objectId: m.id, projectId: p.id, phaseId: m.id,
            title: m.title, action: 'remove', changes: diff('阶段', '存在', '已删除') }));
        }
        for (const d of before.deliverables) if (!p.deliverables.some(n => n.id === d.id)) {
          rows.push(activity({ agent, object: 'delivery', objectId: d.id, projectId: p.id, phaseId: d.milestoneId,
            title: d.title, action: 'remove', changes: diff('交付物', '存在', '已删除') }));
        }
      }
    }
  }
  if (patch.tasks && patch.tasks !== s.tasks) {
    // 普通任务只追踪助手动过的对象。一次批量顺延不挤满交付历程。
    const tracked = agent ? null : new Set([...s.pendingActivity, ...s.activity]
      .filter(e => e.agent && e.object === 'task').map(e => e.objectId));
    if (!tracked || tracked.size) {
      const previous = new Map(s.tasks.map(t => [t.id, t]));
      for (const task of patch.tasks) {
        const was = previous.get(task.id);
        previous.delete(task.id);
        if (task !== was && (!tracked || tracked.has(task.id))) rows.push(...taskChanges(task, was, projects, agent));
      }
      for (const t of previous.values()) {
        if (!tracked || tracked.has(t.id)) rows.push(activity({ agent, object: 'task', objectId: t.id, projectId: t.projectId,
          phaseId: t.milestoneId, title: t.title, action: 'remove', changes: diff('任务', '存在', '已删除') }));
      }
    }
  }
  if (agent && patch.notes && patch.notes !== s.notes) {
    const previous = new Map(s.notes.map(n => [n.id, n]));
    for (const n of patch.notes) {
      const was = previous.get(n.id);
      if (was === n) continue;
      const fields = [...diff('标题', was?.title, n.title), ...textDiff('正文', was?.content, n.content)];
      if (fields.length) rows.push(activity({ agent, object: 'note', objectId: n.id, projectId: n.projectId,
        phaseId: n.refs.find(r => r.kind === 'milestone')?.id ?? null, title: n.title || '未命名笔记', action: was ? 'edit' : 'create', changes: fields }));
    }
  }
  if (agent && patch.dailyReviews) {
    const previous = new Map(s.dailyReviews.map(r => [r.date, r]));
    for (const r of patch.dailyReviews) {
      const was = previous.get(r.date);
      if (was === r) continue;
      const fields = [...textDiff('收获', was?.winNote, r.winNote), ...textDiff('阻碍', was?.blockerNote, r.blockerNote),
        ...textDiff('下一步', was?.nextStepNote, r.nextStepNote), ...diff('心情', was?.mood, r.mood), ...diff('情绪标签', was?.emotions?.join('、'), r.emotions?.join('、'))];
      if (fields.length) rows.push(activity({ agent, object: 'review', objectId: r.date, projectId: null, phaseId: null,
        title: r.date + ' 复盘', action: was ? 'edit' : 'create', changes: fields }));
    }
  }
  if (agent && patch.projects && patch.projects.length < s.projects.length) {
    const kept = new Set(patch.projects.map(p => p.id));
    for (const p of s.projects) if (!kept.has(p.id)) {
      rows.push(activity({ agent, object: 'project', objectId: p.id, projectId: p.id, phaseId: null,
        title: p.title, action: 'remove', changes: diff('项目', '存在', '已删除') }));
    }
  }
  if (agent && patch.dailyReviews && patch.dailyReviews.length < s.dailyReviews.length) {
    const kept = new Set(patch.dailyReviews.map(r => r.date));
    for (const r of s.dailyReviews) if (!kept.has(r.date)) {
      rows.push(activity({ agent, object: 'review', objectId: r.date, projectId: null, phaseId: null,
        title: r.date + ' 复盘', action: 'remove', changes: diff('复盘', '存在', '已删除') }));
    }
  }
  if (agent && patch.dueItems) {
    const old = new Set(s.dueItems);
    const next = new Set(patch.dueItems);
    for (const d of [...next, ...old]) if (old.has(d) !== next.has(d)) {
      rows.push(activity({ agent, object: 'due', objectId: d.id, projectId: null, phaseId: null,
        title: d.title, action: next.has(d) ? 'create' : 'remove',
        changes: diff('到期日', old.has(d) ? d.dueDate : '', next.has(d) ? d.dueDate : '') }));
    }
  }
  return rows;
}

// 来源绑定到这次操作使用的 setter。等待确认期间，用户的其他编辑仍走自己的 setter。
export function activitySetter(set: SetStore, agent?: string): SetStore {
  return (update, replace?: boolean) => {
    if (replace) throw new Error('不能通过历程替换全部数据');
    set(s => {
      const patch = typeof update === 'function' ? update(s) : update;
      if (patch.pendingActivity) return patch; // 交付操作自行关联当次说明与清单，包括保存失败的回退
      const rows = changes(s, patch, agent);
      if (patch.projects && patch.projects.length < s.projects.length) {
        const ids = new Set(patch.projects.map(p => p.id));
        const keep = (e: Activity) => !e.projectId || ids.has(e.projectId);
        return { ...patch, activity: s.activity.filter(keep), pendingActivity: [...rows.filter(keep), ...s.pendingActivity.filter(keep)] };
      }
      return rows.length ? { ...patch, pendingActivity: [...rows, ...s.pendingActivity] } : patch;
    });
  };
}
