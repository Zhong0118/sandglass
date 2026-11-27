import { describe, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/repository';
import {
  DEFAULT_PROJECT_TAGS,
  normalizeTags,
  normalizeTemplates,
  phasesFromTemplate,
  templateDays,
  templateFromProject,
} from '../domain/projectTemplates';
import { useSandglassStore } from '../store/useSandglassStore';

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
    expect(tpls).toEqual([{ id: 'a', name: '未命名模板', phases: [{ title: 'x', days: 1 }, { title: 'y', days: 365 }] }]);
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
});
