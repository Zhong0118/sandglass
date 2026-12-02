import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { dateRangeLabel, projectHeaderStatus } from '../domain/pageStatus';
import type { Project } from '../domain/types';

const seed = createSeedSnapshot(new Date(2026, 11, 2));
const base = seed.projects.find((p) => p.milestones.length >= 2)!;
const phase = (over: Partial<Project['milestones'][number]>) => ({ ...base.milestones[0], ...over });
const project = (over: Partial<Project>): Project => ({ ...base, title: 'AIGC 论文', status: 'active', ...over });

describe('页头的位置和状态（S1）', () => {
  it('项目页写当前阶段和剩余天数，超期、今天到期分开说', () => {
    const p = project({ milestones: [phase({ id: 'a', done: true }), phase({ id: 'b', done: false, date: '2026-12-08' })] });
    expect(projectHeaderStatus(p, '2026-12-02')).toBe('第 2 阶段，还剩 6 天');
    expect(projectHeaderStatus(p, '2026-12-08')).toBe('第 2 阶段，今天到期');
    expect(projectHeaderStatus(p, '2026-12-11')).toBe('第 2 阶段，超期 3 天');
  });

  it('没有阶段、阶段都完成、已归档', () => {
    expect(projectHeaderStatus(project({ milestones: [] }), '2026-12-02')).toBe('');
    expect(projectHeaderStatus(project({ milestones: [phase({ done: true })] }), '2026-12-02')).toBe('1 个阶段都已完成');
    expect(projectHeaderStatus(project({ status: 'done' }), '2026-12-02')).toBe('已归档');
  });

  it('时间范围同一年只写月日，跨年写全', () => {
    expect(dateRangeLabel('2026-11-21', '2026-12-18')).toBe('11-21 → 12-18');
    expect(dateRangeLabel('2026-12-20', '2027-01-16')).toBe('2026-12-20 → 2027-01-16');
  });
});
