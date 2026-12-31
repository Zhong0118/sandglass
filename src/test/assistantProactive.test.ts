import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { readProactive, useProactiveStore } from '../assistant/proactiveStore';
import { useAssistant } from '../assistant/state';
import { createSeedSnapshot } from '../data/seed';
import { defaultProactivePrefs, proactiveItems, proactiveSuggestions } from '../domain/assistant/proactive';
import type { Project, Task } from '../domain/types';
import { IDLE_TIMER } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';

const date = '2026-12-02';
const now = new Date(date + 'T09:00');
const seed = createSeedSnapshot(now);
const project: Project = { ...seed.projects[0], status: 'active', updatedAt: +now, milestones: [], deliverables: [] };
const task: Task = { ...seed.tasks[0], projectId: project.id, done: false, isFocus: false, scheduledDate: null,
  dueDate: '2026-12-01', waitingFor: null, boardStatus: 'todo' };
const data = { projects: [project], tasks: [task], focusSessions: [], dailyReviews: [], notes: [], dueItems: [],
  pendingDeliveries: [], settings: { ...seed.settings, onboarded: true } };
const prefs = { ...defaultProactivePrefs, enabled: true };
const store = useProactiveStore.getState;
const key = 'sandglass.assistant.proactive.v1';
const reload = () => useProactiveStore.setState({ ...readProactive(), active: undefined, baseline: undefined });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  useAssistant.setState(useAssistant.getInitialState());
  useSandglassStore.setState({ ...data, timer: IDLE_TIMER, hyperfocusOpen: false });
  reload();
});
afterEach(() => vi.useRealTimers());

it('默认关闭，错误版本、损坏 JSON 和错误类型都不会开启，读取时剔除陌生字段和错误记录', () => {
  store().evaluate();
  expect(store().prefs).toEqual(defaultProactivePrefs);
  expect(store().active).toBeUndefined();
  for (const raw of ['{', JSON.stringify({ version: 2, prefs }), JSON.stringify({ version: 1, prefs: { ...prefs, followUp: 1 } })]) {
    localStorage.setItem(key, raw);
    expect(readProactive().prefs.enabled).toBe(false);
  }
  localStorage.setItem(key, JSON.stringify({ version: 1, prefs: { ...prefs, extra: true }, day: {
    date, dismissed: { startDay: 'false' }, seen: { followUp: [1, '不应读入', 'a1'] }, snoozedUntil: { endDay: -1, startDay: '123' },
  } }));
  expect(readProactive()).toEqual({ prefs, day: { date, dismissed: {}, covered: {}, seen: { followUp: ['a1'] }, snoozedUntil: {}, focusIds: [] } });
});

it('工作日开工时段左闭右开，无事项、周末、子开关关闭不打扰', () => {
  const at = (time: string) => proactiveSuggestions(data, new Date(time), prefs, []).map(s => s.kind);
  expect(at(date + 'T05:59')).toEqual([]);
  expect(at(date + 'T06:00')).toContain('startDay');
  expect(at(date + 'T17:59')).toContain('startDay');
  expect(at(date + 'T18:00')).not.toContain('startDay');
  expect(at('2026-12-05T09:00')).toEqual([]);
  expect(at('2026-12-06T09:00')).toEqual([]);
  expect(proactiveSuggestions({ ...data, tasks: [] }, now, prefs, [])).toEqual([]);
  expect(proactiveSuggestions(data, now, { ...prefs, startDay: false }, [])).toEqual([]);
});

it('逾期且待核验只记一次，与待验收合并，顺序和文案变化不改变指纹', () => {
  const review: Task = { ...task, boardStatus: 'review' };
  const card = { ...seed.projects[0].deliverables[0], status: 'review' as const, targetDate: null };
  const projects = [{ ...project, deliverables: [card] }];
  const other = { ...task, id: 'other' };
  const get = (tasks: Task[]) => proactiveSuggestions({ ...data, tasks, projects }, now, prefs, [])[0];
  expect(get([review, other])).toMatchObject({ kind: 'startDay', count: 3 });
  expect(get([review, other]).summary).toMatch(/待验收.*待核验.*任务逾期/);
  expect(get([other, { ...review, title: '新标题' }]).fingerprint).toBe(get([review, other]).fingerprint);
});

it('跟进日当天和此前的等待任务、到期回看合并，跳过将来、已完成和归档，同日同集合不重放', () => {
  const waiting = { ...task, waitingFor: '反馈', followUpDate: date };
  const projects = [{ ...project, attentionPause: { reviewDate: date, reason: '' } }, { ...project, id: 'old', status: 'done' as const }];
  const tasks = [waiting, { ...waiting, id: 'yesterday', followUpDate: '2026-12-01' },
    { ...waiting, id: 'future', followUpDate: '2026-12-03' }, { ...waiting, id: 'done', done: true },
    { ...waiting, id: 'archived', projectId: 'old' }];
  useSandglassStore.setState({ projects, tasks });
  store().updatePrefs({ enabled: true });
  store().evaluate();
  expect(store().active).toMatchObject({ kind: 'followUp', count: 3 });
  reload();
  store().evaluate();
  expect(store().active).toBeUndefined();
  useSandglassStore.setState({ tasks: [...tasks, { ...waiting, id: 'more' }] });
  store().evaluate();
  expect(store().active?.count).toBe(4);
  store().dismissActive();
  reload();
  useSandglassStore.setState({ tasks: [waiting] });
  store().evaluate();
  expect(store().active).toBeUndefined();
});

it('收工时段内依据专注、完成或待收尾任务，已有心情或文字则静默', () => {
  const end = (time: string, changes: Partial<Parameters<typeof proactiveSuggestions>[0]> = {}) =>
    proactiveSuggestions({ ...data, ...changes }, new Date(date + 'T' + time), prefs, []).find(s => s.kind === 'endDay');
  expect(end('17:29')).toBeUndefined();
  expect(end('17:30')?.action).toEqual({ type: 'review', date });
  expect(end('23:29')).toBeDefined();
  expect(end('23:30')).toBeUndefined();
  expect(end('20:00', { tasks: [] })).toBeUndefined();
  expect(end('20:00', { tasks: [{ ...task, done: true, completedAt: +now }] })?.summary).toContain('完成 1 项');
  expect(end('20:00', { tasks: [], focusSessions: [{ ...seed.focusSessions[0], durationMinutes: 45, endedAt: +now }] })?.summary).toContain('45 分钟');
  for (const patch of [{ mood: 3 }, { winNote: '写完了' }]) {
    expect(end('20:00', { dailyReviews: [{ date, mood: null, winNote: '', blockerNote: '', nextStepNote: '', emotions: [], updatedAt: +now, ...patch }] })).toBeUndefined();
  }
});

it('只计入公开的新交接，专注前和隐私事项不计；当天第二轮可以汇总新的增量', () => {
  const note = { ...seed.notes[0], purpose: 'handoff' as const, title: '秘密标题', content: '秘密正文' };
  const prior = { ...note, id: 'prior' };
  const hidden = { ...note, id: 'secret', private: true };
  const timer = { ...IDLE_TIMER, startedAt: +now };
  store().updatePrefs({ enabled: true, startDay: false });
  useSandglassStore.setState({ timer, notes: [prior] });
  store().evaluate();
  useSandglassStore.setState({ timer: IDLE_TIMER, notes: [prior, hidden] });
  store().evaluate();
  expect(store().active).toBeUndefined();
  const notes = [prior, hidden];
  for (const id of ['one', 'two']) {
    useSandglassStore.setState({ timer });
    store().evaluate();
    notes.push({ ...note, id });
    useSandglassStore.setState({ timer: IDLE_TIMER, notes: [...notes] });
    store().evaluate();
    expect(store().active).toMatchObject({ kind: 'afterFocus', count: 1 });
    expect(store().active?.summary).toContain('外部交接');
    expect(JSON.stringify(store().active) + localStorage.getItem(key)).not.toContain('秘密');
    store().acceptActive();
  }
  expect(proactiveItems({ ...data, tasks: [], notes: [hidden] }, now)).toEqual([]);
});

it('开工重启不再出现，稍后只在有效时段且事项仍存在时重现，跨天清空旧记录', () => {
  store().updatePrefs({ enabled: true, endDay: false });
  store().evaluate();
  expect(store().active?.kind).toBe('startDay');
  reload();
  store().evaluate();
  expect(store().active).toBeUndefined();
  vi.setSystemTime(new Date('2026-12-03T17:40'));
  store().evaluate();
  store().snoozeActive();
  vi.advanceTimersByTime(30 * 60_000);
  store().evaluate();
  expect(store().active).toBeUndefined();
  expect(store().day.snoozedUntil).toEqual({});
  vi.setSystemTime(new Date('2026-12-04T08:00'));
  store().evaluate();
  store().snoozeActive();
  useSandglassStore.setState({ tasks: [] });
  vi.advanceTimersByTime(30 * 60_000);
  store().evaluate();
  expect(store().active).toBeUndefined();
  expect(localStorage.getItem(key)).not.toContain('2026-12-03');
});

it('同一张待验收卡片的定稿请求只计一次；同批未展示的开工建议在新增事项后仍可展示', () => {
  const card = { ...seed.projects[0].deliverables[0], status: 'review' as const, targetDate: null };
  const projects = [{ ...project, deliverables: [card] }];
  useSandglassStore.setState({ projects, tasks: [], timer: { ...IDLE_TIMER, startedAt: +now } });
  store().updatePrefs({ enabled: true });
  store().evaluate();
  useSandglassStore.setState({ timer: IDLE_TIMER, pendingDeliveries: [{
    pendingId: 'new', projectId: project.id, id: card.id, title: '定稿', create: false, agent: 'agent',
    at: +now, input: { status: 'delivered' }, baseline: '', key: 'request',
  }] });
  store().evaluate();
  expect(store().active).toMatchObject({ kind: 'afterFocus', count: 1 });
  store().acceptActive();
  reload();
  store().evaluate();
  expect(store().active).toBeUndefined();
  useSandglassStore.setState({ tasks: [task] });
  store().evaluate();
  expect(store().active).toMatchObject({ kind: 'startDay', count: 2 });
});
