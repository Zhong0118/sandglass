import { expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { blankScope } from '../assistant/state';
import { modelMaterials, prepareTurn } from '../assistant/answer';
import { insightQuery, periods, reportFor } from '../assistant/insights';
import { getProject } from '../domain/agentApi';
import type { DeviceDay } from '../platform/screenTime';

const data = createSeedSnapshot();
const project = data.projects[0];
const now = new Date(2026, 11, 28, 11);
const day = '2026-12-28';
const query = (text: string) => insightQuery(text, undefined, day)!;
const span = { ...data.focusSessions[0], projectId: project.id, durationMinutes: 30,
  startedAt: +new Date(2026, 11, 27, 23, 45), endedAt: +new Date(2026, 11, 28, 0, 15) };

it('到期事项仅列未结束项，逾期优先，提醒与日历截止事项分开', () => {
  const dueItems = ['2026-12-30', '2026-12-26', '2027-01-25', '2026-12-29'].map((dueDate, i) =>
    ({ ...data.dueItems[0], title: '账单' + i, id: 'd' + i, dueDate, remindDays: 1, autoRenew: false, endedAt: i === 3 ? day : null }));
  const local = (text: string) => reportFor({ ...data, dueItems }, blankScope(), query(text), 0, undefined, now);
  expect(local('近期有哪些到期事项').rows.map(r => r.label)).toEqual(['账单1','账单0']);
  expect(local('到期提醒').rows.map(r => r.label)).toEqual(['账单1']);
  expect(local('全部到期事项').summary).toEqual({ 待处理数: 3, 已逾期数: 1, 今天到期数: 0 });
  expect(query('哪些任务到期了').kind).toBe('deadlines');
  expect(query('帮我新建一条到期提醒')).toBeUndefined();
});

it('按自然月和周末设置处理追问，支持指定日期、最近七天和跨年', () => {
  const prev = insightQuery('那上个月呢？',query('本周屏幕时间'),day)!;
  expect(periods(prev, 0).dates).toHaveLength(30);
  expect(periods(prev, 0).previous).toHaveLength(31);
  expect(periods(query('本周专注多长时间'), 0).dates.at(-1)).toBe('2027-01-03');
  expect(periods(query('最近7天的屏幕时间'), 0).dates[0]).toBe('2026-12-22');
  expect(periods(query('2026-12-22 专注多久？'), 0).dates).toEqual(['2026-12-22']);
  expect(query('我有30分钟，先专注做什么？')).toBeUndefined();
  expect(query('我有30分钟，能完成哪些任务？')).toBeUndefined();
  expect(query('我有多少未完成的任务？')).toBeUndefined();
  expect(insightQuery('那专注呢？', query('上周屏幕时间'), day)).toMatchObject({kind:'focus', date:'2026-12-21', unit:'week'});
});

it('专注时长和最长一轮在午夜截断；范围内没有记录时不扩展到别的项目', () => {
  const input = { ...data, focusSessions: [span] };
  const result = reportFor(input, blankScope(), query('今天专注时间'), 0, undefined, now);
  expect(result.summary?.专注秒数).toBe(900);
  expect(result.detail).toContain('复盘按结束日');
  expect(result.rows[0].label).toBe(project.title);
  expect(result.detail).toContain('最长一轮 15 分');
  expect(reportFor(input, {projects:['another'],notes:[]}, query('今天专注时间'), 0, undefined, now).rows).toHaveLength(0);
  const turn = prepareTurn(input, blankScope(), project.title + '本周投入了多少时间？');
  expect(turn.report?.projectIds).toEqual([project.id]);
  expect(prepareTurn(input,blankScope(),'那上周呢？',turn).report?.projectIds).toEqual([project.id]);
});

it('屏幕统计对比同期，汇总不带应用、键鼠或笔记；无记录不补零', () => {
  const record = (date: string, n: number): DeviceDay => ({ date, apps: { 30: { '仅本机': n } },
    keys: [999], clicks: [], scroll: [], travel: [], keyHeat: {}, combos: {}, keyboardUnavailable:false, mouseUnavailable:false, keymapUnavailable:false });
  const input = { ...data, focusSessions: [span] };
  const today = query('今天屏幕使用情况');
  const result = reportFor(input, blankScope(), today, 0, [record(day, 58),record('2026-12-27', 3)], now);
  expect(result.title).toContain('58 秒');
  expect(result.detail).toContain('昨天');
  expect(result.rows[0].label).toBe('仅本机');
  expect(JSON.stringify(result.summary)).not.toMatch(/仅本机|999/);
  expect(reportFor(input, blankScope(), today, 0, [], now).summary).toBeUndefined();
});

it('待验收看当前，验收过查有时间的版本，限定项目后两端看到相同事实', () => {
  const thursday = new Date(2026, 11, 31, 10);
  const tuesday = +new Date(2026, 11, 29, 15);
  const receipt = { id: 'v2', title: '送审稿', confirmedAt: tuesday, note: '不进入统计', materials: [], notes: [] };
  const item = { ...data.projects.flatMap(p => p.deliverables)[0], id: 'pdf', title: '论文', status: 'rework' as const,
    milestoneId: project.milestones[0].id, records: [
      { ...receipt, id: 'v1', confirmedAt: null }, receipt, { ...receipt, id: 'future', confirmedAt: +thursday + 1 },
    ] };
  const review = { ...item, id: 'form', title: '表格', status: 'review' as const, records: [] };
  const first = { ...project, deliverables: [item, review] };
  const other = { ...data.projects[1], title: project.title, deliverables: [{ ...item, title: '越界', records: [{ ...receipt, title: '越界' }] }] };
  const input = { ...data, projects: [first, other] };
  const scope = { projects: [first.id], notes: [] };
  const local = (text: string, projectIds?: string[]) => reportFor(input, scope, { ...query(text), projectIds }, 0, undefined, thursday);
  const current = local('这周哪些交付在等我验收？');
  expect(current.rows.map(row => row.id)).toEqual(['form']);
  expect(local('本周哪些交付待验收？').rows).toEqual(current.rows);
  const history = local('那本周验收过哪些？');
  const remote = getProject(input, first.id, thursday, { confirmedFrom: day, confirmedTo: '2027-01-03' });
  expect(history.rows).toHaveLength(1);
  expect(history.rows[0]).toMatchObject({ id: remote.confirmations![0].deliverableId, project: first.id, label: '送审稿' });
  expect(history.rows[0].meta).toContain('第 2 版');
  expect(history.rows[0].meta).toContain('当前需返工');
  expect(history.rows[0].value).toContain('12-29');
  expect(history.summary?.确认交付数).toBe(remote.paging.confirmations?.total);
  expect(JSON.stringify(history)).not.toMatch(/越界|不进入统计/);
  const combined = local('本周论文项目哪些交付待验收，哪些在本周验收过？');
  expect(combined.summary).toEqual({ 当前待验收数: 1, 确认交付数: 1 });
  expect(combined.rows.map(r => r.id)).toEqual(['form', 'pdf']);
  expect(combined.rows.every(r => r.project === first.id)).toBe(true);
  const materials = modelMaterials(input, scope);
  expect(materials.项目资料).toHaveLength(1);
  expect(JSON.stringify(materials)).not.toMatch(/越界|不进入统计/);
  expect(local('本周验收过哪些交付物？', [other.id]).rows).toEqual([]);
  expect(local('哪些交付物待验收？', []).rows).toEqual([]);
});

it('按完成、确认交付、新建时间分组，笔记不取正文，只有更新时间的不算验收', () => {
  const id = project.id;
  const item = data.projects.flatMap(p => p.deliverables)[0];
  const input = { ...data, projects: [{ ...project, deliverables: [
    { ...item, updatedAt: +now, records: [] },
    { ...item, title: '验收包', records: [{ id:'ok', title:'验收包', confirmedAt: +now, note:'', materials:[], notes:[] }] },
  ] }], tasks: [{...data.tasks[0], projectId:id, done:true, completedAt:+now}],
    notes: [{...data.notes[0], projectId:id, title:'记录', createdAt:+now, content:'正文不加入汇总'}] };
  const local = (text:string) => reportFor(input, blankScope(), query(text), 0, undefined, now);
  expect(local('这周完成了哪些任务？').rows[0].value).toContain('11:00');
  expect(local('今天确认了哪些交付物？').rows.map(r=>r.label)).toEqual(['验收包']);
  const notes = local('本周新增了哪些笔记？');
  expect(notes.rows.map(r=>r.label)).toEqual(['记录']);
  expect(JSON.stringify(notes)).not.toContain('正文不加入汇总');
});
