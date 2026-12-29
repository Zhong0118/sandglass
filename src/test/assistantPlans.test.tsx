import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { applyDraft, dayFacts, draftPlan, planIntent, planPrompt, suggestedDate, type PlanInput } from '../assistant/plan';
import { useAssistant } from '../assistant/state';
import { normalizeActivity } from '../domain/activity';
import { shiftIso, todayIso } from '../utils/date';
import { clearSessionState, setSessionState } from '../hooks/useSessionState';
import { GanttView } from '../views/calendar/GanttView';
import { Planning } from '../components/assistant/Planning';
import { DraftBar, DraftShift } from '../components/DraftMark';
import { useMarks } from '../assistant/marks';
import { runModel } from '../platform/assistantModel';

vi.mock('../platform/assistantModel', () => ({ runModel: vi.fn() }));
const get = store.getState;
const initial = get();
const assistant = useAssistant.getState();
const seed = createSeedSnapshot();
const day = todayIso();
const project: PlanInput = { day, kind: 'project', goal: '春季试映', deadline: shiftIso(day, 15) };
const task = { ...seed.tasks[0], title: '剪接片头', done: false, projectId: null, subtasks: [] };
const review = { date: day, winNote: '有初稿', blockerNote: '', nextStepNote: '', mood: 4, emotions: ['放松'], updatedAt: 1 };
const steps = draftPlan({ ...project, kind: 'steps', task }, '', '{"steps":["复核字幕","试看"]}');

beforeEach(() => {
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  store.setState({ ...seed, phase: 'ready', tasks: [task], dailyReviews: [review] });
});
afterEach(async () => {
  cleanup();
  await get().flushPersist(true);
  store.setState(initial, true);
  useAssistant.setState(assistant, true);
  vi.restoreAllMocks();
});

it('项目草案只取阶段，不落交付、任务，支持增补、拒绝重复项目', () => {
  const before = get();
  const draft = draftPlan(project, '');
  draft.rows.forEach(r => { r.selected = r.kind === 'phase'; });
  const partial = applyDraft(before, draft);
  const created = partial.projects![0];
  expect(created.milestones).toHaveLength(3);
  expect(created.deliverables).toHaveLength(0);
  expect(partial.tasks).toBeUndefined();
  expect(created.milestones[2].date).toBe(project.deadline);
  const data = { ...before, ...partial };
  expect(() => applyDraft(data, draft)).toThrow(/已存在/);
  const more = draftPlan({ ...project, project: created }, '',
    '{"phases":[{"title":"试映","deliverable":"观众问卷","criteria":"收到两份反馈","tasks":["发邀请"]}]}');
  const patch = applyDraft(data, more);
  const p = patch.projects![0];
  expect(p.milestones).toHaveLength(4);
  expect(p.deliverables[0].criteria[0].title).toBe('收到两份反馈');
  expect(patch.tasks!.at(-1)?.milestoneId).toBe(p.milestones[3].id);
  expect(() => applyDraft({ ...data, ...patch }, more)).toThrow(/变化/);
});

it('阶段被排除时不会创建其下属条目，手动日期越界需纠正', () => {
  const draft = draftPlan(project, '');
  draft.rows[0].selected = false;
  const p = applyDraft(get(), draft).projects![0];
  expect(p.deliverables).toHaveLength(2);
  expect(p.milestones).toHaveLength(2);
  draft.rows[0].selected = true;
  draft.rows[0].date = '2099-01-01';
  expect(() => applyDraft(get(), draft)).toThrow(/日期/);
});

it('拒绝非草案数据、额外写指令和错误数据类型，发送仅限选中资料', () => {
  const input: PlanInput = { ...project, kind: 'steps', task: { ...task, title: '片头 /Users/me/private', notes: 'private note' } };
  for (const value of ['已经保存', '{"steps":[]}', '{"steps":["核对"],"delete":"all"}', '{"steps":[{}]}']) {
    expect(() => draftPlan(input, '', value)).toThrow();
  }
  expect(planPrompt(input, '未授权的事实')).not.toMatch(/private|未授权/);
});

it('复盘只追加，保留心情；明日待办和一次提醒独立选择并记入历史', async () => {
  const draft = draftPlan({ ...project, kind: 'review', review }, '完成试映');
  const partial = applyDraft(get(), draft);
  expect(partial.tasks).toBeUndefined();
  expect(partial.dueItems).toBeUndefined();
  expect(partial.dailyReviews![0]).toMatchObject({ winNote: '有初稿\n完成试映', mood: 4, emotions: ['放松'] });
  draft.rows.at(-1)!.selected = true;
  const undo = await get().saveAssistantPlan(s => applyDraft(s, draft));
  expect(get().dueItems[0]).toMatchObject({ cycle: 'none', dueDate: shiftIso(day, 1) });
  expect(normalizeActivity(get().activity).some(a => a.agent === '流沙助理' && a.object === 'due')).toBe(true);
  await undo();
  expect(get().dueItems).toEqual(seed.dueItems);
  expect(get().dailyReviews).toEqual([review]);
});

it('提交时复核、同一草案只写一次；撤销保留无关任务', async () => {
  const apply = () => get().saveAssistantPlan(s => applyDraft(s, steps));
  const [first, duplicate] = await Promise.allSettled([apply(), apply()]);
  expect(first.status).toBe('fulfilled');
  expect(duplicate.status).toBe('rejected');
  expect(get().tasks[0].subtasks).toHaveLength(2);
  expect(get().activity[0].agent).toBe('流沙助理');
  store.setState({ tasks: [...get().tasks, seed.tasks[1]] });
  if (first.status !== 'fulfilled') throw first.reason;
  await first.value();
  await expect(first.value()).rejects.toThrow(/已经撤销/);
  expect(get().tasks).toEqual([task, seed.tasks[1]]);
});

it('任务被手动编辑后拒绝覆盖和撤销，停用后不能提交', async () => {
  const apply = () => get().saveAssistantPlan(s => applyDraft(s, steps));
  useAssistant.getState().update({ mode: 'off' });
  await expect(apply()).rejects.toThrow(/关闭/);
  useAssistant.getState().update({ mode: 'local' });
  const undo = await apply();
  store.setState({ tasks: [{ ...get().tasks[0], title: '手动' }] });
  await expect(undo()).rejects.toThrow(/变化/);
  await expect(apply()).rejects.toThrow(/变化/);
  expect(get().tasks[0].title).toBe('手动');
});

it('失败时工作台与待写入历程一起恢复，重试不会重复', async () => {
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('模拟磁盘故障'));
  await expect(get().saveAssistantPlan(s => applyDraft(s, steps))).rejects.toThrow(/磁盘/);
  expect(get().tasks).toEqual([task]);
  expect(get().pendingActivity).toHaveLength(0);
  await get().saveAssistantPlan(s => applyDraft(s, steps));
  expect(get().tasks[0].subtasks).toHaveLength(2);
});

it('指令识别与相对日期不影响普通问答', () => {
  expect(planIntent('我有哪些项目')).toBeUndefined();
  expect(planIntent('帮我创建一个项目')).toBe('project');
  expect(planIntent('帮我顺延三天')).toBe('schedule');
  expect(planIntent('CRM 往后挪两天，上线日别动')).toBe('schedule');
  expect(planIntent('CRM 能往后挪两天吗？')).toBeUndefined();
  expect(suggestedDate('实验改到周五', day, '2026-12-28')).toBe('2027-01-01');
  expect(suggestedDate('顺延三天', '2026-12-31')).toBe('2027-01-03');
  expect(suggestedDate('顺延2天', '2026-12-31')).toBe('2027-01-02');
});

it('显式命令优先，否定延期不会触发改期', () => {
  expect(planIntent('/拆解 验收清单，别把它延期')).toBe('steps');
  expect(planIntent('/复盘 帮我分析延期原因')).toBe('review');
  expect(planIntent('/计划 帮我把任务推迟一天')).toBe('project');
  expect(planIntent('帮我拆解验收清单，不要把它顺延')).toBe('steps');
  expect(planIntent('请不要把网站延期')).toBeUndefined();
  expect(planIntent('帮我把论文顺延，官网不要延期')).toBe('schedule');
});

it('复盘的预览、实际生成均限定在所选项目，其他项目的任务、交付和专注不出现在请求里', async () => {
  const config = { ...assistant.prefs.config, endpoint: 'https://example.org', model: 'mock' };
  useAssistant.getState().update({ mode: 'model', config });
  const projects = seed.projects.slice(0, 2).map((p, i) => ({
    ...p, title: '项目' + i,
    deliverables: [{ ...seed.projects[0].deliverables[0], title: '成果' + i, milestoneId: p.milestones[0].id,
      statusHistory: [{ date: day, status: 'delivered' as const }] }],
  }));
  const tasks = projects.map((p, i) => ({ ...task, id: 't' + i, projectId: p.id, milestoneId: p.milestones[0].id,
    title: '任务' + i, done: true, completedAt: Date.now() }));
  const focusSessions = tasks.map((t, i) => ({ ...seed.focusSessions[0], projectId: t.projectId,
    taskId: t.id, endedAt: Date.now(), durationMinutes: 10 + i * 20 }));
  store.setState({ projects, tasks, focusSessions });
  const scope = { projects: [projects[0].id], notes: [] };
  vi.mocked(runModel).mockResolvedValueOnce({ text: '{"winNote":"已完成"}', tokens: 1 });
  render(<Planning config={config} scope={scope} initial="review" text="/复盘" back={vi.fn()}/>);
  const preview = document.querySelector('pre')!.textContent!;
  fireEvent.click(screen.getByRole('button', { name: '生成草案' }));
  await waitFor(() => expect(runModel).toHaveBeenCalled());
  expect(vi.mocked(runModel).mock.calls.at(-1)![1]).toBe(preview);
  expect(preview).toContain('专注 10 分钟');
  expect(preview).toContain('任务0');
  expect(preview).toContain('成果0');
  expect(preview).not.toMatch(/任务1|成果1/);
  expect(dayFacts(get(), day, { ...scope, phaseId: 'removed' })).toBe('');
  expect(dayFacts(get(), day, { ...scope, taskId: tasks[1].id })).toBe('');
  expect(dayFacts(get(), day, { projects: [], notes: [], overview: false })).toBe('');
  expect(dayFacts(get(), day, { projects: [], notes: ['note'] })).toBe('');
  expect(dayFacts(get(), day, { projects: [], notes: [] }, '只看项目0')).not.toMatch(/任务1|成果1/);
  expect(dayFacts(get(), day, { projects: [], notes: [] }, '只看已删除的项目')).toBe('');
  expect(dayFacts(get(), day, { projects: [], notes: [], taskId: tasks[0].id })).toBe('');
  expect(dayFacts(get(), day, { ...scope, taskId: tasks[0].id })).toBe('完成了「任务0」，专注 10 分钟');
  const similar = projects.map((p, i) => ({ ...p, title: i ? '官网改版' : '官网' }));
  expect(dayFacts({ ...get(), projects: similar }, day, { projects: [], notes: [] }, '官网改版'))
    .toBe('完成了「任务1」，专注 30 分钟，交付了「成果1」');
});

it('原独立任务已归入其他项目时不自动沿用任务及步骤', () => {
  const config = { ...assistant.prefs.config, endpoint: 'https://example.org', model: 'mock' };
  useAssistant.getState().update({ mode: 'model', config });
  store.setState({ tasks: [{ ...task, projectId: seed.projects[1].id }] });
  const scope = { projects: [], taskId: task.id, notes: [] };
  render(<Planning config={config} scope={scope} initial="steps" text="/拆解" back={vi.fn()}/>);
  expect(document.querySelector('pre')!.textContent).not.toContain(task.title);
  expect(screen.getByRole('button', { name: '生成草案' })).toBeDisabled();
});

it('拆解面板打开期间任务转入项目，发送预览不会沿用新项目内容', () => {
  const config = { ...assistant.prefs.config, endpoint: 'https://example.org', model: 'mock' };
  useAssistant.getState().update({ mode: 'model', config });
  const scope = { projects: [], taskId: task.id, notes: [] };
  render(<Planning config={config} scope={scope} initial="steps" text="/拆解" back={vi.fn()}/>);
  expect(document.querySelector('pre')!.textContent).toContain(task.title);
  act(() => store.setState({ tasks: [{ ...task, title: '新项目任务', projectId: seed.projects[1].id }] }));
  expect(document.querySelector('pre')!.textContent).not.toContain('新项目任务');
  expect(screen.getByRole('button', { name: '生成草案' })).toBeDisabled();
});

it('调排期标在页面行上，按联动规则计算，跳过点名不动的项目，应用记来源且可撤销', async () => {
  const [a, b] = seed.projects;
  const phase = { ...a.milestones[0], id: 'now', title: '定稿', done: false, startDate: '2099-01-04', date: '2099-01-08' };
  const projects = [
    { ...a, status: 'active' as const, title: '品牌', scheduleLinks: [{ projectId: b.id }], startDate: '2099-01-04', deadline: '2099-01-08', milestones: [phase] },
    { ...b, status: 'active' as const, title: '官网', startDate: '2099-01-09', deadline: '2099-01-13', milestones: [] },
  ];
  store.setState({ projects, tasks: [{ ...task, projectId: a.id, milestoneId: phase.id, scheduledDate: null, dueDate: '2099-01-06' }] });
  render(<Planning scope={{ projects: [a.id], notes: [] }} initial="schedule" text="品牌往后挪两天，官网项目不动" back={vi.fn()} onFold={vi.fn()}/>);
  await screen.findByText('「品牌」往后 2 天，到 01/10');
  const dates = () => useMarks.getState().dates!;
  expect(dates().get(`project:${a.id}`)).toMatchObject({ from: '2099-01-08', to: '2099-01-10', on: true });
  expect(dates().get('phase:now')).toMatchObject({ to: '2099-01-10', on: true });
  expect(dates().get(`task:${task.id}`)).toMatchObject({ to: '2099-01-08', on: true });
  expect(dates().get(`project:${b.id}`)).toMatchObject({ on: false });
  // 页面行和清单是同一份草案，在哪边勾掉都一样。
  act(() => dates().get(`task:${task.id}`)!.toggle!());
  expect(screen.getByRole('checkbox', { name: '改期 ' + task.title })).toHaveAttribute('aria-checked', 'false');
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '应用 2 项' })));
  expect(get().projects.map(p => p.deadline)).toEqual(['2099-01-10', '2099-01-13']);
  expect(get().projects[0].milestones[0].date).toBe('2099-01-10');
  expect(get().tasks[0].dueDate).toBe('2099-01-06');
  expect(get().activity[0].agent).toBe('流沙助理');
  expect(useMarks.getState().dates).toBeUndefined();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '撤销本次' })));
  expect(get().projects[0].deadline).toBe('2099-01-08');
});

it('没有未完成阶段时，截止日别动不能退回改整个项目', () => {
  const [a] = seed.projects;
  store.setState({ tasks: [], projects: [{ ...a, status: 'active', title: '品牌', deadline: '2099-01-08', milestones: [] }] });
  render(<Planning scope={{ projects: [a.id], notes: [] }} initial="schedule" text="品牌往后挪两天，截止日别动" back={vi.fn()}/>);
  expect(useMarks.getState().dates).toBeUndefined();
  expect(screen.getByRole('button', { name: '预览联动排期' })).toBeDisabled();
  expect(document.body).toHaveTextContent('没有未完成的阶段');
});

it('项目联动重新勾选任务不挪已过去的排期，两个项目的改动可以一起撤销', async () => {
  const [a, b] = seed.projects;
  const projects = [
    { ...a, status: 'active' as const, title: '品牌', scheduleLinks: [{ projectId: b.id }], deadline: '2099-01-08', milestones: [] },
    { ...b, status: 'active' as const, title: '官网', startDate: '2099-01-09', deadline: '2099-01-13', milestones: [] },
  ];
  const past = shiftIso(day, -1);
  store.setState({ projects, tasks: [{ ...task, projectId: b.id, scheduledDate: past, dueDate: '2099-01-12' }] });
  render(<Planning scope={{ projects: [a.id], notes: [] }} initial="schedule" text="品牌往后挪两天" back={vi.fn()}/>);
  const pick = screen.getByRole('checkbox', { name: '改期 ' + task.title });
  fireEvent.click(pick);
  fireEvent.click(pick);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '应用 3 项' })));
  expect(get().projects.map(p => p.deadline)).toEqual(['2099-01-10', '2099-01-15']);
  expect(get().tasks[0]).toMatchObject({ scheduledDate: past, dueDate: '2099-01-14' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '撤销本次' })));
  expect(get().projects.map(p => p.deadline)).toEqual(['2099-01-08', '2099-01-13']);
  expect(get().tasks[0]).toMatchObject({ scheduledDate: past, dueDate: '2099-01-12' });
});

it('只改任务截止日不标移动时间块，联动的仅排期任务也能看见和排除', async () => {
  const [a] = seed.projects;
  const root = { ...task, projectId: a.id, scheduledDate: '2099-01-04', dueDate: '2099-01-05' };
  const next = { ...root, title: '配音', id: 'next', scheduledDate: '2099-01-06', dueDate: null,
    waitingOn: { kind: 'task' as const, projectId: a.id, id: root.id }, waitingFor: root.title };
  store.setState({ projects: [{ ...a, status: 'active' }], tasks: [root, next] });
  render(<><Planning scope={{ projects: [a.id], notes: [] }} initial="schedule" text="剪接片头联动往后挪两天" back={vi.fn()}/>
    <DraftShift mark={`task:${root.id}`} planned/><DraftShift mark="task:next" planned/></>);
  expect(screen.getByRole('checkbox', { name: '改期 配音' })).toBeChecked();
  expect(screen.getByText('+2 天')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: '改期 配音' }));
  expect(screen.queryByText('+2 天')).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '应用 1 项' })));
  expect(get().tasks[0]).toMatchObject({ scheduledDate: '2099-01-04', dueDate: '2099-01-07' });
  expect(get().tasks[1].scheduledDate).toBe('2099-01-06');
});

it.each([undefined, '制作'])('说了上线日别动时只挪当前阶段，后面的阶段保持原期并提示重叠（引用阶段 %s）', async phaseId => {
  const [a, b] = seed.projects;
  const phase = (id: string, startDate: string, date: string) => ({ ...a.milestones[0], id, title: id, done: false, startDate, date });
  store.setState({ tasks: [], projects: [{ ...a, status: 'active', title: '品牌', startDate: '2099-01-01', deadline: '2099-01-08',
    milestones: [{ ...phase('制作', '2099-01-01', '2099-01-04'), scheduleLinks: [{ projectId: b.id, milestoneId: '发布' }] },
      phase('上线', '2099-01-05', '2099-01-08')] },
    { ...b, status: 'active', deadline: '2099-02-01', milestones: [phase('发布', '2099-01-05', '2099-01-10')] }] });
  render(<Planning scope={{ projects: [a.id], phaseId, notes: [] }} initial="schedule" text="品牌往后挪两天，上线日别动" back={vi.fn()} onFold={vi.fn()}/>);
  await screen.findByText('「制作」往后 2 天，到 01/06');
  expect(screen.getByRole('alert')).toHaveTextContent('「上线」仍按原期，会和前面重叠');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '应用 1 项' })));
  expect(get().projects[0]).toMatchObject({ deadline: '2099-01-08', milestones: [{ date: '2099-01-06' }, { startDate: '2099-01-05', date: '2099-01-08' }] });
});

it('甘特左侧的项目改期标签和进度条使用相同的百分比坐标', ({ onTestFinished }) => {
  useMarks.setState({ dates: new Map([['project:p', { from: '2099-01-05', to: '2099-01-07', on: true }]]) });
  onTestFinished(() => { useMarks.setState({ dates: undefined }); });
  render(<DraftBar below mark="project:p" name="品牌" start="2099-01-01" place={() => ({ leftPct: 12, widthPct: 15 })}/>);
  expect(screen.getByText('01/07').closest('.sg-draft')?.parentElement).toHaveStyle({ left: '12%' });
});

it('正在看时间轴时草案就画在甘特上，折叠的项目临时展开，勾选和清单同一份', async () => {
  const [a, b] = seed.projects;
  const phase = { ...a.milestones[0], id: 'now', title: '定稿', done: false, startDate: day, date: shiftIso(day, 4) };
  store.setState({ view: 'calendar', tasks: [], projects: [
    { ...a, status: 'active', title: '品牌', startDate: day, deadline: shiftIso(day, 4), milestones: [phase], deliverables: [] },
    { ...b, status: 'active', title: '官网', milestones: [], deliverables: [] },
  ] });
  setSessionState('calendar.expanded', { [a.id]: false });
  render(<><GanttView tabs={null}/><Planning scope={{ projects: [a.id], notes: [] }} initial="schedule" text="品牌往后挪两天" back={vi.fn()} onFold={vi.fn()} fold/></>);
  const chart = within(screen.getByRole('region', { name: '项目时间轴' }));
  const box = await chart.findByRole('checkbox', { name: '改期 定稿' });
  expect(get().view).toBe('calendar');
  expect(screen.getByRole('button', { name: '在项目里看' })).toBeVisible();
  fireEvent.click(box);
  expect(useMarks.getState().dates!.get('phase:now')).toMatchObject({ on: false });
  expect(chart.getByRole('checkbox', { name: '改期 定稿' })).toHaveAttribute('aria-checked', 'false');
  expect(get().projects[0].milestones[0].date).toBe(shiftIso(day, 4));
  clearSessionState();
});

it('撤销新项目时保存失败保留完整记录，仍可重试', async () => {
  const plan = draftPlan(project, '');
  const undo = await get().saveAssistantPlan(s => applyDraft(s, plan));
  const { projects, tasks } = get();
  expect(get().activity.filter(r => r.agent === '流沙助理').map(r => r.object)).toEqual(
    expect.arrayContaining(['project', 'phase', 'delivery', 'task']));
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('模拟磁盘故障'));
  await expect(undo()).rejects.toThrow(/磁盘/);
  expect(get().projects.map(p => p.id)).toEqual(projects.map(p => p.id));
  expect(get().tasks.map(t => t.id)).toEqual(tasks.map(t => t.id));
  await undo();
  expect(get().projects).toEqual(seed.projects);
});

it('模型只生成候选，手改和取消勾选后才写入', async () => {
  const config = { endpoint: 'https://example.org', model: 'mock', protocol: 'chat' as const };
  useAssistant.getState().update({ mode: 'model', config });
  vi.mocked(runModel).mockResolvedValue({ text: '{"steps":["复核字幕","试看"]}', tokens: 12 });
  render(<Planning config={config} scope={{ projects: [], notes: [], taskId: task.id }} initial="steps" text="拆解" back={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button', { name: '生成草案' }));
  const fields = await screen.findAllByLabelText('子步骤内容');
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  fireEvent.change(fields[0], { target: { value: '校对时间轴' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /试看/ }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '确认应用 1 项' })));
  expect(get().tasks[0].subtasks.map(t => t.title)).toEqual(['校对时间轴']);
});

it('按阶段增补计划只预览该阶段，确认时仍保留未授权的原阶段和交付物', async () => {
  const config = { endpoint: 'https://example.org', model: 'mock', protocol: 'chat' as const };
  const base = seed.projects[0];
  const first = { ...base.milestones[0], id: 'first', title: '已选阶段' };
  const second = { ...first, id: 'second', title: '其他阶段' };
  const existing = { ...base.deliverables[0], milestoneId: second.id, title: '其他交付' };
  const current = { ...base, status: 'active' as const, startDate: day, deadline: shiftIso(day, 21),
    milestones: [first, second], deliverables: [existing] };
  store.setState({ projects: [current] });
  useAssistant.getState().update({ mode: 'model', config });
  vi.mocked(runModel).mockResolvedValueOnce({ text: '{"phases":[{"title":"增补","deliverable":"样片","criteria":"音画同步","tasks":[]}]}', tokens: 8 });
  const scope = { projects: [current.id], phaseId: first.id, notes: [] };
  render(<Planning config={config} scope={scope} initial="project" text="/计划" back={vi.fn()}/>);
  const preview = document.querySelector('pre')!.textContent!;
  expect(preview).toContain(first.title);
  expect(preview).not.toMatch(/其他阶段|其他交付/);
  fireEvent.click(screen.getByRole('button', { name: '生成草案' }));
  const confirm = await screen.findByRole('button', { name: '确认应用 2 项' });
  expect(vi.mocked(runModel).mock.calls.at(-1)![1]).toBe(preview);
  await act(async () => fireEvent.click(confirm));
  expect(get().projects[0].milestones.map(m => m.title)).toEqual([first.title, second.title, '增补']);
  expect(get().projects[0].deliverables.map(d => d.title)).toEqual([existing.title, '样片']);
});

it('移除最后一个引用后调排期不自动选中首个项目', () => {
  render(<Planning scope={{ projects: [], notes: [], overview: false }} initial="schedule" text="/排期" back={vi.fn()}/>);
  expect(screen.getByRole('button', { name: '预览联动排期' })).toBeDisabled();
  expect(screen.getByLabelText('规划项目')).not.toHaveTextContent(seed.projects[0].title);
});

it('草案生成后手改过截止日，首次确认只刷新这份预览', async () => {
  const project = { ...seed.projects[0], title: '官网', status: 'active' as const,
    startDate: '2099-01-01', deadline: '2099-01-08', milestones: [], scheduleLinks: [] };
  store.setState({ projects: [project], tasks: [] });
  render(<Planning scope={{ projects: [project.id], notes: [] }} initial="schedule" text="官网往后挪两天" back={vi.fn()}/>);
  await screen.findByText('「官网」往后 2 天，到 01/10');
  act(() => store.setState({ projects: [{ ...project, deadline: '2099-01-09' }] }));
  fireEvent.click(screen.getByRole('button', { name: '应用 1 项' }));
  await screen.findByText(/数据有变化/);
  expect(get().projects[0].deadline).toBe('2099-01-09');
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  expect(screen.getByText('「官网」往后 1 天，到 01/10')).toBeInTheDocument();
});
