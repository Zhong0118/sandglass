import { describe, expect, it } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot } from '../data/seed';
import { captureResumeLinks, pickResumeTaskId, resumeTaskOf } from '../domain/resume';

const seed = createSeedSnapshot();
const project = { ...seed.projects[0], id: 'p', resumeTaskId: 'a' };
const a = { ...seed.tasks[0], id: 'a', projectId: 'p', done: false };
const b = { ...a, id: 'b' };
const other = { ...a, id: 'other', projectId: 'q' };
const session = (taskId: string, endedAt: number, projectId = 'p') =>
  ({ ...seed.focusSessions[0], taskId, projectId, endedAt });

describe('停手现场的关联任务', () => {
  it('当前选中的本项目未完成任务优先于最近的专注记录', () => {
    expect(pickResumeTaskId('p', [a, b], [session('b', 10)], 'a')).toBe('a');
  });

  it('选着别的项目时按结束时间找本项目最近的任务，不依赖数组顺序', () => {
    const sessions = [session('a', 1), session('b', 3), session('a', 2), session('a', 4, 'q')];
    expect(pickResumeTaskId('p', [a, b, other], sessions, other.id)).toBe('b');
  });

  it('跳过已完成、已删除和移到别处的任务，继续找较早的有效记录', () => {
    const sessions = [session('missing', 10), session('other', 9), session('b', 8), session('a', 1)];
    expect(pickResumeTaskId('p', [a, { ...b, done: true }, other], sessions, 'b')).toBe('a');
  });

  it('没有可用任务时返回 null', () => {
    expect(pickResumeTaskId('p', [other], [session('missing', 1)], null)).toBeNull();
  });

  it('接着做只返回仍属于本项目的未完成任务', () => {
    expect(resumeTaskOf(project, [a])).toBe(a);
    expect(resumeTaskOf(project, [{ ...a, done: true }])).toBeNull();
    expect(resumeTaskOf(project, [])).toBeNull();
    expect(resumeTaskOf(project, [{ ...a, projectId: 'q' }])).toBeNull();
  });

  it('旧快照缺少关联时补 null，有效关联可以重新载入', () => {
    const raw = JSON.stringify({ projects: [{ id: 'legacy' }, project] });
    const { projects } = normalizeSnapshot(JSON.parse(raw));
    expect(projects.map((p) => p.resumeTaskId)).toEqual([null, 'a']);
    expect(projects[0]).toMatchObject({ resumeNoteId: null, resumeDeliverableId: null });
  });
});

it('选最近改的本项目笔记；任务未关联交付时从笔记取仍有效的交付物', () => {
  const delivery = project.deliverables[0];
  const note = { ...seed.notes[0], id: 'edited', projectId: project.id, updatedAt: 10, refs: [
    { kind: 'deliverable' as const, id: 'deleted' }, { kind: 'deliverable' as const, id: delivery.id },
  ] };
  const notes = [{ ...note, id: 'other-note', projectId: 'q', updatedAt: 30 }, note, { ...note, id: 'older', updatedAt: 4 }];
  expect(captureResumeLinks(project, { notes, tasks: [], focusSessions: [] }, null))
    .toEqual({ resumeTaskId: null, resumeNoteId: 'edited', resumeDeliverableId: delivery.id });
});
