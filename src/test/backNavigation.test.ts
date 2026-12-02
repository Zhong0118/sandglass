import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';

const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(new Date(2026, 11, 2));
const [a, b] = snapshot.projects;

beforeEach(() => {
  useSandglassStore.setState({ ...snapshot, view: 'calendar', selectedProjectId: a.id, backStack: [], pendingScroll: null });
});
afterEach(() => useSandglassStore.setState(initialStore, true));

describe('跳过去能回来（S3）', () => {
  it('跨页跳转记下从哪来，回去时还原页面和项目，一层一层退', () => {
    const s = () => useSandglassStore.getState();
    s().openProject(b.id);
    expect(s().view).toBe('projects');
    expect(s().backStack.map((e) => e.label)).toEqual(['甘特时间轴']);

    s().openNote(snapshot.notes[0].id);
    expect(s().backStack.map((e) => [e.view, e.label, e.projectId])).toEqual([
      ['calendar', '甘特时间轴', null],
      ['projects', b.title, b.id],
    ]);

    // 在笔记页又切到了别的项目，回去仍是跳走时的那个项目
    useSandglassStore.setState({ selectedProjectId: a.id });
    s().goBack();
    expect(s().view).toBe('projects');
    expect(s().selectedProjectId).toBe(b.id);
    expect(s().pendingScroll).toBe(0);
    s().goBack();
    expect(s().view).toBe('calendar');
    expect(s().backStack).toEqual([]);
  });

  it('同一页里跳不记；侧栏换页清空', () => {
    const s = () => useSandglassStore.getState();
    s().jumpTo('calendar');
    expect(s().backStack).toEqual([]);
    s().jumpTo('today');
    expect(s().backStack).toHaveLength(1);
    s().setView('notes');
    expect(s().backStack).toEqual([]);
  });
});
