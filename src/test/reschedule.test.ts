import { beforeEach, describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { createStressSnapshot } from '../data/stressSeed';
import { normalizeSnapshot } from '../data/normalize';
import { phaseOverdueDays } from '../domain/phase';
import { isOverdue, MAX_PINNED } from '../domain/projectStatus';
import { closePhase, planPhaseSlip, rescheduleTaskList } from '../domain/reschedule';
import type { Milestone, Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

const now = new Date(2026, 10, 28, 10);
const today = '2026-11-28';

function projectWith(phases: Array<Pick<Milestone, 'startDate' | 'date' | 'done'>>): Project {
  const base = createSeedSnapshot(now).projects[0];
  return {
    ...base,
    deadline: '2026-12-31',
    milestones: phases.map((p, i) => ({ id: `m${i}`, title: `阶段${i + 1}：x`, goal: '', summary: '', ...p })),
  };
}

describe('逾期整理', () => {
  it('改到更晚记一次顺延；去掉截止日不记；只动选中的任务', () => {
    const tasks = createSeedSnapshot(now).tasks.slice(0, 3).map((t) => ({ ...t, dueDate: '2026-11-20', deferCount: 0 }));
    const later = rescheduleTaskList(tasks, [tasks[0].id], '2026-11-29');
    expect(later[0]).toMatchObject({ dueDate: '2026-11-29', deferCount: 1 });
    expect(later[1]).toBe(tasks[1]);
    const cleared = rescheduleTaskList(tasks, [tasks[1].id], null);
    expect(cleared[1]).toMatchObject({ dueDate: null, deferCount: 0 });
    expect(isOverdue(cleared[1], today)).toBe(false);
    expect(isOverdue(tasks[2], today)).toBe(true);
    expect(isOverdue({ ...tasks[2], done: true }, today)).toBe(false);
  });
});

describe('阶段超期', () => {
  it('超期天数：没完成且截止日已过', () => {
    expect(phaseOverdueDays({ done: false, date: '2026-11-25' }, today)).toBe(3);
    expect(phaseOverdueDays({ done: true, date: '2026-11-25' }, today)).toBe(0);
    expect(phaseOverdueDays({ done: false, date: today }, today)).toBe(0);
  });

  it('延期时后面没完成的阶段一起顺延，已完成的不动；不级联时只改这一段', () => {
    const p = projectWith([
      { startDate: '2026-11-01', date: '2026-11-10', done: true },
      { startDate: '2026-11-11', date: '2026-11-25', done: false },
      { startDate: '2026-11-26', date: '2026-12-10', done: false },
      { startDate: '2026-12-11', date: '2026-12-28', done: false },
    ]);
    const plan = planPhaseSlip(p, 'm1', '2026-12-02', true);
    expect(plan.delta).toBe(7);
    expect(plan.shifted.map((m) => m.id)).toEqual(['m2', 'm3']);
    expect(plan.milestones.find((m) => m.id === 'm2')).toMatchObject({ startDate: '2026-12-03', date: '2026-12-17' });
    expect(plan.milestones.find((m) => m.id === 'm0')).toMatchObject({ date: '2026-11-10' });
    expect(plan.lastEnd).toBe('2027-01-04');
    const solo = planPhaseSlip(p, 'm1', '2026-12-02', false);
    expect(solo.shifted).toHaveLength(0);
    expect(solo.milestones.find((m) => m.id === 'm2')?.date).toBe('2026-12-10');
  });

  it('截止日改到开始日之前时，开始日跟着提前', () => {
    const p = projectWith([{ startDate: '2026-11-20', date: '2026-11-25', done: false }]);
    expect(planPhaseSlip(p, 'm0', '2026-11-18', false).milestones[0]).toMatchObject({ startDate: '2026-11-18', date: '2026-11-18' });
  });

  it('收尾：阶段标完成，没做完的任务移到目标阶段，做完的留下', () => {
    const p = projectWith([
      { startDate: '2026-11-01', date: '2026-11-20', done: false },
      { startDate: '2026-11-21', date: '2026-12-10', done: false },
    ]);
    const seedTask = createSeedSnapshot(now).tasks[0];
    const tasks = [
      { ...seedTask, id: 'a', projectId: p.id, milestoneId: 'm0', done: false },
      { ...seedTask, id: 'b', projectId: p.id, milestoneId: 'm0', done: true },
      { ...seedTask, id: 'c', projectId: 'other', milestoneId: 'm0', done: false },
    ];
    const res = closePhase(p, tasks, 'm0', 'm1');
    expect(res.moved).toBe(1);
    expect(res.project.milestones[0].done).toBe(true);
    expect(res.tasks.map((t) => t.milestoneId)).toEqual(['m1', 'm0', 'm0']);
    expect(closePhase(p, tasks, 'm0', null).moved).toBe(0);
  });
});

describe('主推', () => {
  beforeEach(() => {
    useSandglassStore.setState({ ...createStressSnapshot(now), showToast: () => {}, persist: async () => {} } as never);
  });

  it(`最多 ${MAX_PINNED} 个；归档时自动取消`, async () => {
    const ids = useSandglassStore.getState().projects.filter((p) => p.status === 'active').map((p) => p.id);
    for (const id of ids.slice(0, MAX_PINNED)) expect(await useSandglassStore.getState().togglePinProject(id)).toBe(true);
    expect(await useSandglassStore.getState().togglePinProject(ids[MAX_PINNED])).toBe(false);
    useSandglassStore.setState({ requestConfirm: async () => true } as never);
    await useSandglassStore.getState().setProjectStatus(ids[0], 'done');
    expect(useSandglassStore.getState().projects.find((p) => p.id === ids[0])?.pinned).toBe(false);
    expect(await useSandglassStore.getState().togglePinProject(ids[MAX_PINNED])).toBe(true);
  });

  it('旧数据没有 pinned 字段时读成 false；已完成的项目读成 false', () => {
    const raw = JSON.parse(JSON.stringify(createSeedSnapshot(now)));
    delete raw.projects[0].pinned;
    raw.projects[1].pinned = true;
    raw.projects[1].status = 'done';
    const snap = normalizeSnapshot(raw);
    expect(snap.projects[0].pinned).toBe(false);
    expect(snap.projects[1].pinned).toBe(false);
  });
});
