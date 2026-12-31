import type { SandglassSnapshot } from '../types';

export type Scope = {
  projects: string[];
  notes: string[];
  phaseId?: string;
  taskId?: string;
  overview?: boolean;
  linkedNotes?: boolean;
  skipMemories?: boolean;
};

// 保留旧话题格式。首次打开没有 overview，手动移除引用或概览后为 false。
export function scopeMode(scope: Scope) {
  if (scope.projects.length || scope.notes.length || scope.phaseId || scope.taskId) return 'selected';
  return scope.overview === false ? 'none' : 'all';
}

type Records = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'notes' | 'focusSessions'>;
const empty: Records = { projects: [], tasks: [], notes: [], focusSessions: [] };

/** 先按授权取得当前记录。查询指定的项目只能取交集，空交集不回退到全局。 */
export function resolveScope(data: Records, scope: Scope, within?: string[]) {
  const mode = scopeMode(scope);
  if (mode === 'all' && !within) {
    // 全局概览不授予任何笔记正文。
    const { projects, tasks, focusSessions } = data;
    return { projects, tasks, notes: [], focusSessions, mode, stale: false };
  }
  const none = { ...empty, mode: 'none' as const, stale: mode === 'selected' };
  if (mode === 'none') return none;

  const { taskId, phaseId } = scope;
  let projects = data.projects.filter(p => (mode === 'all' || scope.projects.includes(p.id)) &&
    (!within || within.includes(p.id)));
  if (scope.projects.length && !projects.length) return none;
  if (phaseId) {
    projects = projects.filter(p => p.milestones.some(m => m.id === phaseId));
    if (projects.length !== 1) return none;
  }
  const ids = new Set(projects.map(p => p.id));
  const tasks = data.tasks.filter(t => (t.projectId ? ids.has(t.projectId) : !!taskId && !within && !phaseId) &&
    (!taskId || t.id === taskId) && (!phaseId || t.milestoneId === phaseId));
  if (taskId && tasks.length !== 1) return none;
  const task = taskId ? tasks[0] : undefined;
  if (task?.projectId) projects = projects.filter(p => p.id === task.projectId);
  if (phaseId || task) {
    projects = projects.map(p => ({
      ...p,
      milestones: p.milestones.filter(m => m.id === (phaseId ?? task?.milestoneId)),
      deliverables: p.deliverables.filter(d => task ? task.projectId === p.id && d.id === task.deliverableId : d.milestoneId === phaseId),
    }));
  }
  const visible = new Map(projects.map(p => [p.id, p]));
  const owners = new Map(tasks.map(t => [t.id, t.projectId]));
  const notes = data.notes.filter(n => {
    if (n.private) return false;
    const project = n.projectId && visible.get(n.projectId);
    if ((scope.projects.length || within) && !project) return false;
    if (scope.notes.includes(n.id)) return true;
    if (!scope.linkedNotes || !project) return false;
    return n.refs.some(ref => {
      if (ref.kind === 'task') return owners.get(ref.id) === project.id;
      if (taskId) return false;
      return ref.kind === 'milestone' ? project.milestones.some(m => m.id === ref.id) :
        project.deliverables.some(d => d.id === ref.id);
    });
  });
  if (!projects.length && !tasks.length && !notes.length) return none;
  const focusSessions = data.focusSessions.filter(f =>
    (f.projectId ? visible.has(f.projectId) : task?.projectId === null && f.taskId === taskId) &&
    (!(taskId || phaseId) || !!f.taskId && owners.get(f.taskId) === f.projectId));
  const stale = scope.projects.some(id => !visible.has(id)) || scope.notes.some(id => !notes.some(n => n.id === id));
  return { mode: 'selected' as const, projects, tasks, notes, focusSessions, stale };
}
