import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { shiftIso, todayIso } from '../utils/date';

// 沙雀、在线 RPC 和离线快照使用相同的记录。相对日期让真实的桥子进程也能查到跨天专注。
export function agentFixture() {
  const seed = createSeedSnapshot();
  const today = todayIso();
  const yesterday = shiftIso(today, -1);
  const endedAt = +new Date(yesterday + 'T00:15:00');
  const [a, b] = seed.projects;
  const phase = a.milestones.find(m => !m.done)!;
  const card = { ...a.deliverables[0], milestoneId: phase.id, materialRefs: [], targetDate: null };
  const record = { id: 'v2', title: '送审稿', confirmedAt: endedAt, note: '验收私注', notes: [], materials: [] };
  const task = { ...seed.tasks[0], projectId: a.id, milestoneId: phase.id, done: false, completedAt: null,
    scheduledDate: yesterday, scheduledEndDate: shiftIso(today, 1), scheduledStart: null, scheduledEnd: null,
    dueDate: shiftIso(today, 3), deliverableId: 'form', subtasks: [] };
  const data = normalizeSnapshot({
    settings: seed.settings,
    projects: [
      { ...a, title: '论文', groupName: '研究', scheduleLinks: [{ projectId: b.id }], deliverables: [
        { ...card, id: 'form', title: '待审表格', status: 'review', records: [] },
        { ...card, id: 'pdf', title: '投稿稿件', status: 'rework', records: [
          { ...record, id: 'v1', confirmedAt: null }, record,
        ] },
      ] },
      { ...b, title: '论文', status: 'active', deliverables: [
        { ...card, id: 'other', milestoneId: null, title: '另一个项目的表格', status: 'review', records: [] },
      ] },
    ],
    tasks: [
      { ...task, id: 'child', title: '核对表头', fromStep: { taskId: 'parent', stepId: 's1', index: 0 } },
      { ...task, id: 'parent', title: '整理表格' },
    ],
    notes: [{ ...seed.notes[0], id: 'note', projectId: a.id, title: '评审意见',
      refs: [{ kind: 'deliverable', id: 'form' }], content: '第二条需补单位' }],
    focusSessions: [{ ...seed.focusSessions[0], projectId: a.id, taskId: 'child', durationMinutes: 30,
      startedAt: endedAt - 30 * 60_000, endedAt }],
  });
  return { data, projectId: a.id, yesterday };
}
