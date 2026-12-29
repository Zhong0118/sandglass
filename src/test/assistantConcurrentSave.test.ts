import { buildProject } from '../store/projectActions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyDraft, draftPlan } from '../assistant/plan';
import { sandglassRepository } from '../data/repository';
import { buildTask } from '../domain/taskPatch';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { shiftIso, todayIso } from '../utils/date';

const get = store.getState;
const initial = get();
const task = buildTask({ title: '剪接片头', subtasks: [{ id: 'original', title: '导入素材', done: true }] }, 'clip', 1);
const titles = () => get().tasks[0].subtasks.map(s => s.title);

beforeEach(() => {
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  store.setState({ phase: 'ready', tasks: [task], syncTrayAndBadge: vi.fn() });
});
afterEach(async () => {
  await get().flushPersist(true);
  store.setState(initial, true);
  vi.restoreAllMocks();
});

function applySteps() {
  const draft = draftPlan({ kind: 'steps', task: get().tasks[0], day: todayIso(), goal: '', deadline: '' },
    '', '{"steps":["复核字幕","试看"]}');
  return get().saveAssistantPlan(s => applyDraft(s, draft));
}

async function interruptSave(commit: () => Promise<unknown>, edit: () => Promise<void>) {
  let fail!: (error: Error) => void;
  const saving = new Promise<void>((_, reject) => { fail = reject; });
  const save = vi.mocked(sandglassRepository.save).mockClear().mockImplementationOnce(() => saving);
  const result = commit();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  await edit();
  fail(new Error('模拟磁盘故障'));
  await expect(result).rejects.toThrow(/磁盘/);
}

it('保存拆解失败只回滚助理追加的步骤，人工步骤和重试各写入一次', async () => {
  await interruptSave(applySteps, () => get().addSubtask(task.id, '手动配音'));
  expect(titles()).toEqual(['导入素材', '手动配音']);
  expect(get().activity).toEqual([]);
  expect(get().pendingActivity).toMatchObject([{ action: 'steps', changes: [{ after: '手动配音' }] }]);
  expect(get().saveError).toMatch(/磁盘/);
  expect(get().hasPendingWrites()).toBe(true);

  const undo = await applySteps();
  const snapshots = vi.mocked(sandglassRepository.save).mock.calls.map(([snapshot]) => snapshot);
  expect(snapshots[1].tasks[0].subtasks.map(s => s.title)).toEqual(['导入素材', '手动配音']);
  expect(snapshots[1].activity).toEqual([get().activity[1]]);
  expect(titles()).toEqual(['导入素材', '手动配音', '复核字幕', '试看']);
  expect(get().activity.map(r => r.agent)).toEqual(['流沙助理', undefined]);
  expect(snapshots.at(-1)).toMatchObject({ tasks: get().tasks, activity: get().activity });
  expect(get().pendingActivity).toEqual([]);
  expect(get().hasPendingWrites()).toBe(false);
  expect(get().saveError).toBeNull();

  await get().addSubtask(task.id, '手动校色');
  await expect(undo()).rejects.toThrow(/变化/);
  expect(titles()).toEqual(['导入素材', '手动配音', '复核字幕', '试看', '手动校色']);
});

it('撤销拆解写盘失败时补回原步骤，同时保留并发添加的步骤', async () => {
  const undo = await applySteps();
  const saved = get().tasks[0].subtasks;
  await interruptSave(undo, () => get().addSubtask(task.id, '手动配音'));
  expect(get().tasks[0].subtasks).toEqual([...saved, expect.objectContaining({ title: '手动配音' })]);
  await get().flushPersist(true);
  expect(get().activity.map(r => r.agent)).toEqual([undefined, '流沙助理']);
  await expect(undo()).rejects.toThrow(/变化/);
});

it('第一次保存失败前已排队的手动保存也只写入人工内容，成功后清除错误和待保存状态', async () => {
  let queued!: Promise<void>;
  await interruptSave(applySteps, async () => {
    await get().addSubtask(task.id, '手动配音');
    queued = get().flushPersist(true);
  });
  await queued;
  const snapshot = vi.mocked(sandglassRepository.save).mock.calls.at(-1)![0];
  expect(snapshot.tasks[0].subtasks.map(s => s.title)).toEqual(['导入素材', '手动配音']);
  expect(snapshot.activity).toMatchObject([{ changes: [{ after: '手动配音' }] }]);
  expect(get().pendingActivity).toEqual([]);
  expect(get().saveError).toBeNull();
  expect(get().hasPendingWrites()).toBe(false);
});

it('已手动勾选的步骤和任务改名不丢失，排队保存再次失败仍可重试', async () => {
  let queued!: Promise<void>;
  await interruptSave(applySteps, async () => {
    await get().toggleSubtask(task.id, get().tasks[0].subtasks[1].id);
    await get().updateTask(task.id, { title: '手动改名' });
    vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('空间不足'));
    queued = get().flushPersist();
  });
  await queued;
  expect(get().tasks[0]).toMatchObject({ title: '手动改名', subtasks: [
    task.subtasks[0], { title: '复核字幕', done: true },
  ] });
  expect(get().saveError).toMatch(/空间不足/);
  expect(get().hasPendingWrites()).toBe(true);
  await get().flushPersist(true);
  expect(get().activity.map(r => r.agent)).toEqual([undefined, undefined]);
  expect(vi.mocked(sandglassRepository.save).mock.calls.at(-1)![0]).toMatchObject({ tasks: get().tasks, activity: get().activity });
  expect(get().hasPendingWrites()).toBe(false);
  expect(get().saveError).toBeNull();
});

it('复盘追加保存失败，撤回追加内容但保留同时写下的阻碍和心情', async () => {
  const day = todayIso();
  const review = { date: day, winNote: '已完成', blockerNote: '', nextStepNote: '', mood: null, emotions: [], updatedAt: 1 };
  store.setState({ dailyReviews: [review] });
  const draft = draftPlan({ kind: 'review', review, day, goal: '', deadline: '' }, '核对验收项');
  await interruptSave(() => get().saveAssistantPlan(s => applyDraft(s, draft)),
    () => get().upsertDailyReview(day, { blockerNote: '缺附件', mood: 4 }));
  expect(get().dailyReviews[0]).toMatchObject({ winNote: '已完成', blockerNote: '缺附件', mood: 4 });
  await get().upsertDailyReview(day, { winNote: '手写' });
  await expect(get().saveAssistantPlan(s => applyDraft(s, draft))).rejects.toThrow(/变化/);
  expect(get().dailyReviews[0].winNote).toBe('手写');
});

it('新建复盘保存失败，保留后来填的字段，移除未保存的草案文字', async () => {
  const day = todayIso();
  const draft = draftPlan({ kind: 'review', day, goal: '', deadline: '' }, '核对验收项');
  await interruptSave(() => get().saveAssistantPlan(s => applyDraft(s, draft)),
    () => get().upsertDailyReview(day, { nextStepNote: '明日再看' }));
  expect(get().dailyReviews[0]).toMatchObject({ winNote: '', nextStepNote: '明日再看' });
});

it('补阶段写盘失败不残留阶段和交付物，不丢项目改名', async () => {
  const day = todayIso(), deadline = shiftIso(day, 15);
  const project = buildProject({ title: '网站', deadline });
  store.setState({ projects: [project] });
  const draft = draftPlan({ kind: 'project', project, day, goal: '发版', deadline }, '');
  await interruptSave(() => get().saveAssistantPlan(s => applyDraft(s, draft)), async () => {
    await get().updateProject(project.id, { title: '新版官网' });
  });
  expect(get().projects[0]).toMatchObject({ title: '新版官网', milestones: [], deliverables: [] });
  expect(get().tasks).toEqual([task]);
});

it('顺延保存失败不留下已挪动的日期，不覆盖后续改名', async () => {
  const scheduledDate = todayIso();
  store.setState({ tasks: [{ ...task, scheduledDate }] });
  await interruptSave(() => get().saveAssistantPlan(s => ({
    tasks: [{ ...s.tasks[0], scheduledDate: shiftIso(scheduledDate, 2) }],
  })), () => get().updateTask(task.id, { title: '手写名称' }));
  expect(get().tasks[0]).toMatchObject({ title: '手写名称', scheduledDate });
});

it('保存时手改新任务，失败后不留下失去所属阶段的孤立任务', async () => {
  const day = todayIso(), deadline = shiftIso(day, 15);
  const project = buildProject({ title: '网站', deadline });
  store.setState({ projects: [project] });
  const draft = draftPlan({ kind: 'project', project, day, goal: '发版', deadline }, '');
  await interruptSave(() => get().saveAssistantPlan(s => applyDraft(s, draft)), async () => {
    const added = get().tasks.find(t => t.projectId === project.id)!;
    await get().updateTask(added.id, { title: '我来处理' });
  });
  const edited = get().tasks.find(t => t.title === '我来处理')!;
  expect(get().projects[0].milestones.map(m => m.id)).toContain(edited.milestoneId);
});

it('只核对勾选的复盘字段，保留预览后新写的其他字段，原有手写更新仍然替换原文', async () => {
  const day = todayIso();
  const review = { date: day, winNote: '第一稿', blockerNote: '', nextStepNote: '', mood: null, emotions: [], updatedAt: 1 };
  store.setState({ dailyReviews: [review] });
  const draft = draftPlan({ kind: 'review', review, day, goal: '', deadline: '' }, '核对验收项');
  await get().upsertDailyReview(day, { blockerNote: '新阻碍', mood: 5 });
  await get().saveAssistantPlan(s => applyDraft(s, draft));
  expect(get().dailyReviews[0]).toMatchObject({ winNote: '第一稿\n核对验收项', blockerNote: '新阻碍', mood: 5 });
  await get().upsertDailyReview(day, { winNote: '重新手写' });
  expect(get().dailyReviews[0]).toMatchObject({ winNote: '重新手写', blockerNote: '新阻碍' });
});
