import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { runAgentRead, AgentInputError } from '../domain/agentApi';
import { parseAddTask, parseCompleteTask, parseLogUnplanned, parseWriteReview } from '../domain/agentWrite';
import { sortPhases } from '../domain/phase';
import { defaultProjectForNewTask, liveTasks, pickFocusTask } from '../domain/projectStatus';
import { computeProjectProgress } from '../domain/telemetry';
import type { SandglassSnapshot } from '../domain/types';
import { computeWeeklyReport } from '../utils/weeklyReport';

const now = new Date(2026, 10, 27, 12);
const seed = createSeedSnapshot(now);

/** 把第 i 个项目改成指定状态，返回新快照 */
function withStatus(snap: SandglassSnapshot, i: number, patch: Partial<SandglassSnapshot['projects'][number]>): SandglassSnapshot {
  return { ...snap, projects: snap.projects.map((p, j) => (j === i ? { ...p, ...patch } : p)) };
}

describe('阶段只有一种顺序', () => {
  it('sortPhases 按开始日、再按截止日排', () => {
    const phases = [
      { id: 'c', startDate: '2026-12-01', date: '2026-12-10' },
      { id: 'a', startDate: '2026-11-01', date: '2026-11-20' },
      { id: 'b', startDate: '2026-11-01', date: '2026-11-10' },
      { id: 'd', startDate: '', date: '2026-11-15' },
    ];
    expect(sortPhases(phases).map((p) => p.id)).toEqual(['b', 'a', 'd', 'c']);
  });

  it('读入时乱序的阶段会被排好，编号、当前阶段与进度用的是同一个顺序', () => {
    const p = seed.projects[0];
    const shuffled = { ...seed, projects: [{ ...p, milestones: [...p.milestones].reverse() }, ...seed.projects.slice(1)] };
    const snap = normalizeSnapshot(JSON.parse(JSON.stringify(shuffled)));
    expect(snap.projects[0].milestones.map((m) => m.id)).toEqual(sortPhases(p.milestones).map((m) => m.id));
    const progress = computeProjectProgress(snap.projects[0], snap.tasks);
    const firstOpen = snap.projects[0].milestones.findIndex((m) => !m.done);
    expect(progress.label).toContain(`阶段 ${firstOpen + 1}/`); // 「阶段 x/y」= 正在第 x 个阶段
  });
});

describe('已完成（归档）的项目不再往前推', () => {
  const archivedIdx = seed.projects.findIndex((p) => p.status === 'active');
  const archivedId = seed.projects[archivedIdx].id;
  const snap = withStatus(seed, archivedIdx, { status: 'done', completedAt: now.getTime() });

  it('焦点任务、今天要做、新建任务默认项目都跳过它', () => {
    const focus = pickFocusTask(snap.tasks, snap.projects);
    expect(focus?.projectId).not.toBe(archivedId);
    expect(liveTasks(snap.tasks, snap.projects).some((t) => t.projectId === archivedId)).toBe(false);
    expect(defaultProjectForNewTask(snap.projects)?.id).not.toBe(archivedId);
    const today = runAgentRead(snap, 'get_today', {}, now) as { todo: Array<{ projectId: string | null }> };
    expect(today.todo.some((t) => t.projectId === archivedId)).toBe(false);
  });

  it('正在计时的任务即使在归档项目里也保持焦点', () => {
    const t = snap.tasks.find((x) => x.projectId === archivedId && !x.done);
    if (!t) return;
    expect(pickFocusTask(snap.tasks, snap.projects, t.id)?.id).toBe(t.id);
  });

  it('已完成项目的进度文字是「已完成」', () => {
    expect(computeProjectProgress(snap.projects[archivedIdx], snap.tasks).label).toBe('已完成');
  });

  it('Agent 不能往归档项目里写', () => {
    expect(() => parseAddTask(snap, { title: 'x', project_id: archivedId })).toThrow(/已完成归档/);
    expect(() => parseLogUnplanned(snap, { title: 'x', project_id: archivedId })).toThrow(AgentInputError);
    const t = snap.tasks.find((x) => x.projectId === archivedId);
    if (t) expect(() => parseCompleteTask(snap, { task_id: t.id })).toThrow(/已归档/);
  });
});

describe('Agent 参数校验', () => {
  it('拒绝不存在的日期与越界的数字', () => {
    expect(() => parseAddTask(seed, { title: 'x', due_date: '2026-02-30' })).toThrow(AgentInputError);
    expect(() => parseAddTask(seed, { title: 'x', due_date: '2026/12/01' })).toThrow(AgentInputError);
    expect(parseAddTask(seed, { title: 'x', due_date: '2028-02-29' }).dueDate).toBe('2028-02-29');
    expect(() => parseWriteReview({ mood: 9 })).toThrow(AgentInputError);
    expect(() => parseWriteReview({ mood: 'abc' })).toThrow(AgentInputError);
    expect(parseWriteReview({ mood: '4' }, now).patch.mood).toBe(4);
    expect(() => parseLogUnplanned(seed, { title: 'x', minutes: -5 })).toThrow(AgentInputError);
    expect(parseLogUnplanned(seed, { title: 'x' }).minutes).toBeNull();
    expect(() => runAgentRead(seed, 'focus_stats', { days: 1000 }, now)).toThrow(AgentInputError);
    expect(() => runAgentRead(seed, 'list_deliverables', { within_days: 'soon' }, now)).toThrow(AgentInputError);
  });

  it('项目重名时要求改用 id', () => {
    const dup = { ...seed, projects: [...seed.projects, { ...seed.projects[0], id: 'dup-1' }] };
    expect(() => parseAddTask(dup, { title: 'x', project_id: seed.projects[0].title })).toThrow(/改用 id/);
    expect(parseAddTask(dup, { title: 'x', project_id: 'dup-1' }).projectId).toBe('dup-1');
  });
});

describe('周报里的阻塞', () => {
  const idx = seed.projects.findIndex((p) => p.status === 'active');
  const snap = withStatus(seed, idx, { status: 'blocked', blockedReason: '等数据' });

  it('只在本周的周报里标阻塞，翻看过去的周不标', () => {
    const thisWeek = computeWeeklyReport(snap, '2026-11-23', '2026-11-27');
    expect(thisWeek.projects.find((s) => s.project.id === snap.projects[idx].id)?.blockedReason).toBe('等数据');
    const lastWeek = computeWeeklyReport(snap, '2026-11-16', '2026-11-27');
    expect(lastWeek.projects.find((s) => s.project.id === snap.projects[idx].id)?.blockedReason ?? null).toBeNull();
  });
});
