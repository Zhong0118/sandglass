import { describe, expect, it } from 'vitest';
import { buildReminderPlan, deliverableDigest } from '../domain/reminders';
import { DEFAULT_SETTINGS } from '../data/seed';
import type { DailyReview, Deliverable, Project } from '../domain/types';

const del = (over: Partial<Deliverable>): Deliverable => ({
  id: 'd',
  milestoneId: null,
  title: '交付物',
  status: 'in_progress',
  targetDate: null,
  outcomeNote: '',
  materialRefs: [], criteria: [], statusHistory: [],
  updatedAt: 0,
  ...over,
});

const project = (deliverables: Deliverable[], status: Project['status'] = 'active') =>
  ({ id: 'p', title: '项目', status, deliverables }) as unknown as Project;

const review = (date: string, winNote = '推进了实验'): DailyReview => ({
  date,
  winNote,
  blockerNote: '',
  nextStepNote: '',
  mood: null,
  emotions: [],
  updatedAt: 0,
});

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const settings = { ...DEFAULT_SETTINGS }; // 交付 09:00，复盘 21:30

describe('交付到期摘要', () => {
  it('汇总今天、明天到期与逾期；已交付和已结束项目不算', () => {
    const digest = deliverableDigest(
      [
        project([
          del({ title: 'A', targetDate: '2026-11-27' }),
          del({ title: 'B', targetDate: '2026-11-28' }),
          del({ title: 'C', targetDate: '2026-11-20' }),
          del({ title: '已交', targetDate: '2026-11-27', status: 'delivered' }),
        ]),
        project([del({ title: '结项', targetDate: '2026-11-27' })], 'done'),
      ],
      '2026-11-27',
    );
    expect(digest?.title).toBe('流沙 · 今天有 1 项交付到期');
    expect(digest?.body).toBe('今天：「A」；明天：「B」；另有 1 项已逾期');
  });

  it('没有到期也没有逾期时不发', () => {
    expect(deliverableDigest([project([del({ targetDate: '2026-12-30' })])], '2026-11-27')).toBeNull();
  });

  it('超过两项只点名前两项', () => {
    const digest = deliverableDigest(
      [project(['一', '二', '三'].map((t) => del({ title: t, targetDate: '2026-11-27' })))],
      '2026-11-27',
    );
    expect(digest?.body).toBe('今天：「一」、「二」 等 3 项');
  });
});

describe('提醒排程', () => {
  const projects = [project([del({ title: 'A', targetDate: '2026-11-27' })])];

  it('当天交付摘要已过点但未过期时仍排上（打开 App 时补发），复盘写过就不排', () => {
    const plan = buildReminderPlan(
      { projects, dailyReviews: [review('2026-11-27')], settings },
      at(2026, 11, 27, 10),
    );
    expect(plan.map((r) => r.id)).toEqual(['deliverables:2026-11-27', 'deliverables:2026-11-28', 'review:2026-11-28']);
    expect(plan[0].fireAt).toBe(at(2026, 11, 27, 9));
  });

  it('只写了空白复盘不算写过', () => {
    const plan = buildReminderPlan(
      { projects: [], dailyReviews: [review('2026-11-27', '  ')], settings },
      at(2026, 11, 27, 10),
    );
    expect(plan.map((r) => r.id)).toContain('review:2026-11-27');
  });

  it('只选了心情或情绪、没写字，也算写过', () => {
    const now = at(2026, 11, 27, 10);
    const ids = (r: DailyReview) => buildReminderPlan({ projects: [], dailyReviews: [r], settings }, now).map((x) => x.id);
    expect(ids({ ...review('2026-11-27', ''), mood: 2 })).not.toContain('review:2026-11-27');
    expect(ids({ ...review('2026-11-27', ''), emotions: ['疲惫'] })).not.toContain('review:2026-11-27');
  });

  it('已发过的不再排；总开关或单项关闭时不排', () => {
    const now = at(2026, 11, 27, 10);
    const fired = new Set(['deliverables:2026-11-27']);
    expect(buildReminderPlan({ projects, dailyReviews: [], settings }, now, fired).map((r) => r.id)).not.toContain(
      'deliverables:2026-11-27',
    );
    expect(
      buildReminderPlan({ projects, dailyReviews: [], settings: { ...settings, notificationsEnabled: false } }, now),
    ).toEqual([]);
    expect(
      buildReminderPlan({ projects, dailyReviews: [], settings: { ...settings, reviewReminderEnabled: false } }, now).some(
        (r) => r.id.startsWith('review:'),
      ),
    ).toBe(false);
  });

  it('按发送时间排序', () => {
    const plan = buildReminderPlan({ projects, dailyReviews: [], settings }, at(2026, 11, 27, 8));
    const times = plan.map((r) => r.fireAt);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
