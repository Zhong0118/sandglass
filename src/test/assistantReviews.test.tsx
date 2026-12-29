import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planIntent } from '../assistant/plan';
import { applyReviews, proposeReviews, refreshReview, reviewIssue } from '../assistant/reviewSlots';
import Conversation from '../components/assistant/Conversation';
import { sandglassRepository } from '../data/repository';
import { buildTask } from '../domain/taskPatch';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { agentFixture } from './agentFixture';

const get = store.getState;
const initial = get();
const now = new Date('2026-12-30T08:00:00');
const { data, projectId } = agentFixture();
const scope = { projects: [projectId], notes: [] };
const [project, hidden] = data.projects;
const card = project.deliverables[0];
const second = { ...card, id: 'second', title: '修订稿' };
const busy = buildTask({ title: '未授权项目日程', projectId: hidden.id, scheduledDate: '2026-12-30',
  scheduledStart: '09:00', estimatedMinutes: 45 }, 'busy', +now);
const snapshot = { ...data, projects: [{ ...project, deliverables: [...project.deliverables, second] }, hidden], tasks: [busy] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.spyOn(sandglassRepository, 'readOps').mockResolvedValue([]);
  vi.spyOn(sandglassRepository, 'save').mockResolvedValue();
  store.setState({ ...snapshot, phase: 'ready', syncTrayAndBadge: vi.fn() });
});
afterEach(async () => {
  cleanup();
  await get().flushPersist(true);
  store.setState(initial, true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('询问仍只查事实，明确委托才进草案。范围外仅扣除忙时，同一项只选一个备选时段', () => {
  expect(planIntent('这周哪些交付需要我验收？')).toBeUndefined();
  expect(planIntent('不要安排验收时间')).toBeUndefined();
  const { rows } = proposeReviews({ ...data, tasks: [busy] }, scope);
  expect(rows.map(r => [r.card.id, r.start, r.selected])).toEqual([['form', '09:45', true], ['form', '10:15', false]]);
  expect(JSON.stringify(rows)).not.toMatch(/未授权项目日程|另一个项目/);
  const named = { ...snapshot, projects: [project, { ...hidden, title: '官网' }] };
  expect(proposeReviews(named, scope, '安排官网验收时段').rows).toEqual([]);
  expect(proposeReviews(named, { projects: [], notes: [] }, '安排官网验收时段').rows[0].projectId).toBe(hidden.id);
  expect(proposeReviews(snapshot, { projects: [], notes: [], overview: false }).rows).toEqual([]);
  expect(() => applyReviews(snapshot, { ...scope, projects: [hidden.id] }, rows)).toThrow(/范围/);
  expect(() => applyReviews(snapshot, scope, rows.map(r => ({ ...r, selected: true })))).toThrow(/只选一个/);
});

it('从对话委托到改一个时段，连续确认只写一次，回读实际时间，再一起撤销', async () => {
  render(<Conversation launch={{ scope }} visible quiet={false} paused/>);
  fireEvent.change(screen.getByLabelText('向项目助理提问'), { target: { value: '帮我给待验收的交付安排两个时段' } });
  fireEvent.click(screen.getByRole('button', { name: '本机查询' }));
  expect(screen.getByText('等待确认')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/未授权项目日程|另一个项目/);
  fireEvent.change(screen.getByLabelText('开始时间 2'), { target: { value: '15:15' } });
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: '确认安排 2 项' });
  act(() => { confirm.click(); confirm.click(); });
  expect(screen.getByText(/排队保存中/)).toBeInTheDocument();
  await screen.findByText(/已写入 2 个验收时段.*15:15–15:45/);
  expect(sandglassRepository.save).toHaveBeenCalledTimes(1);
  expect(get().tasks).toMatchObject([
    { projectId, deliverableId: 'form', scheduledStart: '09:45' },
    { projectId, deliverableId: 'second', scheduledStart: '15:15', scheduledEnd: '15:45' }, busy,
  ]);
  expect(get().projects).toBe(snapshot.projects);
  fireEvent.click(screen.getByText('撤销本次'));
  await screen.findByText('已撤销这次改动');
  expect(get().tasks).toEqual([busy]);
});

it('入队后只重查发生冲突的那一行，未冲突的手改时间保持，已提交的草案不可重放', async () => {
  const rows = proposeReviews(get(), scope).rows;
  rows[1].start = '15:15';
  const save = get().saveAssistantPlan(s => applyReviews(s, scope, rows));
  store.setState({ tasks: [busy, { ...busy, id: 'intervening', scheduledStart: '09:55' }] });
  await expect(save).rejects.toThrow(/重叠/);
  expect(sandglassRepository.save).not.toHaveBeenCalled();
  const updated = refreshReview(get(), scope, rows, rows[0]);
  expect(updated[0].start).toBe('10:45');
  expect(updated[1]).toBe(rows[1]);
  await get().saveAssistantPlan(s => applyReviews(s, scope, updated));
  expect(() => applyReviews(get(), scope, updated)).toThrow(/已经写入/);
});

it('对象手改需重新核对，已验收项禁止重放，勾掉冲突项可独立写入', () => {
  const rows = proposeReviews(snapshot, scope).rows;
  const changed = { ...snapshot, projects: [{ ...project, deliverables: [{ ...card, title: '新版本' }, second] }] };
  expect(reviewIssue(changed, scope, rows, rows[0])).toMatch(/变化/);
  const fresh = refreshReview(changed, scope, rows, rows[0]);
  expect(fresh[0].card.title).toBe('新版本');
  expect(fresh[1]).toBe(rows[1]);
  const done = { ...snapshot, projects: [{ ...project, deliverables: [{ ...card, status: 'delivered' as const }, second] }] };
  expect(() => applyReviews(done, scope, fresh)).toThrow(/范围/);
  fresh[0].selected = false;
  expect(applyReviews(done, scope, fresh).tasks).toMatchObject([{ deliverableId: 'second' }, busy]);
});

it('保存失败仍可调整和重试，只把勾选的验收任务写一次', async () => {
  render(<Conversation launch={{ scope }} visible quiet={false} paused/>);
  fireEvent.change(screen.getByLabelText('向项目助理提问'), { target: { value: '/验收' } });
  fireEvent.click(screen.getByRole('button', { name: '本机查询' }));
  fireEvent.click(screen.getByLabelText('验收时段 1'));
  fireEvent.change(screen.getByLabelText('开始时间 2'), { target: { value: '15:30' } });
  vi.mocked(sandglassRepository.save).mockRejectedValueOnce(new Error('空间不足'));
  fireEvent.click(screen.getByText('确认安排 1 项'));
  await screen.findByText(/未写入.*空间不足/);
  expect(get().tasks).toEqual([busy]);
  expect(screen.getByLabelText('开始时间 2')).toHaveValue('15:30');
  fireEvent.click(screen.getByText('确认安排 1 项'));
  await screen.findByText(/已写入 1 个验收时段.*15:30/);
  expect(get().tasks).toMatchObject([{ deliverableId: 'second', scheduledStart: '15:30' }, busy]);
});
