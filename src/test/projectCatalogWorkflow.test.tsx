import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ProjectCatalogSettings } from '../components/ProjectCatalogSettings';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { instantiateTemplate } from '../domain/projectTemplates';
import { useSandglassStore } from '../store/useSandglassStore';

const st = useSandglassStore.getState;
const initial = st();
beforeEach(() => {
  localStorage.clear();
  useSandglassStore.setState({ ...createSeedSnapshot(), phase: 'ready', projects: [], tasks: [] });
});
afterEach(async () => {
  cleanup();
  await st().flushPersist(true);
  useSandglassStore.setState(initial, true);
});

it('全年阶段存为模板，重载、编辑并再次套用后保留 366 天和交接日', async () => {
  const schedule = instantiateTemplate({ id: 'fixture', name: '全年与交接', phases: [
    { title: '全年', days: 366, deliverables: ['年报'] }, { title: '交接', days: 1, deliverables: ['交接单'] },
  ] }, '2028-01-01');
  const project = { ...createSeedSnapshot().projects[0], ...schedule, startDate: '2028-01-01' };
  useSandglassStore.setState({ projects: [project], settings: { ...st().settings, projectTemplates: [] } });
  await st().saveProjectAsTemplate(project.id, '年度交付');
  expect(st().settings.projectTemplates[0].phases.map((p) => p.days)).toEqual([366, 1]);
  await st().flushPersist(true);
  const snapshot = await sandglassRepository.load();
  useSandglassStore.setState(snapshot);
  render(<ProjectCatalogSettings />);
  const days = () => screen.getByRole('spinbutton', { name: '第 1 段天数' });
  expect(days()).toHaveValue(366);
  for (const value of [367, 366]) {
    fireEvent.change(days(), { target: { value: String(value) } });
    fireEvent.blur(days());
    expect(days()).toBeValid();
    expect(st().settings.projectTemplates[0].phases[0].days).toBe(value);
  }
  await st().flushPersist(true);
  const reloaded = await sandglassRepository.load();
  cleanup();
  useSandglassStore.setState(reloaded);
  const copy = await st().addProject({ title: '再次套用', startDate: project.startDate, templateId: reloaded.settings.projectTemplates[0].id });
  expect(copy.milestones.map((m) => [m.startDate, m.date])).toEqual([['2028-01-01', '2028-12-31'], ['2029-01-01', '2029-01-01']]);
  expect(copy.deliverables.map((d) => [d.title, d.targetDate])).toEqual([['年报', '2028-12-31'], ['交接单', '2029-01-01']]);
});

it('只有模板使用学习分类时也要显示用量、允许取消，确认只移除绑定', async () => {
  const before = st().settings.projectTemplates;
  expect(before.filter((t) => t.tag === '学习').map((t) => t.name)).toEqual(['课程学习', '学一项新技能']);
  render(<><ProjectCatalogSettings /><ConfirmDialog /></>);
  const remove = screen.getByRole('button', { name: '删除分类 学习' });
  const usage = '0 个项目、2 个模板';
  expect(remove.parentElement).toHaveTextContent(usage);
  fireEvent.click(remove);
  expect(screen.getByRole('alertdialog')).toHaveTextContent(usage);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(st().settings.projectTags).toContain('学习');
  expect(st().settings.projectTemplates).toEqual(before);
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  await waitFor(() => expect(st().settings.projectTags).not.toContain('学习'));
  const unbound = before.map((t) => t.tag === '学习' ? { ...t, tag: '' } : t);
  expect(st().settings.projectTemplates).toEqual(unbound);
  await st().flushPersist(true);
  expect((await sandglassRepository.load()).settings.projectTemplates).toEqual(unbound);
});
