import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot, sandglassRepository } from '../data/repository';
import type { AppSettings } from '../domain/types';
import {
  DEFAULT_PROJECT_TAGS,
  DEFAULT_PROJECT_TEMPLATES,
  nextPhaseStart,
  normalizeTags,
  normalizeTemplates,
  phasesFromTemplate,
  templateDays,
  templateFromProject,
} from '../domain/projectTemplates';
import { useSandglassStore } from '../store/useSandglassStore';
import { handleAgentRequest } from '../platform/agentService';

describe('项目分类与阶段模板', () => {
  it('模板按天数首尾相接排出阶段', () => {
    const phases = phasesFromTemplate({ id: 't', name: 't', phases: [{ title: 'A', days: 3 }, { title: 'B', days: 2 }] }, '2026-11-30');
    expect(phases).toEqual([
      { title: 'A', startDate: '2026-11-30', date: '2026-12-02' },
      { title: 'B', startDate: '2026-12-03', date: '2026-12-04' },
    ]);
  });

  it('现有项目可以存回模板（去掉阶段编号，保留天数）', () => {
    const seed = createSeedSnapshot();
    const project = seed.projects.find((p) => p.milestones.length > 0)!;
    const tpl = templateFromProject(project, '  我的模板 ', 'tpl-x');
    expect(tpl.name).toBe('我的模板');
    expect(tpl.phases).toHaveLength(project.milestones.length);
    expect(tpl.phases.every((p) => p.days >= 1 && !/^阶段[一二三四五六七八九十\d]+[：:]/.test(p.title))).toBe(true);
    // 存出来的模板再排一遍，阶段时长不变
    const again = phasesFromTemplate(tpl, project.milestones[0].startDate);
    expect(templateDays(tpl)).toBe(tpl.phases.reduce((a, p) => a + p.days, 0));
    expect(again[0].date).toBe(project.milestones[0].date);
  });

  it('设置里的分类与模板会被清洗', () => {
    expect(normalizeTags(undefined)).toEqual(DEFAULT_PROJECT_TAGS);
    expect(normalizeTags(['#科研', ' 科研 ', '', 3], ['新方向', ''])).toEqual(['科研', '新方向']);
    const tpls = normalizeTemplates([
      { id: 'a', name: ' ', phases: [{ title: 'x', days: 0 }, { title: 'y', days: 9999 }, null] },
      { id: 'a', name: '重复 id', phases: [] },
      { name: '缺 id' },
    ]);
    expect(tpls).toEqual([{ id: 'a', name: '未命名模板', phases: [{ title: 'x', days: 1 }, { title: 'y', days: 9999 }] }]);
  });

  it('老数据没有分类列表时，补上项目里正在用的分类；清空的分类不会被改回「通用」', () => {
    const seed = createSeedSnapshot();
    const raw = JSON.parse(JSON.stringify(seed));
    delete raw.settings.projectTags;
    delete raw.settings.projectTemplates;
    raw.projects[0].tag = '自定义方向';
    raw.projects[1].tag = '';
    const snap = normalizeSnapshot(raw);
    expect(snap.settings.projectTags).toContain('自定义方向');
    expect(snap.settings.projectTemplates.length).toBeGreaterThan(0);
    expect(snap.projects[1].tag).toBe('');
  });

  it('重命名分类会同步到项目；删除后项目变未分类', async () => {
    const seed = createSeedSnapshot();
    const tag = seed.projects[0].tag;
    useSandglassStore.setState({ ...seed, phase: 'ready', settings: { ...seed.settings, projectTags: [tag, '学习'] } });
    const st = () => useSandglassStore.getState();

    expect(await st().renameProjectTag(tag, '学习')).toBe(false); // 重名被拒绝
    expect(await st().renameProjectTag(tag, '#新名字')).toBe(true);
    expect(st().settings.projectTags).toEqual(['新名字', '学习']);
    expect(st().projects.filter((p) => p.tag === tag)).toHaveLength(0);
    expect(st().projects[0].tag).toBe('新名字');

    useSandglassStore.setState({ requestConfirm: async () => true });
    expect(await st().deleteProjectTag('新名字')).toBe(true);
    expect(st().settings.projectTags).toEqual(['学习']);
    expect(st().projects[0].tag).toBe('');
  });

  it('按设置里的模板新建项目；不用模板就不预设阶段', async () => {
    const seed = createSeedSnapshot();
    useSandglassStore.setState({
      ...seed,
      phase: 'ready',
      settings: { ...seed.settings, projectTemplates: [{ id: 'mine', name: '我的', phases: [{ title: '调研', days: 4 }, { title: '交付', days: 6 }] }] },
    });
    const withTpl = await useSandglassStore.getState().addProject({ title: 'A', startDate: '2026-12-01', templateId: 'mine' });
    expect(withTpl.milestones.map((m) => [m.title, m.startDate, m.date])).toEqual([
      ['调研', '2026-12-01', '2026-12-04'],
      ['交付', '2026-12-05', '2026-12-10'],
    ]);
    const bare = await useSandglassStore.getState().addProject({ title: 'B', templateId: null });
    expect(bare.milestones).toEqual([]);
  });

  it('五类八套内置模板各段都有一个具名交付物', () => {
    expect(DEFAULT_PROJECT_TAGS).toEqual(['科研', '论文', '开发', '自媒体', '学习']);
    expect(DEFAULT_PROJECT_TEMPLATES.map((t) => [t.tag, t.name, templateDays(t)])).toEqual([
      ['科研', '读论文与跑实验', 35], ['论文', '论文写作与投稿', 29], ['论文', '审稿回复', 13],
      ['开发', '系统开发交付', 31], ['开发', '功能迭代', 9], ['自媒体', '单期内容', 12],
      ['学习', '课程学习', 35], ['学习', '学一项新技能', 18],
    ]);
    for (const tpl of DEFAULT_PROJECT_TEMPLATES) {
      for (const phase of tpl.phases) expect(phase.deliverables).toEqual([expect.stringMatching(/\S/)]);
    }
  });

  it('旧快照逐套迁移，保留改过的模板、自定义分类和已有项目；重复读取尊重后续删除', async () => {
    const seed = createSeedSnapshot();
    const oldSettings: Partial<AppSettings> = { ...seed.settings };
    delete oldSettings.projectCatalogVersion;
    const edited = { id: 'dev', name: '系统开发交付', phases: [
      { title: '需求规格与架构原型', days: 7 }, { title: '核心模块开发与联调', days: 9 }, { title: '验收测试与部署上线', days: 7 },
    ] };
    const custom = { id: 'mine', name: '访谈', phases: [{ title: '约访', days: 3 }] };
    const raw = {
      ...seed, projects: [{ ...seed.projects[0], tag: '工程' }, { ...seed.projects[1], tag: '田野研究' }],
      settings: { ...oldSettings, projectTags: ['工程', '通用', '田野研究'], projectTemplates: [
        { id: 'general', name: '通用长期项目', phases: [{ title: '核心目标落地与复盘', days: 15 }] }, edited, custom,
      ] },
    };
    localStorage.setItem('sandglass.snapshot.v3', JSON.stringify(raw));
    const migrated = await sandglassRepository.load();
    expect(migrated.projects).toEqual(raw.projects);
    expect(migrated.settings.projectTags).toEqual(['工程', '通用', '田野研究', ...DEFAULT_PROJECT_TAGS]);
    expect(migrated.settings.projectTemplates).toEqual([edited, custom,
      ...DEFAULT_PROJECT_TEMPLATES.map((t) => t.id === 'dev' ? { ...t, id: 'dev-2' } : t)]);
    expect(normalizeTemplates(migrated.settings.projectTemplates, true)).toEqual(migrated.settings.projectTemplates);
    await sandglassRepository.save(migrated);
    expect(await sandglassRepository.load()).toEqual(migrated);
    migrated.settings.projectTemplates.pop();
    migrated.settings.projectTags = migrated.settings.projectTags.filter((tag) => tag !== '自媒体');
    await sandglassRepository.save(migrated);
    expect(await sandglassRepository.load()).toEqual(migrated);
  });

  it('原样的系统开发模板升级后，既有 MCP 调用仍能按 dev 选中五阶段模板', async () => {
    const seed = createSeedSnapshot();
    const old = { id: 'dev', name: '系统开发交付', phases: [
      { title: '需求规格与架构原型', days: 6 }, { title: '核心模块开发与联调', days: 9 }, { title: '验收测试与部署上线', days: 7 },
    ] };
    const migrated = normalizeSnapshot({ projects: [], settings: { projectTemplates: [old] } });
    useSandglassStore.setState({ ...seed, ...migrated, phase: 'ready' });
    await handleAgentRequest('create_project', { title: 'CRM', template: 'dev' });
    expect(useSandglassStore.getState().projects[0].deliverables).toHaveLength(5);
    expect(normalizeSnapshot({ settings: { projectTemplates: migrated.settings.projectTemplates } }).settings.projectTemplates).toEqual(DEFAULT_PROJECT_TEMPLATES);
  });

  it('追加起始日取今天和所有阶段最晚结束次日中的较晚日', () => {
    const dates = [{ date: '2027-01-08' }, { date: '2026-12-28' }];
    expect(nextPhaseStart(dates, '2026-12-05')).toBe('2027-01-09');
    expect(nextPhaseStart(dates, '2027-02-01')).toBe('2027-02-01');
    expect(nextPhaseStart([], '2026-12-05')).toBe('2026-12-05');
  });

  it('同一个 CRM 创建 5 段并追加 v1.1 三段，保留原有任务、阶段、交付物和日期', async () => {
    const seed = createSeedSnapshot();
    useSandglassStore.setState({ ...seed, phase: 'ready' });
    const st = useSandglassStore.getState;
    const system = seed.settings.projectTemplates.find((t) => t.name === '系统开发交付')!;
    const iteration = seed.settings.projectTemplates.find((t) => t.name === '功能迭代')!;
    const p = await st().addProject({ title: 'CRM 系统', templateId: system.id, startDate: '2026-12-05' });
    expect(p).toMatchObject({ tag: '开发', deadline: null });
    expect(p.milestones).toHaveLength(5);
    expect(p.milestones.at(-1)?.date).toBe('2027-01-04');
    expect(p.deliverables.map((d) => d.title)).toEqual(['需求文档与原型', '接口文档', '可演示版本', '测试报告', '上线版本']);
    expect(st().tasks).toEqual(seed.tasks);
    await st().updateDeliverable(p.id, p.deliverables[0].id, { title: '客户签收的原型', status: 'delivered' });
    await st().addTask({ title: '核对客户导入字段', projectId: p.id, dueDate: '2026-12-09' });
    const before = st().projects.find((project) => project.id === p.id)!;
    const tasks = st().tasks;
    const start = nextPhaseStart(before.milestones, '2026-12-05');
    await st().appendProjectTemplate(p.id, iteration.id, start, ' v1.1 ');
    const after = st().projects.find((project) => project.id === p.id)!;
    expect(after.milestones.slice(0, 5)).toEqual(before.milestones);
    expect(after.deliverables.slice(0, 5)).toEqual(before.deliverables);
    expect(after.startDate).toBe(before.startDate);
    expect(after.deadline).toBeNull();
    expect(after.milestones.slice(5).map((m) => [m.title, m.startDate, m.date])).toEqual([
      ['v1.1 · 方案', '2027-01-05', '2027-01-06'], ['v1.1 · 开发', '2027-01-07', '2027-01-11'],
      ['v1.1 · 测试与发布', '2027-01-12', '2027-01-13'],
    ]);
    expect(after.deliverables.slice(5).map((d) => d.title)).toEqual(['方案说明', '合并的代码', '发布说明']);
    expect(after.deliverables.map((d) => [d.milestoneId, d.targetDate])).toEqual(after.milestones.map((m) => [m.id, m.date]));
    expect(st().tasks).toEqual(tasks);
    await st().addDeliverable(p.id, { title: '客户签字页', milestoneId: before.milestones[0].id });
    await st().addDeliverable(p.id, { title: '项目共用资料' });
    await st().saveProjectAsTemplate(p.id, '客户交付');
    const saved = st().settings.projectTemplates.at(-1)!;
    const copy = await st().addProject({ title: '第二次交付', templateId: saved.id });
    expect(copy.deliverables.filter((d) => d.milestoneId === copy.milestones[0].id).map((d) => d.title)).toEqual(['客户签收的原型', '客户签字页']);
    expect(copy.deliverables.some((d) => d.title === '项目共用资料')).toBe(false);
    expect(copy.deliverables.every((d) => d.status === 'not_started')).toBe(true);
  });

  it('MCP create_project 与应用生成同样的分类、阶段和交付物，显式未分类优先', async () => {
    const seed = createSeedSnapshot();
    useSandglassStore.setState({ ...seed, phase: 'ready' });
    const st = useSandglassStore.getState;
    const template = seed.settings.projectTemplates.find((t) => t.name === '系统开发交付')!;
    const ui = await st().addProject({ title: '应用 CRM', templateId: template.id, startDate: '2026-12-05' });
    await handleAgentRequest('create_project', { title: 'Agent CRM', template: template.name, start_date: ui.startDate });
    const mcp = st().projects[0];
    expect(mcp).toMatchObject({ title: 'Agent CRM', tag: '开发', deadline: null });
    expect(mcp.milestones.map((m) => [m.title, m.startDate, m.date])).toEqual(ui.milestones.map((m) => [m.title, m.startDate, m.date]));
    expect(mcp.deliverables.map((d) => [d.title, d.targetDate])).toEqual(ui.deliverables.map((d) => [d.title, d.targetDate]));
    expect(mcp.deliverables.map((d) => d.milestoneId)).toEqual(mcp.milestones.map((m) => m.id));
    await handleAgentRequest('create_project', { title: '分类留空', template: template.id, tag: '' });
    expect(st().projects[0].tag).toBe('');
    await handleAgentRequest('create_project', { title: '客户项目', template: template.id, tag: '客户交付' });
    expect(st().projects[0].tag).toBe('客户交付');
    expect(st().settings.projectTags).toContain('客户交付');
    expect(st().tasks).toEqual(seed.tasks);
  });
});
