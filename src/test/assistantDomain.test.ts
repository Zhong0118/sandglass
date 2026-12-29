import { expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { answerLocally, type AssistantQuery } from '../domain/assistant';
import { buildTask } from '../domain/taskPatch';
import type { Deliverable, Project, SandglassSnapshot, Task } from '../domain/types';

const now = new Date(2026, 11, 28, 14);
const at = +now - 1000;
const today = '2026-12-28';
const seed = createSeedSnapshot(now);
const phase = { id: 'm', title: '文案', startDate: today, date: '2026-12-31', done: false, goal: '确认卖点', summary: '' };
function project(id: string, title: string, patch: Partial<Project> = {}): Project {
  return { ...seed.projects[0], id, title, status: 'active', startDate: today, deadline: '2027-01-02',
    description: '', updatedAt: at, pinned: false, blockedReason: '', deliverables: [], attentionPause: undefined,
    resumeNote: '', resumeTaskId: null, resumeNoteId: null, resumeDeliverableId: null, milestones: [{ ...phase }], ...patch };
}
const task = (id: string, patch: Partial<Task> = {}) => ({
  ...buildTask({ title: id, projectId: 'web', milestoneId: 'm', scheduledDate: today }, id, at), ...patch,
});
const card: Deliverable = { id: 'd', title: '样张', status: 'review', targetDate: today, updatedAt: at,
  milestoneId: 'm', outcomeNote: '二稿需要换图', criteria: [], materialRefs: [], statusHistory: [] };
const session = { id: 's', projectId: 'web', taskId: 'a', taskTitle: '历史快照', mode: 'pomodoro' as const,
  durationMinutes: 25, startedAt: at - 1500000, endedAt: at, distractions: 42, distractionReasons: ['敏感分心'] };
const note = { id: 'n', title: '会后', template: 'meeting' as const, projectId: 'web', content: '导师决定先等印厂',
  refs: [{ kind: 'task' as const, id: 'a' }], updatedAt: at, createdAt: at };
function fixture(): SandglassSnapshot {
  return { ...seed, projects: [project('web', '官网更新'), project('paper', '论文投稿')], tasks: [],
    notes: [], focusSessions: [], dailyReviews: [], activity: [] };
}
const ask = (data: SandglassSnapshot, question: string, options: Partial<AssistantQuery> = {}) =>
  answerLocally(data, { now, question, ...options });

it('盘点只统计授权项目，空授权不能退回全部，也不能由任务或阶段扩大范围', () => {
  const data = fixture();
  const all = ask(data, '我有哪些项目？');
  expect(all.text).toContain('2 个项目');
  expect(all.sources.map(s => s.id)).toEqual(['web', 'paper']);
  expect(ask(data, '我有几个项目', { projectIds: [] }).sources).toEqual([]);
  const limited = ask(data, '盘点项目', { projectIds: ['web'] });
  expect(limited.text).toContain('1 个项目');
  expect(JSON.stringify(limited)).not.toMatch(/论文|paper/);
  data.tasks.push(task('私密任务', { projectId: 'paper' }));
  expect(ask(data, '怎么排', { projectIds: ['web'], taskId: '私密任务' }).sources).toEqual([]);
  expect(ask(data, '怎么排', { phaseId: 'm' }).text).toMatch(/哪个|选择|指明/);
});

it('追问七天内的阶段，区分等待、返工、验收、周期、未估时、已收尾及未拆任务', () => {
  const data = fixture();
  data.projects[0].deliverables = [card, { ...card, id: 'r', status: 'rework' }];
  data.projects[0].milestones.push({ ...phase, id: 'past', title: '旧阶段', date: '2026-12-27' },
    { ...phase, id: 'next', startDate: '2027-01-04', title: '下周', date: '2027-01-09' },
    { ...phase, id: 'done', title: '已收尾', done: true });
  data.tasks = [task('等样张', { waitingFor: '校对', estimatedMinutes: 45, estimateSource: undefined }),
    task('每日', { recurrence: 'daily', estimatedMinutes: 20, estimateSource: 'manual', scheduledDate: null })];
  const inventory = ask(data, '我有哪些项目');
  const phases = ask(data, '哪些阶段比较空？', { previous: inventory.sources });
  expect(phases.sources.map(s => [s.projectId, s.id])).toEqual([['web', 'm'], ['paper', 'm']]);
  for (const item of ['2027-01-03', '等待', '返工', '待验收', '周期', '估时', '20 分钟', '未排', '未拆']) expect(phases.text).toContain(item);
  expect(phases.text).not.toMatch(/65 分钟|旧阶段|已收尾|下周/);
  expect(ask(data, '这个项目怎么排', { previous: phases.sources }).text).toMatch(/哪个|选择|指明/);
  const plan = ask(data, '官网怎么排，截止日不动，只加两项', { previous: phases.sources });
  expect(plan.text).toMatch(/确认卖点|样张/);
  expect(plan.constraints).toEqual(expect.arrayContaining(['截止日不动', '只加两项']));
  expect(plan.sources.every(s => s.projectId === 'web')).toBe(true);
  data.projects[0].deadline = '2027-01-08';
  const again = ask(data, '这个项目怎么排', { previous: plan.sources, constraints: plan.constraints });
  expect(again.text).toContain('2027-01-08');
  expect(again.constraints).toEqual(plan.constraints);
  expect(ask(data, '取消限制', { constraints: plan.constraints }).constraints).toEqual([]);
});

it('按上一轮的序号重读改名后的原记录，撤权或删除后不替换成另一项', () => {
  const data = fixture();
  data.tasks = [task('a', { isFocus: true }), task('b')];
  const previous = ask(data, '只有半小时，能做什么').sources;
  expect(previous[0]).toMatchObject({ id: 'a', focus: true });
  data.tasks.reverse();
  Object.assign(data.tasks[1], { title: '新标题', waitingFor: '等校对' });
  previous[0].label = '旧名字';
  const answer = ask(data, '第一项呢', { previous });
  expect(answer.text).toMatch(/新标题.*等/s);
  expect(JSON.stringify(answer)).not.toContain('旧名字');
  expect(answer.sources.some(s => s.focus)).toBe(false);
  expect(ask(data, '第一项呢', { previous, projectIds: ['paper'] }).sources).toEqual([]);
  data.tasks.pop();
  expect(ask(data, '第一个怎么做', { previous }).sources).toEqual([]);
});

it('排除暂停、等待、已归档、阻塞、未到时间和已完成，按估时和截止推荐，实时跟进变化', () => {
  const data = fixture();
  data.projects.push(project('stopped', '停滞', { status: 'blocked' }), project('old', '已归档', { status: 'done' }));
  data.projects[1].attentionPause = { reason: '等通知', reviewDate: today };
  data.projects[0].resumeTaskId = 'long';
  data.projects[0].resumeNote = '从第二段接着写';
  data.tasks = [task('done', { done: true }), task('停滞', { projectId: 'stopped' }), task('归档', { projectId: 'old' }),
    task('暂停', { projectId: 'paper' }), task('等待', { waitingFor: '回复' }),
    task('依赖', { waitingOn: { kind: 'task', projectId: 'paper', id: '暂停' } }),
    task('未来', { scheduledDate: '2026-12-29', isFocus: true }),
    task('long', { estimatedMinutes: 45, estimateSource: 'manual', isFocus: true }),
    task('short', { estimatedMinutes: 10, estimateSource: 'manual', dueDate: today }),
    task('unknown', { estimateSource: undefined, estimatedMinutes: 45 })];
  const before = structuredClone(data);
  const result = ask(data, '我现在只有 30 分钟，能做什么');
  expect(result.sources.filter(s => s.focus).map(s => s.id)).toEqual(['short', 'long', 'unknown']);
  for (const item of ['今天截止', '45 分钟', '从第二段接着写', '15 分钟']) expect(result.text).toContain(item);
  expect(result.text).toMatch(/未估时|缺估时/);
  expect(data).toEqual(before);
  data.tasks[8].waitingFor = '审批';
  expect(ask(data, '30分钟').sources.some(s => s.id === 'short')).toBe(false);
  data.projects[0].status = 'blocked';
  const none = ask(data, '30分钟');
  expect(none.sources.some(s => s.focus)).toBe(false);
  expect(none.text).toMatch(/阻塞|暂缓/);
});

it('跨项目时间块取并集，前方有日程时仅用连续空档，缩小授权后不推断全局', () => {
  const data = fixture();
  data.tasks = [task('a', { estimatedMinutes: 30, estimateSource: 'manual' }),
    task('b', { projectId: 'paper', scheduledStart: '14:15', scheduledEnd: '15:00' }),
    task('c', { projectId: 'paper', scheduledStart: '14:45', scheduledEnd: '15:15' })];
  const gaps = ask(data, '今天 14:00–16:00 有空吗？');
  expect(gaps.text).toMatch(/60 分钟.*最长.*45 分钟/s);
  expect(gaps.text).toContain('15:15');
  const options = ask(data, '我只有30分钟');
  expect(options.text).toContain('15 分钟');
  expect(options.sources.filter(s => s.focus).map(s => s.id)).toEqual(['a']);
  const limited = ask(data, '只有30分钟', { projectIds: ['web'] });
  expect(limited.text).not.toContain('14:15');
  expect(limited.text).toMatch(/未核实|未核对/);
});

it('开工最多关注三个项目，不能把记录空白推断成本人停工', () => {
  const data = fixture();
  data.projects.push(project('x', '实验', { updatedAt: at - 6 * 86400000 }), project('y', '海报'));
  data.projects[1].status = 'blocked';
  data.projects[1].blockedReason = '等回复';
  data.tasks = [task('a', { isFocus: true }), task('b', { projectId: 'web' })];
  const answer = ask(data, '开工，今天重点关注什么');
  expect(new Set(answer.sources.map(s => s.projectId)).size).toBeLessThanOrEqual(3);
  expect(answer.sources.find(s => s.focus)?.id).toBe('a');
  expect(answer.text).toContain('等回复');
  expect(answer.text).toMatch(/6 天.*记录/);
  expect(answer.text).not.toContain('没动');
});

it('收工分开呈现实际完成、当日专注、交付版本、选中笔记和明天的第一步', () => {
  const data = fixture();
  data.tasks = [task('a', { done: true, completedAt: at }), task('只有计划', { scheduledDate: today }),
    task('明天的事', { scheduledDate: '2026-12-29', dueDate: '2026-12-29' })];
  data.focusSessions = [session];
  data.notes = [note];
  data.projects[0].deliverables = [{ ...card, status: 'delivered', records: [{ id: 'v1', confirmedAt: at,
    note: '确认', title: '样张第一版', notes: [{ id: 'secret', title: '敏感笔记' }], materials: [] }] }];
  const result = ask(data, '今天做了什么，收工吧', { noteIds: ['n'] });
  expect(result.sources.map(s => s.id)).toEqual(expect.arrayContaining(['a', 's', 'd', 'n', '明天的事']));
  expect(result.text).toMatch(/完成.*1 项/);
  expect(result.text).toMatch(/25 分钟/);
  expect(result.text).toMatch(/明天.*明天的事/);
  expect(JSON.stringify(result)).not.toMatch(/敏感|历史快照/);
  expect(ask(data, '收工').text).not.toContain('会后');
  expect(ask(fixture(), '收工').text).toMatch(/没有|暂无|不足/);
});

it('精确查单字和双字，重读关联笔记片段，过滤路径、跨项目依赖、历史材料、已撤权引用', () => {
  const data = fixture();
  data.tasks = [task('a', { waitingFor: '秘密上游', waitingOn: { kind: 'task', projectId: 'paper', id: 'hidden' } }),
    task('hidden', { title: '秘密上游', projectId: 'paper' })];
  data.notes = [{ ...note, content: '导师决定先等印厂。/Users/name/秘密路径\nC:\\秘密路径\\文档' },
    { ...note, id: 'other', title: '秘密笔记', projectId: 'paper' }];
  data.projects[0].deliverables = [card];
  data.projects[0].resumeNoteId = 'n';
  data.projects[0].localPaths = [{ id: 'dir', label: '秘密目录', path: '/Users/秘密路径', kind: 'folder' }];
  data.dailyReviews.push({ date: today, winNote: '导师秘密复盘', blockerNote: '', nextStepNote: '', updatedAt: at, mood: null, emotions: [] });
  const scope = { projectIds: ['web'], taskId: 'a', noteIds: ['n', 'other'] };
  const hit = ask(data, '查找「导」', scope);
  expect(hit.sources[0]).toMatchObject({ kind: 'note', id: 'n' });
  expect(hit.text).toContain('导师决定先等印厂');
  const previous = hit.sources;
  data.notes[0].content = '导师改为下周再看';
  expect(ask(data, '搜索导师', { ...scope, previous }).text).toContain('下周再看');
  const revoked = ask(data, '搜索导师', { ...scope, previous, noteIds: [] });
  expect(JSON.stringify(revoked)).not.toContain('导师改为');
  expect(revoked.sources).toEqual([]);
  expect(ask(data, '查二稿', { projectIds: ['web'] }).sources[0].kind).toBe('deliverable');
  for (const answer of [hit, revoked, ask(data, '第一项', { projectIds: ['web'], previous }),
    ask(data, '怎么排', scope), ask(data, '查秘密', scope)]) {
    expect(JSON.stringify(answer)).not.toMatch(/秘密|Users|paper|hidden/);
  }
});

it('先按当前对象判断等待原因，直接关联的中文短词优先，撤权后不能重新展开', () => {
  const data = fixture();
  data.tasks = [task('a', { waitingFor: '导师回复', deliverableId: 'd' })];
  data.notes = [{ ...note, id: 'newer', refs: [], content: '导师在开会', updatedAt: +now }, note];
  data.projects[0].deliverables = [card];
  const scope = { projectIds: ['web'], taskId: 'a', noteIds: ['newer', 'n'] };
  const hit = ask(data, '笔记里查导师', scope);
  expect(hit.sources[0]?.id).toBe('n');
  data.notes[1].content = '导师已回复';
  expect(ask(data, '第一项呢', { ...scope, previous: hit.sources }).text).toContain('导师已回复');
  expect(ask(data, '第一项呢', { ...scope, previous: hit.sources, noteIds: ['newer'] }).sources).toEqual([]);
  expect(ask(data, '为什么不能开始', scope).text).toContain('导师回复');
});

it('按返工事件和验收版本回答，不把上次确认当成当前状态', () => {
  const data = fixture();
  data.projects[0].deliverables = [{ ...card, status: 'rework', records: [{ ...note, title: '首版', note: '签字通过',
    confirmedAt: at - 86400000, notes: [{ id: 'private', title: '私密笔记' }], materials: [] }] }];
  data.activity = [{ id: 'change', at, projectId: 'web', phaseId: 'm', object: 'delivery', objectId: 'd',
    title: '原稿', action: 'reject', note: '封面色差过大', changes: [{ field: '关联材料', before: '私密材料', after: '私密路径' }] }];
  const answer = ask(data, '上次为什么返工？');
  expect(answer.text).toContain('封面色差过大');
  expect(answer.text).toContain(today);
  expect(answer.sources.map(s => s.id)).toEqual(['d']);
  expect(JSON.stringify(answer)).not.toContain('私密');
  const version = ask(data, '搜签字');
  expect(version.text).toMatch(/2026-12-27.*第 1 版.*签字通过/);
  expect(version.text).toContain('返工');
});

it('个人复盘仅在全局主动查历史时参与，项目中只看直接可见的阶段总结', () => {
  const data = fixture();
  data.projects[0].milestones[0].summary = '导师确认上线';
  data.dailyReviews = [{ date: today, winNote: '导师今天回复', blockerNote: '', nextStepNote: '',
    mood: 1, emotions: ['情绪'], updatedAt: at }];
  const found = ask(data, '导师');
  expect(found.sources.map(s => s.kind).sort()).toEqual(['phase', 'review']);
  expect(JSON.stringify(found)).not.toContain('情绪');
  const limited = ask(data, '查导师', { projectIds: ['web'] });
  expect(limited.sources.map(s => s.kind)).toEqual(['phase']);
  expect(ask(data, '查导师', { projectIds: [] }).sources).toEqual([]);
  expect(ask(data, '查导师', { projectIds: ['paper'] }).sources).toEqual([]);
});

it('只看项目和截止限制跨轮生效，排除的项目仍按已授权忙闲占用时间', () => {
  const data = fixture();
  data.tasks = [task('a'), task('secret', { projectId: 'paper', isFocus: true }),
    task('meeting', { projectId: 'paper', scheduledStart: '14:10', scheduledEnd: '15:00' })];
  const start = ask(data, '只看官网更新，截止日不动，给我建议');
  expect(start.sources.every(s => s.projectId === 'web')).toBe(true);
  const result = ask(data, '现在有三十分钟', { constraints: start.constraints });
  expect(result.sources.map(s => s.id)).toEqual(['a']);
  expect(result.text).toContain('10 分钟');
  expect(result.constraints).toContain('截止日不动');
  expect(JSON.stringify(ask(data, '开工', { constraints: result.constraints, projectIds: ['paper'] }))).not.toContain('官网更新');
});

it('无估时只试做，不因重复 ID 错开任务，也不将将来的固定安排提前', () => {
  const data = fixture();
  data.tasks = [task('copy'), task('copy'), task('free', { scheduledDate: null }), task('next', {
    scheduledStart: '15:00', scheduledEnd: '16:00', isFocus: true })];
  const options = ask(data, '一小时能做点什么');
  expect(options.sources.map(s => s.id)).toEqual(['free']);
  expect(options.text).toContain('15 分钟');
  const taken = ask(data, '只有 10 分钟', { now: new Date(2026, 11, 28, 15, 10) });
  expect(taken.sources.map(s => s.id)).toEqual(['next']);
  expect(taken.text).not.toContain('15 分钟');
  expect(ask(data, '只有0分钟').sources).toEqual([]);
});

it('明日固定时段可成为收工的第一步，但不会给出现在开始专注的按钮', () => {
  const data = fixture();
  data.tasks = [task('校对', { scheduledDate: '2026-12-29', scheduledStart: '09:00', scheduledEnd: '09:30' })];
  const answer = ask(data, '收工');
  expect(answer.text).toMatch(/明天.*校对.*09:00/);
  expect(answer.sources[0]).toMatchObject({ id: '校对' });
  expect(answer.sources[0]?.focus).toBeFalsy();
});

it('一周空档咨询不凭空假设八小时工作日，给窗口时可减去显式缓冲', () => {
  const data = fixture();
  data.tasks = [task('meeting', { scheduledStart: '14:15', scheduledEnd: '15:00' })];
  expect(ask(data, '这周能插一件事吗').text).toMatch(/时段|窗口/);
  const withBuffer = ask(data, '14:00 到 16:00 有空吗，会议前后各留 5 分钟');
  expect(withBuffer.text).toMatch(/65 分钟.*最长.*55 分钟/);
});

it('项目范围交替时既不沿用失效对象，也不将未知项目名替换为唯一授权项目', () => {
  const data = fixture();
  data.tasks = [task('内部安排')];
  expect(ask(data, '论文投稿怎么排', { projectIds: ['web'] }).sources).toEqual([]);
  const phases = ask(data, '哪些阶段比较空', { projectIds: ['web'] });
  expect(ask(data, '这个项目怎么排', { projectIds: ['paper'], previous: phases.sources }).sources).toEqual([]);
  const selected = ask(data, '第一项怎么做', { previous: phases.sources });
  expect(selected.sources.map(s => s.projectId)).not.toContain('paper');
});

it('阶段进展引用已收尾的真实结论，保留数字比例和标题中的分隔符，隐藏本地路径', () => {
  const data = fixture();
  data.projects[0].milestones[0] = { ...phase, title: '图文 / 校对', summary: '通过 6/8 份。材料位于 /Users/私密/定稿', done: true };
  data.tasks = [task('已整理', { done: true }), task('后续', { milestoneId: null })];
  const answer = ask(data, '这个阶段有什么进展？', { projectIds: ['web'], phaseId: 'm' });
  expect(answer.text).toContain('图文 / 校对');
  expect(answer.text).toContain('已收尾');
  expect(answer.text).toContain('通过 6/8 份');
  expect(JSON.stringify(answer)).not.toMatch(/待收尾|私密|Users|后续/);
});

it('按名称追问阶段时有重名就澄清，选定项目后只对该阶段提出可开始的建议', () => {
  const data = fixture();
  data.tasks = [task('a'), task('b', { isFocus: true, milestoneId: null })];
  expect(ask(data, '文案阶段怎么排？').text).toMatch(/哪个|选择|指明/);
  const one = ask(data, '官网更新的文案阶段怎么排？');
  expect(one.sources.filter(s => s.focus).map(s => s.id)).toEqual(['a']);
  expect(ask(data, '「官网更新」怎么排？').sources.some(s => s.focus)).toBe(true);
});

it('避开被明确排除的项目，一条候选即使缺估时也不挤占另一条的时间', () => {
  const data = fixture();
  data.tasks = [task('a', { isFocus: true }), task('b', { projectId: 'paper' }), task('c', { projectId: 'paper' })];
  const result = ask(data, '官网更新别动，我只有半小时');
  expect(result.sources.map(s => s.id)).toEqual(['b', 'c']);
  expect(ask(data, '那 10 分钟呢', { constraints: result.constraints }).sources.map(s => s.id)).toEqual(['b', 'c']);
});

it('收工时能看到当天已完成的阶段和已知手动补记，未完成的计划不作完成证据', () => {
  const data = fixture();
  data.projects[0].milestones[0].done = true;
  data.focusSessions = [{ ...session, source: 'manual' }];
  data.activity = [{ id: 'done', at, object: 'phase', projectId: 'web', phaseId: 'm',
    objectId: 'm', action: 'finish', title: '旧名', changes: [] }];
  const answer = ask(data, '今天推进了什么？');
  expect(answer.sources.map(s => s.id)).toEqual(expect.arrayContaining(['m', 's']));
  expect(answer.text).toContain('文案');
  expect(answer.text).toContain('补记');
});

it('澄清多项目对象时仍保留已确认限制，未确认的旧文本不外传', () => {
  const data = fixture();
  const last = ask(data, '我有哪些项目');
  const answer = ask(data, '这个项目怎么排？', { previous: last.sources, constraints: ['截止日不动', '私密旧材料'] });
  expect(answer.constraints).toEqual(['截止日不动']);
  expect(answer.sources).toEqual([]);
});

it('开工遇到仅剩等待的项目时告诉用户可以先放下，不能直接专注', () => {
  const data = fixture();
  data.tasks = [task('等外审', { waitingFor: '回信', followUpDate: '2026-12-30' })];
  const result = ask(data, '开工');
  expect(result.text).toMatch(/回信.*2026-12-30/);
  expect(result.sources.map(s => s.id)).toContain('等外审');
  expect(result.sources.some(s => s.focus)).toBe(false);
});

it('半小时内明确要做完时排除超时和缺估时项，不能承诺完成', () => {
  const data = fixture();
  data.tasks = [task('短', { estimatedMinutes: 20, estimateSource: 'manual' }), task('长', { estimatedMinutes: 45, estimateSource: 'manual' }), task('无')];
  const answer = ask(data, '30 分钟内能做完什么？');
  expect(answer.sources.map(s => s.id)).toEqual(['短']);
  expect(answer.text).toContain('预估');
  expect(answer.text).not.toMatch(/一定|保证/);
});

it('前次的问题明确只看一个项目，下一轮询问阶段不会带入其他项目', () => {
  const data = fixture();
  data.tasks = [task('a')];
  const previous = ask(data, '官网更新怎么排？').sources;
  const answer = ask(data, '那哪些阶段比较空？', { previous });
  expect(answer.sources.map(s => s.projectId)).toEqual(['web']);
});

it('有明确分钟数的空档直接给选择，追问第一项沿用本轮预算并重读估时', () => {
  const data = fixture();
  data.tasks = [task('校对')];
  const initial = ask(data, '今天只有 10 分钟空档，能做什么？');
  expect(initial.sources[0]?.id).toBe('校对');
  data.tasks[0].estimateSource = 'manual';
  data.tasks[0].estimatedMinutes = 20;
  const follow = { previous: initial.sources, constraints: initial.constraints };
  const answer = ask(data, '第一项怎么做？', follow);
  expect(answer.text).toMatch(/预估 20 分钟.*先做 10 分钟/);
  expect(ask(data, '如果有 25 分钟呢', follow).text).not.toContain('先做 10 分钟');
});
