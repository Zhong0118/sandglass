import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { sandglassRepository } from '../data/repository';
import { createSeedSnapshot } from '../data/seed';
import { computeTodayStats } from '../domain/telemetry';
import { computeWeeklyReport } from '../utils/weeklyReport';
import { PopoverApp } from '../components/PopoverApp';
import { HyperfocusOverlay } from '../components/HyperfocusOverlay';
import { TaskDialog } from '../components/TaskDialog';
import { timerService } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { TodayView } from '../views/TodayView';
import { ProjectsView } from '../views/ProjectsView';
import { TelemetryView } from '../views/TelemetryView';
import { ResumeRow } from '../views/projects/ResumeRow';
import { setCompletionPlaying } from '../theme/completionMotion';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));
vi.mock('../components/PixelClock', () => ({ PixelClock: () => null }));

const store = useSandglassStore;
const initial = store.getState();
let unsubscribe: () => void;
beforeAll(() => vi.useFakeTimers());
afterAll(() => vi.useRealTimers());
beforeEach(async () => {
  vi.setSystemTime(new Date(2026, 11, 6, 9));
  const seed = createSeedSnapshot();
  const project = { ...seed.projects[0], title: '论文' };
  const task = { ...seed.tasks[0], id: 'paper', projectId: project.id, title: '写论文', isFocus: true, done: false, completedAt: null };
  store.setState({ ...seed, projects: [project, seed.projects[1]], tasks: [task], focusSessions: [], phase: 'ready',
    settings: { ...seed.settings, motion: 'reduce', homeMode: 'detail', pomodoroMinutes: 25 },
  });
  await timerService().reset();
  await timerService().configure(null, 'pomodoro', 25 * 60);
  unsubscribe = await store.getState().initTimer();
});
afterEach(async () => {
  cleanup();
  unsubscribe();
  await store.getState().flushPersist(true);
  await timerService().reset();
  store.setState(initial, true);
});

async function expire() {
  const started = store.getState().timer.resumedAt!;
  vi.setSystemTime(started + 25 * 60_000);
  await act(() => vi.advanceTimersByTimeAsync(500));
}

function review(done: number, minutes: number, rounds: number) {
  const s = store.getState();
  expect(computeTodayStats(s.tasks, s.projects, s.focusSessions, 4, new Date(), s.timer)).toMatchObject({ doneCount: done, focusMinutes: minutes });
  expect(s.focusSessions).toHaveLength(rounds);
  expect(s.focusSessions.every(r => r.taskId === 'paper' && r.projectId === s.projects[0].id)).toBe(true);
}

it.each(['全屏结束反馈', '任务列表'])('写论文两次自然到点后，由%s勾选只增加完成数', async (source) => {
  store.setState({ hyperfocusOpen: true });
  render(<><TodayView /><HyperfocusOverlay /></>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  await expire();
  review(0, 25, 1);
  expect(store.getState().resumePrompt).toBeNull();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  await expire();
  review(0, 50, 2);
  expect(store.getState().resumePrompt).toBeNull();
  if (source === '全屏结束反馈') {
    await act(async () => fireEvent.click(chamber.getByRole('button', { name: '标记任务完成' })));
    expect(chamber.queryByRole('button', { name: '标记任务完成' })).toBeNull();
    await store.getState().completeFocusedTask('paper');
  } else {
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '完成任务：写论文' })));
  }
  review(1, 50, 2);
  cleanup();
  render(<TelemetryView />);
  const card = within(screen.getByRole('complementary', { name: '今日沙层' }));
  expect(card.getByText('论文').parentElement).toHaveTextContent('50 分钟');
  expect(card.getByText('专注').parentElement).toHaveTextContent('50 分钟');
});

it('首页手动结束暂停的轮次只记时，主动收工等动画结束后提问，跳过仍进入整理', async () => {
  render(<TodayView />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '开始专注' })));
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '暂停' })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '结束专注' })));
  review(0, 2, 1);
  expect(screen.queryByRole('textbox', { name: /下次从哪继续/ })).toBeNull();
  const canvas = document.createElement('canvas');
  act(() => setCompletionPlaying(canvas, true));
  fireEvent.click(screen.getByRole('button', { name: '收工' }));
  expect(screen.queryByRole('textbox', { name: /下次从哪继续/ })).toBeNull();
  act(() => setCompletionPlaying(canvas, false));
  const input = screen.getByRole('textbox', { name: '论文，下次从哪继续？' });
  expect(input).toHaveFocus();
  fireEvent.keyDown(input, { key: 'Escape' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '全部挪到明天' })));
  fireEvent.click(screen.getByRole('button', { name: '写今天的复盘' }));
  expect(store.getState().view).toBe('telemetry');
  expect(store.getState().projects[0].resumeNote).toBe(createSeedSnapshot().projects[0].resumeNote);
});

it('切换到另一个项目的专注目标才询问原项目，保存后两边的计时归属各自独立', async () => {
  const projects = store.getState().projects;
  const [task] = store.getState().tasks;
  store.setState({ tasks: [task, { ...task, id: 'another', projectId: projects[1].id }] });
  const s = store.getState();
  await s.startFocus('paper', 'stopwatch');
  vi.setSystemTime(Date.now() + 60_000);
  await s.setFocusTarget('another');
  expect(store.getState().resumePrompt).toMatchObject({ projectId: projects[0].id, resumeTaskId: task.id, reason: 'switch' });
  expect(store.getState().timer.taskId).toBe('another');
  s.editResumeDraft('明天补图二');
  s.resolveResumePrompt(true);
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  expect(store.getState().focusSessions.map(r => [r.projectId, r.durationMinutes])).toEqual([[projects[1].id, 2], [projects[0].id, 1]]);
  expect(store.getState().resumePrompt).toBeNull();
});

it('全屏手动结束自由专注，沿用自由目标继续，不会误勾推荐任务', async () => {
  store.setState({ hyperfocusOpen: true });
  await store.getState().startFocus(null, 'stopwatch');
  vi.setSystemTime(Date.now() + 60_000);
  render(<HyperfocusOverlay />);
  const dialog = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: '结束专注' })));
  expect(store.getState().focusSessions).toMatchObject([{ taskId: null, projectId: null, durationMinutes: 1 }]);
  expect(dialog.queryByRole('button', { name: '标记任务完成' })).toBeNull();
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: '开始下一轮' })));
  expect(store.getState().timer).toMatchObject({ taskId: null, running: true });
  expect(store.getState().resumePrompt).toBeNull();
});

it('收工优先保留手选的项目；空白工作台和只有补记时直接整理', () => {
  const s = store.getState();
  const old = { ...createSeedSnapshot().focusSessions[0], projectId: s.projects[0].id, taskId: 'paper' };
  store.setState({ focusSessions: [{ ...old, endedAt: Date.now(), source: 'manual' }, { ...old, endedAt: Date.now() - 86_400_000 }] });
  s.beginEndDay();
  expect(store.getState()).toMatchObject({ endDay: { afterDraft: null }, resumePrompt: null });
  s.closeEndDay();
  s.rememberWork(s.projects[1].id);
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: s.projects[1].id, resumeTaskId: null });
  s.editResumeDraft('整理最新笔记');
  s.resolveResumePrompt(true);
  expect(store.getState().projects[1].resumeNote).toBe('整理最新笔记');
});

it('先切项目再切计时只问一次，收工时保留待写草稿和收工当时的关联', async () => {
  const [a, b] = store.getState().projects;
  const [task] = store.getState().tasks;
  const second = { ...task, id: 'second', projectId: b.id };
  const note = { ...createSeedSnapshot().notes[0], id: 'original', projectId: b.id, updatedAt: 1 };
  store.setState({ view: 'projects', selectedProjectId: a.id, tasks: [task, second], notes: [note] });
  const s = store.getState();
  await s.startFocus(task.id);
  s.openProject(b.id);
  expect(store.getState().resumePrompt?.projectId).toBe(a.id);
  s.resolveResumePrompt(false);
  await s.startFocus(second.id);
  expect(store.getState().resumePrompt).toBeNull();
  s.openProject(a.id);
  s.editResumeDraft('继续第二段');
  await s.startFocus(task.id);
  s.setView('today');
  s.beginEndDay();
  expect(store.getState().resumePrompt).toMatchObject({ projectId: b.id, draft: '继续第二段' });
  store.setState({ notes: [...store.getState().notes, { ...note, id: 'late-change', projectId: a.id, updatedAt: 2 }] });
  s.resolveResumePrompt(true);
  expect(store.getState().resumePrompt).toMatchObject({ projectId: a.id, resumeNoteId: null, resumeTaskId: task.id });
  s.resolveResumePrompt(false);
  expect(store.getState().projects[1]).toMatchObject({ resumeNote: '继续第二段', resumeNoteId: note.id });
});

it('另一窗口先领取到点记录时，全屏仍能完成刚结束那轮的任务', async () => {
  unsubscribe();
  const svc = timerService();
  const firstWindow = await svc.onComplete(() => { void svc.takeCompletion(); });
  // 原生到点通知与状态通知可以在两个窗口里先后到达。
  const lateChange = vi.spyOn(svc, 'onChange').mockResolvedValue(() => {});
  try {
    unsubscribe = await store.getState().initTimer();
    await store.getState().startFocus('paper');
    store.setState({ hyperfocusOpen: true });
    render(<HyperfocusOverlay />);
    await expire();
    expect(store.getState().focusSessions).toHaveLength(0); // 记录由先领取的窗口写入队列
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '标记任务完成' })));
    expect(store.getState().tasks[0].done).toBe(true);
    expect(store.getState().focusSessions).toHaveLength(0);
  } finally { firstWindow(); lateChange.mockRestore(); }
});

it('空闲时从首页进全屏，确认两个项目的每次开始前所示目标与重载记录一致', async () => {
  const s = store.getState();
  const [paper] = s.tasks;
  const dev = { ...paper, id: 'deploy', title: '部署 CRM', projectId: s.projects[1].id, isFocus: false };
  store.setState({ tasks: [paper, dev] });
  render(<><TodayView/><HyperfocusOverlay/></>);
  fireEvent.click(screen.getByRole('button', { name: '全屏专注' }));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  expect(chamber.getByText(s.projects[0].title)).toBeInTheDocument();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  await expire();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '标记任务完成' })));
  expect(chamber.getByRole('heading')).toHaveTextContent('部署 CRM');
  expect(screen.getByRole('button', { name: '下一轮 · 部署 CRM' })).toBeInTheDocument();
  expect(chamber.getByText(s.projects[1].title)).toBeInTheDocument();
  expect(chamber.queryByRole('button', { name: '标记任务完成' })).toBeNull();
  await act(async () => fireEvent.keyDown(window, { key: ' ', code: 'Space' }));
  await expire();
  await store.getState().flushPersist(true);
  const saved = await sandglassRepository.load();
  expect(saved.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes])).toEqual([
    [dev.id, dev.projectId, 25], [paper.id, paper.projectId, 25],
  ]);
  expect(saved.tasks.find(t => t.id === dev.id)?.done).toBe(false);
});

it.each(['手动结束', '自然到点'])('%s的全屏反馈显示刚结束一轮的两次分心，下一轮为零', async (end) => {
  store.setState({ hyperfocusOpen: true, tasks: [] });
  render(<HyperfocusOverlay/>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  for (const name of ['+ 回消息', '+ 临时打断']) await act(async () => fireEvent.click(chamber.getByRole('button', { name })));
  if (end === '手动结束') {
    vi.setSystemTime(Date.now() + 120_000);
    await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  } else await expire();
  expect(chamber.getByText('分心 2')).toBeInTheDocument();
  act(() => store.setState({ tasks: [{ ...createSeedSnapshot().tasks[0], title: '候选任务' }] }));
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  expect(chamber.getByText('分心 0')).toBeInTheDocument();
  await expire();
  await store.getState().flushPersist(true);
  expect((await sandglassRepository.load()).focusSessions).toMatchObject([
    { taskId: null, projectId: null, distractions: 0 }, { taskId: null, projectId: null, distractions: 2 },
  ]);
});

it.each(['任务完成', '项目完成'])('菜单栏手选目标后%s，全屏按最新可用目标开始和记账', async reason => {
  const s = store.getState();
  const [paper] = s.tasks;
  const other = { ...paper, id: 'dev', title: '开发回归', projectId: s.projects[1].id };
  store.setState({ tasks: reason === '任务完成' ? [paper, other] : [paper], hyperfocusOpen: true });
  render(<><div data-testid="menu"><PopoverApp /></div><HyperfocusOverlay /></>);
  const menu = within(screen.getByTestId('menu'));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '写论文' })));
  expect(store.getState().timer).toMatchObject({ taskId: paper.id, targetSelected: true });
  await act(async () => {
    if (reason === '任务完成') await s.toggleTaskDone(paper.id);
    else await s.updateProject(paper.projectId!, { status: 'done' });
  });
  const next = reason === '任务完成' ? other : null;
  expect.soft(chamber.getByRole('heading')).toHaveTextContent(next?.title ?? '自由专注');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  expect.soft(store.getState().timer).toMatchObject({ taskId: next?.id ?? null, running: true });
  if (next) await act(async () => { await s.updateProject(next.projectId!, { status: 'done' }); });
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  await s.flushPersist(true);
  expect((await sandglassRepository.load()).focusSessions).toMatchObject([
    { taskId: next?.id ?? null, projectId: next?.projectId ?? null, durationMinutes: 2 },
  ]);
});

it.each(['主窗口', '菜单栏'])('自由专注自然结束，从%s续开仍为自由，重新手选后两处均采用新目标', async entry => {
  const s = store.getState();
  store.setState({ hyperfocusOpen: true });
  render(<><div data-testid="menu"><PopoverApp /></div><HyperfocusOverlay /></>);
  const menu = within(screen.getByTestId('menu'));
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  await act(async () => { await s.startFocus(null, 'pomodoro'); });
  await expire();
  expect(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  expect.soft(menu.queryByText('自由专注')).toBeInTheDocument();
  // 晚打开的窗口只能读到共享计时器快照，可能没有收到本轮的完成通知。
  act(() => store.setState({ focusFeedback: null }));
  expect.soft(chamber.getByRole('heading')).toHaveTextContent('自由专注');
  await act(async () => fireEvent.click((entry === '主窗口' ? chamber : menu).getByRole('button', { name: '开始专注' })));
  expect.soft(store.getState().timer).toMatchObject({ taskId: null, running: true });
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await act(async () => { await s.finishFocusSession(); });
  await s.flushPersist(true);
  expect.soft((await sandglassRepository.load()).focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
    .toEqual([[null, null, 2], [null, null, 25]]);
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '写论文' })));
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  expect(menu.getByText('论文')).toBeInTheDocument();
  await act(async () => fireEvent.click(menu.getByRole('button', { name: '开始专注' })));
  expect(store.getState().timer).toMatchObject({ running: true, taskId: 'paper' });
});

it('开始按钮仍显示旧任务时，先同步另一窗口刚选择的新目标', async () => {
  const s = store.getState();
  const other = { ...s.tasks[0], id: 'dev', title: '开发回归', projectId: s.projects[1].id };
  store.setState({ tasks: [...s.tasks, other], hyperfocusOpen: true });
  render(<HyperfocusOverlay />);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  unsubscribe(); // 模拟计时器已收到另一窗口的选择，但变更事件尚未送达此窗口
  await timerService().configure(other.id, 'pomodoro', 1500);
  expect(chamber.getByRole('heading')).toHaveTextContent('写论文');
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  expect((await timerService().get()).running).toBe(false);
  expect(chamber.getByRole('heading')).toHaveTextContent(other.title);
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始专注' })));
  expect((await timerService().get())).toMatchObject({ taskId: other.id, running: true });
});

it.each(['手动结束', '自然到点'])('移动任务后%s，本轮反馈、下一轮目标与重载后的项目记时一致', async ending => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const initialMinutes = s.tasks[0].actualMinutes;
  await s.startFocus('paper', ending === '手动结束' ? 'stopwatch' : 'pomodoro', 2);
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await s.updateTask('paper', { projectId: dev.id });
  const moved = store.getState();
  expect.soft(computeTodayStats(moved.tasks, moved.projects, [], 4, new Date(), moved.timer).strata)
    .toMatchObject([{ projectId: paper.id, minutes: 2 }]);
  store.setState({ hyperfocusOpen: true });
  render(<><TodayView /><HyperfocusOverlay /></>);
  const chamber = within(screen.getByRole('dialog', { name: '全屏专注' }));
  if (ending === '自然到点') await act(() => vi.advanceTimersByTimeAsync(500));
  else await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  expect.soft(chamber.getByText(/^本轮专注/)).toHaveTextContent(paper.title);
  expect.soft(chamber.getByRole('heading')).toHaveTextContent(/下一轮\s*写论文/);
  expect(chamber.getByText(dev.title)).toBeInTheDocument();
  expect.soft(screen.queryByRole('button', { name: '下一轮 · 写论文' })).toBeInTheDocument();
  expect.soft(screen.queryByText('本轮 · ' + paper.title)).toBeInTheDocument();
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '开始下一轮' })));
  expect(chamber.getByText(dev.title)).toBeInTheDocument();
  expect.soft(store.getState().resumePrompt).toMatchObject({ projectId: paper.id, reason: 'switch', resumeTaskId: null });
  vi.setSystemTime(Date.now() + 3 * 60_000);
  await act(async () => fireEvent.click(chamber.getByRole('button', { name: '结束专注' })));
  expect(chamber.getByRole('heading')).toHaveTextContent(/^写论文$/);
  expect(chamber.getByText(/^本轮专注/)).toHaveTextContent(/^本轮专注已结束$/);
  expect(screen.queryByRole('button', { name: '下一轮 · 写论文' })).not.toBeInTheDocument();
  await s.flushPersist(true);
  const saved = await sandglassRepository.load();
  expect.soft(saved.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes]))
    .toEqual([['paper', dev.id, 3], ['paper', paper.id, 2]]);
  expect(saved.tasks[0].actualMinutes).toBe(initialMinutes + 5);
  const report = computeWeeklyReport(saved, '2026-11-30', '2026-12-06');
  expect(report.focusMinutes).toBe(5);
  expect(report.projects.filter(p => p.minutes).map(p => [p.project.id, p.minutes])).toEqual([[dev.id, 3], [paper.id, 2]]);
});

it.each([
  ['收工', true], ['收工', false], ['切换专注', true], ['切换专注', false],
] as const)('计时中移动任务后%s，保存=%s 只处理原项目及其关联', async (entry, save) => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const lab = { ...dev, id: 'lab', title: '丙实验', resumeNote: '丙原文' };
  const [task] = s.tasks;
  const report = paper.deliverables[0];
  const note = { ...createSeedSnapshot().notes[0], id: 'paper-note', projectId: paper.id, refs: [{ kind: 'deliverable' as const, id: report.id }] };
  store.setState({
    projects: [{ ...paper, resumeNote: '甲原文' }, { ...dev, resumeNote: '乙原文' }, lab],
    tasks: [task, { ...task, id: 'lab-task', projectId: lab.id }],
    notes: [note, { ...note, id: 'dev-note', projectId: dev.id, updatedAt: note.updatedAt + 1 }],
  });
  await s.startFocus(task.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 120_000);
  await s.updateTask(task.id, { projectId: dev.id });
  if (entry === '收工') s.beginEndDay();
  else await s.startFocus('lab-task', 'stopwatch');
  expect.soft(store.getState().resumePrompt).toMatchObject({
    projectId: paper.id, resumeTaskId: null, resumeNoteId: note.id, resumeDeliverableId: report.id,
  });
  s.editResumeDraft('甲的下一步');
  s.resolveResumePrompt(save);
  await s.flushPersist(true);
  const saved = await sandglassRepository.load();
  expect(saved.projects.map(p => p.resumeNote)).toEqual([save ? '甲的下一步' : '甲原文', '乙原文', '丙原文']);
  if (save) expect(saved.projects[0]).toMatchObject({ resumeTaskId: null, resumeNoteId: note.id, resumeDeliverableId: report.id });
});

function threeProjects() {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const lab = { ...dev, id: 'lab', title: '丙实验', resumeNote: '丙原文' };
  const writing = { ...s.tasks[0], actualMinutes: 0 };
  const build = { ...writing, id: 'build', projectId: dev.id, title: '搭建服务' };
  const experiment = { ...writing, id: 'experiment', projectId: lab.id };
  store.setState({
    projects: [{ ...paper, resumeNote: '甲原文' }, { ...dev, resumeNote: '乙原文' }, lab],
    tasks: [writing, build, experiment],
  });
  return { paper, dev, lab, writing, build, experiment };
}

async function editTaskNotes(taskId: string) {
  store.getState().openTaskDialog({ taskId });
  const ui = render(<TaskDialog />);
  fireEvent.change(screen.getByPlaceholderText(/补充参数设置/), { target: { value: '服务接口已联调' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存修改' })); });
  expect(store.getState().taskDialog.open).toBe(false);
  ui.unmount();
}

async function reloadWorkbench() {
  await store.getState().flushPersist(true);
  store.setState({ projects: [], tasks: [], focusSessions: [] });
  await store.getState().hydrate();
  return store.getState();
}

async function dragBuildToDone() {
  const handle = screen.getByRole('button', { name: '拖动任务 搭建服务' });
  const card = handle.parentElement!.parentElement!;
  const column = screen.getByText('已完成', { selector: '.sg-label' }).parentElement!.parentElement!;
  // jsdom 没有布局。给卡片和目标列尺寸，其余交给看板的指针传感器和碰撞检测。
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 50));
  vi.spyOn(column, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 120, 200));
  const pointer = (type: string, x: number) => Object.assign(
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 20 }),
    { isPrimary: true, pointerId: 1 },
  );
  fireEvent(handle, pointer('pointerdown', 20));
  fireEvent(document, pointer('pointermove', 32));
  fireEvent(document, pointer('pointermove', 240));
  fireEvent(document, pointer('pointerup', 240));
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(within(column).getByRole('button', { name: '搭建服务' })).toBeVisible();
}

it('甲的番茄在乙看板自然到点，拖完搭建服务再专注丙，重载后只更新乙的接续说明', async () => {
  const s = store.getState();
  const { paper, dev, lab, writing, build, experiment } = threeProjects();
  await s.startFocus(writing.id, 'pomodoro');
  s.openProject(dev.id);
  expect(store.getState().resumePrompt?.projectId).toBe(paper.id);
  s.editResumeDraft('甲项目的交接');
  s.resolveResumePrompt(true);
  const ui = render(<ProjectsView />);
  await expire();
  await s.moveTaskBoardStatus(build.id, build.boardStatus, dev.id);
  expect(store.getState().workAfterFocus).toBeNull();
  await dragBuildToDone();
  ui.unmount();

  await s.startFocus(experiment.id);
  expect.soft(store.getState().resumePrompt?.projectId).toBe(dev.id);
  s.editResumeDraft('乙项目的交接');
  s.resolveResumePrompt(true);
  const saved = await reloadWorkbench();
  expect(saved.projects.map(p => [p.id, p.resumeNote])).toEqual([
    [paper.id, '甲项目的交接'], [dev.id, '乙项目的交接'], [lab.id, '丙原文'],
  ]);
  expect(saved.tasks.find(t => t.id === build.id)).toMatchObject({ projectId: dev.id, boardStatus: 'done', done: true });
});

it('拖起的任务已移交给丙时，乙看板迟到的放下事件不会改动丙的任务', async () => {
  const s = store.getState();
  const { dev, lab, build } = threeProjects();
  s.openProject(dev.id);
  await s.updateTask(build.id, { projectId: lab.id });
  await s.moveTaskBoardStatus(build.id, 'done', dev.id);
  expect(store.getState().tasks.find(t => t.id === build.id)).toMatchObject({ projectId: lab.id, done: false, boardStatus: build.boardStatus });
  expect(store.getState().lastWorkProjectId).toBe(dev.id);
});

it.each(['移交给丙', '只改备注'])('在乙看板将任务%s，打开丙时询问乙一次，重载保留说明和任务归属', async change => {
  const s = store.getState();
  const { paper, dev, lab, writing, build, experiment } = threeProjects();
  await s.startFocus(writing.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  s.openProject(dev.id);
  expect(store.getState().resumePrompt?.projectId).toBe(paper.id);
  s.editResumeDraft('甲项目的交接');
  s.resolveResumePrompt(true);
  const ui = render(<><ProjectsView /><TaskDialog /></>);
  fireEvent.click(screen.getByRole('button', { name: build.title }));
  const dialog = within(screen.getByRole('dialog', { name: '编辑任务' }));
  if (change === '移交给丙') {
    fireEvent.click(dialog.getByRole('button', { name: dev.title }));
    fireEvent.click(dialog.getByRole('button', { name: lab.title }));
  } else {
    fireEvent.change(dialog.getByPlaceholderText(/补充参数设置/), { target: { value: '服务接口已联调' } });
  }
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: '保存修改' })); });
  expect(store.getState()).toMatchObject({ selectedProjectId: dev.id, taskDialog: { open: false }, resumePrompt: null });

  act(() => s.openProject(lab.id));
  const prompt = screen.getByRole('textbox', { name: dev.title + '，下次从哪继续？' });
  fireEvent.change(prompt, { target: { value: '乙项目的交接' } });
  fireEvent.click(screen.getByRole('button', { name: '保存接续说明' }));
  ui.unmount();
  await s.startFocus(experiment.id);
  expect(store.getState().resumePrompt).toBeNull();
  const saved = await reloadWorkbench();
  expect(saved.projects.map(p => p.resumeNote)).toEqual(['甲项目的交接', '乙项目的交接', '丙原文']);
  expect(saved.tasks.find(t => t.id === build.id)).toMatchObject(change === '移交给丙'
    ? { projectId: lab.id } : { projectId: dev.id, notes: '服务接口已联调' });
});

it.each(['甲的番茄在乙自然到点', '甲手动结算后打开乙'])('%s，在乙保存任务再开始丙的专注，两次交接分别留在甲和乙', async entry => {
  const s = store.getState();
  const { paper, dev, lab, writing, build, experiment } = threeProjects();
  if (entry === '甲的番茄在乙自然到点') {
    await s.startFocus(writing.id, 'pomodoro');
  } else {
    await s.startFocus(writing.id, 'stopwatch');
    vi.setSystemTime(Date.now() + 120_000);
    await s.updateTask(writing.id, { projectId: dev.id });
    await s.finishFocusSession();
  }
  s.openProject(dev.id);
  expect(store.getState().resumePrompt?.projectId).toBe(paper.id);
  s.editResumeDraft('甲项目的交接');
  s.resolveResumePrompt(true);
  if (entry === '甲的番茄在乙自然到点') await expire();
  await editTaskNotes(build.id);
  expect(store.getState().focusFeedback?.taskAtStart?.projectId).toBe(paper.id);
  await s.startFocus(experiment.id);
  expect.soft(store.getState().resumePrompt).toMatchObject({ projectId: dev.id, resumeTaskId: null });
  s.editResumeDraft('乙项目的交接');
  s.resolveResumePrompt(true);

  const saved = await reloadWorkbench();
  expect(Object.fromEntries(saved.projects.map(p => [p.id, p.resumeNote]))).toEqual({
    [paper.id]: '甲项目的交接', [dev.id]: '乙项目的交接', [lab.id]: '丙原文',
  });
  expect(saved.tasks.find(t => t.id === build.id)?.notes).toBe('服务接口已联调');
});

it('任务从甲移到乙后，重载乙的接续说明并点击接着做，只给乙原来专注的任务再记一分钟', async () => {
  const s = store.getState();
  const { paper, dev, lab, writing, build } = threeProjects();
  await s.startFocus(build.id, 'stopwatch');
  vi.setSystemTime(Date.now() + 60_000);
  await s.finishFocusSession();
  await s.startFocus(writing.id, 'stopwatch');
  s.resolveResumePrompt(false);
  await s.updateTask(writing.id, { projectId: dev.id });
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();

  s.openProject(dev.id);
  s.editResumeDraft('甲的论文交接');
  s.resolveResumePrompt(true);
  await editTaskNotes(build.id);
  s.openProject(lab.id);
  expect(store.getState().resumePrompt?.projectId).toBe(dev.id);
  s.editResumeDraft('下次继续搭建服务');
  s.resolveResumePrompt(true);
  const saved = await reloadWorkbench();
  const project = saved.projects.find(p => p.id === dev.id)!;
  expect(project).toMatchObject({ resumeNote: '下次继续搭建服务', resumeTaskId: build.id });
  const ui = render(<ResumeRow project={project} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '接着做：搭建服务' })); });
  expect(store.getState().timer).toMatchObject({ running: true, taskId: build.id, taskAtStart: { projectId: dev.id } });
  ui.unmount();
  vi.setSystemTime(Date.now() + 60_000);
  await s.finishFocusSession();

  const final = await reloadWorkbench();
  expect(final.focusSessions.map(r => [r.taskId, r.projectId, r.durationMinutes])).toEqual([
    [build.id, dev.id, 1], [writing.id, paper.id, 2], [build.id, dev.id, 1],
  ]);
  expect(final.tasks.find(t => t.id === build.id)?.actualMinutes).toBe(2);
  expect(final.tasks.find(t => t.id === writing.id)?.actualMinutes).toBe(2);
});

it('到点后在乙保存失败时保留草稿，重试成功才把这次编辑记作在乙工作', async () => {
  const s = store.getState();
  const { dev, writing, build } = threeProjects();
  await s.startFocus(writing.id, 'pomodoro');
  s.openProject(dev.id);
  s.resolveResumePrompt(false);
  await expire();
  s.openTaskDialog({ taskId: build.id });
  render(<TaskDialog />);
  const notes = screen.getByPlaceholderText(/补充参数设置/);
  fireEvent.change(notes, { target: { value: '服务接口已联调' } });
  const save = screen.getByRole('button', { name: '保存修改' });
  const write = vi.spyOn(sandglassRepository, 'save').mockRejectedValueOnce(new Error('磁盘写入失败'));
  try {
    await act(async () => { fireEvent.click(save); });
    expect(notes).toHaveValue('服务接口已联调');
    expect(store.getState()).toMatchObject({ workAfterFocus: null, taskDialog: { open: true } });
    await act(async () => { fireEvent.click(save); });
    expect(store.getState()).toMatchObject({ workAfterFocus: { projectId: dev.id }, taskDialog: { open: false } });
  } finally { write.mockRestore(); }
});

it.each([false, true])('结算前查看过丙，续开同一任务时区分结算后是否又在丙工作（%s）', async workedAfter => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const lab = { ...dev, id: 'lab', title: '丙实验' };
  store.setState({ projects: [paper, dev, lab] });
  await s.startFocus('paper', 'stopwatch');
  await s.updateTask('paper', { projectId: dev.id });
  s.openProject(lab.id);
  s.resolveResumePrompt(false);
  s.setView('today');
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  if (workedAfter) s.rememberWork(lab.id); // 例如修改丙的笔记
  await s.startFocus('paper');
  expect(store.getState().resumePrompt?.projectId).toBe(workedAfter ? lab.id : paper.id);
  expect(store.getState().timer.taskAtStart?.projectId).toBe(dev.id);
});

it.each([true, false])('无项目任务计时后移入项目，按是否有启动快照（%s）决定接续归属', async captured => {
  const s = store.getState();
  const devId = s.projects[1].id;
  await s.updateTask('paper', { projectId: null });
  if (captured) await s.startFocus('paper', 'stopwatch');
  else await timerService().start('paper', 'stopwatch', 1500); // 旧计时器缺少启动快照
  await s.updateTask('paper', { projectId: devId });
  vi.setSystemTime(Date.now() + 120_000);
  for (const finished of [false, true]) {
    if (finished) await s.finishFocusSession();
    s.beginEndDay();
    expect.soft(store.getState().resumePrompt?.projectId ?? null).toBe(captured ? null : devId);
    if (!captured) expect(store.getState().resumePrompt?.resumeTaskId).toBe('paper');
    s.resolveResumePrompt(false);
    s.closeEndDay();
  }
  const another = { ...s.tasks[0], id: 'another', projectId: s.projects[0].id };
  store.setState({ tasks: [...store.getState().tasks, another] });
  await s.startFocus(another.id);
  expect(store.getState().resumePrompt?.projectId ?? null).toBe(captured ? null : devId);
});

it('另一窗口结算后，即使跨过午夜也能从刚落盘的一轮识别原项目，重新选同一任务只问一次', async () => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  vi.setSystemTime(new Date(2026, 11, 6, 23, 57));
  await s.startFocus('paper', 'stopwatch');
  await s.updateTask('paper', { projectId: dev.id });
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  // 这个窗口只有共享计时器和结算记录，没有发起结束操作的窗口所持的反馈。
  store.setState({ focusFeedback: null, lastWorkProjectId: null });
  vi.setSystemTime(Date.now() + 60_000);
  await s.setFocusTarget('paper');
  expect.soft(store.getState().resumePrompt).toMatchObject({ projectId: paper.id, reason: 'switch' });
  s.resolveResumePrompt(false);
  await s.startFocus('paper');
  expect(store.getState().timer.taskAtStart?.projectId).toBe(dev.id);
  expect(store.getState().resumePrompt).toBeNull();
});

it('明确传入已归档、已完成或已删除的任务，正在运行的另一轮完全保留', async () => {
  const s = store.getState();
  const [paper, dev] = s.projects;
  const task = s.tasks[0];
  const active = { ...task, id: 'dev', projectId: dev.id };
  const done = { ...active, id: 'done', done: true, boardStatus: 'done' as const };
  store.setState({ projects: [{ ...paper, status: 'done' }, dev], tasks: [task, active, done] });
  await s.startFocus(active.id, 'stopwatch');
  const running = await timerService().get();
  vi.setSystemTime(Date.now() + 2 * 60_000);
  for (const id of [task.id, done.id, 'removed']) {
    await s.startFocus(id, 'pomodoro');
    expect.soft(await timerService().get()).toEqual(running);
    expect.soft(store.getState().focusSessions).toHaveLength(0);
  }
  await s.finishFocusSession();
  expect(store.getState().focusSessions).toMatchObject([{ taskId: active.id, projectId: dev.id, durationMinutes: 2 }]);
});

it('归档前开始的轮次正常结算，另一窗口迟到的暂停不会重新启动归档任务', async () => {
  const s = store.getState();
  const svc = timerService();
  await s.startFocus('paper', 'stopwatch');
  const running = await svc.get();
  await s.updateProject(s.projects[0].id, { status: 'done' });
  vi.setSystemTime(Date.now() + 120_000);
  await s.finishFocusSession();
  // 模拟读取共享状态与提交暂停之间，原来的一轮已被结束。
  const read = vi.spyOn(svc, 'get').mockResolvedValueOnce(running);
  try {
    await s.toggleFocusRunning('paper');
  } finally {
    read.mockRestore();
  }
  expect((await svc.get()).running).toBe(false);
  expect(store.getState().focusSessions).toMatchObject([{ taskId: 'paper', projectId: s.projects[0].id, durationMinutes: 2 }]);
});
