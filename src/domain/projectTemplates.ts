import type { Project } from './types';
import { phaseName } from './phase';
import { parseIsoDate, shiftIso } from '../utils/date';

/** 阶段模板：新建项目时按顺序排出阶段，每段持续 days 天（首尾相接） */
export interface PhaseTemplate {
  title: string;
  days: number;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  phases: PhaseTemplate[];
}

export const DEFAULT_PROJECT_TAGS = ['科研', '论文', '开发', '工程', '学习', '通用'];

export const DEFAULT_PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'paper',
    name: '论文与实验',
    phases: [
      { title: '文献精读与基线复现', days: 8 },
      { title: '核心方法与消融实验', days: 11 },
      { title: '论文定稿与图表精修', days: 10 },
    ],
  },
  {
    id: 'dev',
    name: '系统开发交付',
    phases: [
      { title: '需求规格与架构原型', days: 6 },
      { title: '核心模块开发与联调', days: 9 },
      { title: '验收测试与部署上线', days: 7 },
    ],
  },
  {
    id: 'study',
    name: '精读与复现',
    phases: [
      { title: '核心资料通读与笔记', days: 8 },
      { title: '代码复现与总结归档', days: 9 },
    ],
  },
  { id: 'general', name: '通用长期项目', phases: [{ title: '核心目标落地与复盘', days: 15 }] },
];

export const MAX_PHASE_DAYS = 365;
export const templateDays = (t: ProjectTemplate) => t.phases.reduce((acc, p) => acc + p.days, 0);

/** 按模板从起始日排出各阶段的起止日期 */
export function phasesFromTemplate(t: ProjectTemplate, startDate: string) {
  let cursor = startDate;
  return t.phases.map((p) => {
    const start = cursor;
    const end = shiftIso(start, Math.max(1, p.days) - 1);
    cursor = shiftIso(end, 1);
    return { title: p.title, startDate: start, date: end };
  });
}

/** 把现有项目的阶段结构存成模板（只取名称与时长，不带任务） */
export function templateFromProject(project: Project, name: string, id: string): ProjectTemplate {
  return {
    id,
    name: name.trim() || project.title,
    phases: project.milestones.map((m) => {
      const days = Math.round((parseIsoDate(m.date).getTime() - parseIsoDate(m.startDate).getTime()) / 86_400_000) + 1;
      return { title: phaseName(m.title) || m.title, days: Math.min(MAX_PHASE_DAYS, Math.max(1, days)) };
    }),
  };
}

const cleanTag = (t: unknown) => (typeof t === 'string' ? t.trim().replace(/^#+/, '') : '');

/** 设置里的分类：去空、去重、去掉开头的 # */
export function normalizeTags(raw: unknown, inUse: string[] = []): string[] {
  const base = Array.isArray(raw) ? raw.map(cleanTag) : DEFAULT_PROJECT_TAGS;
  return [...new Set([...base, ...inUse.map(cleanTag)].filter(Boolean))];
}

export const cleanTagInput = cleanTag;

export function normalizeTemplates(raw: unknown): ProjectTemplate[] {
  if (!Array.isArray(raw)) return DEFAULT_PROJECT_TEMPLATES.map((t) => ({ ...t, phases: t.phases.map((p) => ({ ...p })) }));
  const seen = new Set<string>();
  const out: ProjectTemplate[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    const r = t as Partial<ProjectTemplate>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名模板',
      phases: Array.isArray(r.phases)
        ? r.phases
            .filter((p): p is PhaseTemplate => !!p && typeof p.title === 'string')
            .map((p) => ({
              title: p.title.trim() || '未命名阶段',
              days: Math.min(MAX_PHASE_DAYS, Math.max(1, Math.round(Number(p.days) || 1))),
            }))
        : [],
    });
  }
  return out;
}
