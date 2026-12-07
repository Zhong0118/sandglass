import type { Deliverable, Milestone, Project } from './types';
import { phaseName } from './phase';
import { uid } from './taskPatch';
import { daysFromToday, shiftIso, todayIso } from '../utils/date';

/** 阶段模板：新建项目时按顺序排出阶段，每段持续 days 天（首尾相接） */
export interface PhaseTemplate {
  title: string;
  days: number;
  deliverables?: string[];
}

export interface ProjectTemplate {
  id: string;
  name: string;
  tag?: string;
  phases: PhaseTemplate[];
}

export const PROJECT_CATALOG_VERSION = 2;
export const DEFAULT_PROJECT_TAGS = ['科研', '论文', '开发', '自媒体', '学习'];

const legacyTemplates: ProjectTemplate[] = [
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

function phase(title: string, days: number, deliverable: string): PhaseTemplate {
  return { title, days, deliverables: [deliverable] };
}

export const DEFAULT_PROJECT_TEMPLATES: ProjectTemplate[] = [
  { id: 'research-reading', tag: '科研', name: '读论文与跑实验', phases: [
    phase('文献调研与选题', 7, '相关工作笔记'), phase('基线复现', 7, '基线结果表'),
    phase('方法实现与主实验', 14, '主实验结果表'), phase('消融与分析', 7, '消融表与分析图'),
  ] },
  { id: 'paper-writing', tag: '论文', name: '论文写作与投稿', phases: [
    phase('提纲与图表规划', 5, '提纲与图表清单'), phase('初稿', 14, '完整初稿'),
    phase('修改与润色', 7, '修改稿'), phase('投稿准备', 3, '投稿包'),
  ] },
  { id: 'paper-revision', tag: '论文', name: '审稿回复', phases: [
    phase('意见整理', 2, '意见对照表'), phase('补实验', 7, '补充实验结果'), phase('回复信与修改稿', 4, '回复信与修改稿'),
  ] },
  { id: 'dev', tag: '开发', name: '系统开发交付', phases: [
    phase('需求与原型', 5, '需求文档与原型'), phase('架构与接口', 4, '接口文档'), phase('核心功能开发', 14, '可演示版本'),
    phase('联调测试', 5, '测试报告'), phase('上线验收', 3, '上线版本'),
  ] },
  { id: 'feature-iteration', tag: '开发', name: '功能迭代', phases: [
    phase('方案', 2, '方案说明'), phase('开发', 5, '合并的代码'), phase('测试与发布', 2, '发布说明'),
  ] },
  { id: 'content-issue', tag: '自媒体', name: '单期内容', phases: [
    phase('选题与资料', 2, '选题卡'), phase('脚本', 3, '定稿脚本'), phase('拍摄录制', 2, '原始素材'),
    phase('剪辑包装', 3, '成片与封面'), phase('发布与复盘', 2, '数据复盘'),
  ] },
  { id: 'course-study', tag: '学习', name: '课程学习', phases: [
    phase('通读与笔记', 14, '章节笔记'), phase('练习与作业', 14, '作业'), phase('复习与考试', 7, '复习提纲'),
  ] },
  { id: 'new-skill', tag: '学习', name: '学一项新技能', phases: [
    phase('入门教程', 5, '学习笔记'), phase('练手项目', 10, '练手项目'), phase('总结输出', 3, '总结文章'),
  ] },
];

export const templateDays = (t: ProjectTemplate) => t.phases.reduce((acc, p) => acc + p.days, 0);

export function normalizePhaseDays(value: unknown) {
  const days = Math.round(Number(value));
  return Number.isSafeInteger(days) && days > 0 ? days : 1;
}

export function cloneProjectTemplate(template: ProjectTemplate): ProjectTemplate {
  return {
    ...template,
    phases: template.phases.map((p) => ({ ...p, ...(p.deliverables && { deliverables: [...p.deliverables] }) })),
  };
}

/** 按模板从起始日排出各阶段的起止日期 */
export function phasesFromTemplate(t: ProjectTemplate, startDate: string, prefix = '') {
  let cursor = startDate;
  return t.phases.map((p) => {
    const start = cursor;
    const end = shiftIso(start, Math.max(1, p.days) - 1);
    cursor = shiftIso(end, 1);
    return {
      title: prefix.trim() ? `${prefix.trim()} · ${p.title}` : p.title, startDate: start, date: end,
      ...(p.deliverables?.length ? { deliverables: [...p.deliverables] } : {}),
    };
  });
}

export function nextPhaseStart(milestones: Pick<Milestone, 'date'>[], today = todayIso()) {
  const end = milestones.reduce((latest, m) => m.date > latest ? m.date : latest, '');
  return end >= today ? shiftIso(end, 1) : today;
}

/** 创建、追加都从与用户预览相同的排期生成，交付绑定此次新建的阶段。 */
export function instantiateTemplate(template: ProjectTemplate, startDate: string, prefix = '') {
  const deliverables: Deliverable[] = [];
  const milestones: Milestone[] = phasesFromTemplate(template, startDate, prefix).map((p) => {
    const id = uid('ms');
    for (const title of p.deliverables ?? []) {
      deliverables.push({
        id: uid('del'), title, milestoneId: id, targetDate: p.date,
        status: 'not_started', outcomeNote: '', materialRefs: [], criteria: [],
        statusHistory: [{ status: 'not_started', date: todayIso() }], updatedAt: Date.now(),
      });
    }
    return { id, title: p.title, startDate: p.startDate, date: p.date, done: false, goal: '', summary: '' };
  });
  return { milestones, deliverables };
}

/** 保存阶段名称、时长和归属该阶段的交付物名称。 */
export function templateFromProject(project: Project, name: string, id: string): ProjectTemplate {
  return {
    id,
    name: name.trim() || project.title,
    tag: project.tag,
    phases: project.milestones.map((m) => {
      const days = normalizePhaseDays(daysFromToday(m.date, m.startDate) + 1);
      return {
        title: phaseName(m.title) || m.title, days,
        deliverables: project.deliverables.filter((d) => d.milestoneId === m.id).map((d) => d.title),
      };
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

export function projectTagUsage(tag: string, projects: Project[], templates: ProjectTemplate[]) {
  const projectCount = projects.filter((p) => p.tag === tag).length;
  const templateCount = templates.filter((t) => t.tag === tag).length;
  return { inUse: projectCount + templateCount > 0, label: `${projectCount} 个项目、${templateCount} 个模板` };
}

// 先比原始字段再清洗，改过名字、天数、顺序或新增过交付物的模板都要留下。
function isOriginalLegacyTemplate(raw: ProjectTemplate | null) {
  if (!raw || Object.keys(raw).length !== 3 || !Array.isArray(raw.phases)) return false;
  const old = legacyTemplates.find((t) => t.id === raw.id && t.name === raw.name);
  return old?.phases.length === raw.phases.length && raw.phases.every((p, i) =>
    p && Object.keys(p).length === 2 && p.title === old.phases[i].title && p.days === old.phases[i].days);
}

export function normalizeTemplates(raw: unknown, migrate = false): ProjectTemplate[] {
  if (!Array.isArray(raw)) return DEFAULT_PROJECT_TEMPLATES.map(cloneProjectTemplate);
  const seen = new Set<string>();
  const out: ProjectTemplate[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    if (migrate && isOriginalLegacyTemplate(t)) continue;
    const r = t as Partial<ProjectTemplate>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名模板',
      ...(typeof r.tag === 'string' ? { tag: cleanTag(r.tag) } : {}),
      phases: Array.isArray(r.phases)
        ? r.phases
            .filter((p): p is PhaseTemplate => !!p && typeof p.title === 'string')
            .map((p) => ({
              title: p.title.trim() || '未命名阶段',
              days: normalizePhaseDays(p.days),
              ...(Array.isArray(p.deliverables) ? { deliverables: p.deliverables.filter((d) => typeof d === 'string' && d.trim()) } : {}),
            }))
        : [],
    });
  }
  if (migrate) {
    for (const t of DEFAULT_PROJECT_TEMPLATES) {
      // 若用户编辑过 dev，原 id 继续指向用户的版本，新内置模板另取 id。
      for (let n = 1; ; n++) {
        const id = n === 1 ? t.id : `${t.id}-${n}`;
        const existing = out.find((item) => item.id === id);
        if (!existing) {
          out.push({ ...cloneProjectTemplate(t), id });
          break;
        }
        if (existing.name === t.name && existing.tag === t.tag && JSON.stringify(existing.phases) === JSON.stringify(t.phases)) break;
      }
    }
  }
  return out;
}
