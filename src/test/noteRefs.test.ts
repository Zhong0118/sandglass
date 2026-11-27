import { describe, expect, it } from 'vitest';
import { normalizeSnapshot } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { notesForPhase, notesLinkedTo, resolveNoteRef } from '../domain/noteRefs';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';

describe('笔记关联', () => {
  it('旧数据没有 refs 时补成空数组，并丢掉非法的关联', () => {
    const seed = createSeedSnapshot();
    const raw = JSON.parse(JSON.stringify(seed));
    delete raw.notes[0].refs;
    raw.notes[1].refs = [{ kind: 'bogus', id: 'x' }, { kind: 'task', id: 42 }, { kind: 'milestone', id: 'ms-1' }];
    const snap = normalizeSnapshot(raw);
    expect(snap.notes[0].refs).toEqual([]);
    expect(snap.notes[1].refs).toEqual([{ kind: 'milestone', id: 'ms-1' }]);
  });

  it('阶段相关笔记包含直接关联阶段、以及关联到该阶段交付物 / 任务的笔记', () => {
    const { projects, tasks, notes } = createSeedSnapshot();
    const note1 = notes.find((n) => n.id === 'note-1')!;
    const project = projects.find((p) => p.id === note1.projectId)!;
    const deliverable = project.deliverables.find((d) => d.id === 'del-a2')!;
    const viaDeliverable = notesForPhase(
      [{ ...note1, refs: [{ kind: 'deliverable', id: deliverable.id }] }],
      project,
      tasks,
      deliverable.milestoneId!,
    );
    expect(viaDeliverable.map((n) => n.id)).toEqual(['note-1']);

    const direct = notesForPhase(notes, project, tasks, 'ms-aigc-2');
    expect(direct.map((n) => n.id)).toContain('note-1');
    // 其他项目的笔记不会混进来
    expect(direct.every((n) => n.projectId === project.id)).toBe(true);
  });

  it('关联目标被删除后解析为 null；notesLinkedTo 精确匹配类型与 id', () => {
    const { projects, tasks, notes } = createSeedSnapshot();
    const note1 = notes.find((n) => n.id === 'note-1')!;
    const project = projects.find((p) => p.id === note1.projectId)!;
    expect(resolveNoteRef({ kind: 'task', id: 'gone' }, project, tasks)).toBeNull();
    expect(resolveNoteRef({ kind: 'milestone', id: 'ms-aigc-2' }, project, tasks)?.label).toMatch(/^阶段\d+ · /);
    expect(notesLinkedTo(notes, { kind: 'task', id: 'task-a2' }).map((n) => n.id)).toEqual(['note-1']);
    expect(notesLinkedTo(notes, { kind: 'deliverable', id: 'task-a2' })).toEqual([]);
  });

  it('阶段汇报带上相关笔记', () => {
    const { projects, tasks, focusSessions, notes } = createSeedSnapshot();
    const note1 = notes.find((n) => n.id === 'note-1')!;
    const project = projects.find((p) => p.id === note1.projectId)!;
    const md = buildProjectPhaseReportMarkdown(project, tasks, focusSessions, 'ms-aigc-2', notes);
    expect(md).toContain('## 相关笔记');
    expect(md).toContain(note1.title);
    const withoutNotes = buildProjectPhaseReportMarkdown(project, tasks, focusSessions, 'ms-aigc-2');
    expect(withoutNotes).not.toContain('## 相关笔记');
  });
});
