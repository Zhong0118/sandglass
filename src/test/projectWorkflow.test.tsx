import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import { buildStatusBarContext, computeTodayStats } from '../domain/telemetry';
import { deliverableDigest } from '../domain/reminders';
import type { Project } from '../domain/types';
import { todayIso, shiftIso } from '../utils/date';
import { useSandglassStore } from '../store/useSandglassStore';
import { ProjectsView } from '../views/ProjectsView';
import { CalendarView } from '../views/CalendarView';

const st = useSandglassStore.getState;
const initial = st();
const header = document.createElement('div');
const button = (name: string) => screen.getByRole('button', { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
function choose(name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: '阶段模板' }));
  fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const seed = createSeedSnapshot();
  localStorage.clear();
  document.body.append(header);
  useSandglassStore.setState({ ...seed, phase: 'ready', selectedProjectId: seed.projects[0].id, persist: async () => {} });
});
const renderStudio = () => render(<PageHeaderSlotsContext.Provider value={{ title: header, status: null, action: null }}><ProjectsView /></PageHeaderSlotsContext.Provider>);
afterEach(() => {
  cleanup();
  header.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  useSandglassStore.setState(initial, true);
});

it('横排可以直接按名称建未分类项目，取消再打开清空草稿；项目截止日可补填和清除', async () => {
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', '草稿');
  fireEvent.click(button('取消'));
  fireEvent.click(button('新建项目'));
  expect(screen.getByLabelText('项目名称')).toHaveValue('');
  expect(screen.queryByLabelText('项目截止日期')).toBeNull();
  fireEvent.click(button('分类与日期'));
  change('起始日', '');
  fireEvent.click(button('分类与日期'));
  change('项目名称', '长期工作');
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(st().projects[0]).toMatchObject({ title: '长期工作', startDate: todayIso(), tag: '', deadline: null, milestones: [], deliverables: [] });
  fireEvent.click(screen.getByRole('tab', { name: '资料与设置' }));
  expect(button('未分类')).toBeVisible();
  change('项目截止日期', '2027-03-01');
  expect(st().projects[0].deadline).toBe('2027-03-01');
  fireEvent.click(button('清除截止日'));
  expect(st().projects[0].deadline).toBeNull();
});

it('真实入口预览并创建 CRM，再取消一次追加、带前缀确认追加；普通阶段跨期可以保存', async () => {
  renderStudio();
  fireEvent.click(button('新建项目'));
  change('项目名称', 'CRM 系统');
  choose('系统开发交付');
  change('起始日', '2026-12-05');
  expect(screen.getByRole('dialog')).toHaveTextContent('5 个阶段 · 5 个交付物 · 0 项任务');
  expect(screen.getByRole('dialog')).toHaveTextContent('上线版本');
  fireEvent.click(button('分类与日期'));
  change('项目截止日期', '2027-01-04');
  fireEvent.click(button('创建项目'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(st().projects[0].milestones).toHaveLength(5);
  const before = st().projects[0];
  fireEvent.click(button('从模板追加'));
  choose('功能迭代');
  fireEvent.click(button('取消'));
  expect(st().projects[0]).toEqual(before);
  fireEvent.click(button('从模板追加'));
  choose('功能迭代');
  change('起始日', '2027-01-05');
  change('阶段名称前缀', 'v1.1');
  expect(screen.getByRole('dialog')).toHaveTextContent('v1.1 · 测试与发布');
  expect(screen.getByRole('dialog')).toHaveTextContent('3 个阶段 · 3 个交付物 · 0 项任务');
  expect(screen.getByRole('dialog')).toHaveTextContent('9 天');
  fireEvent.click(button('确认追加'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(st().projects[0].deliverables).toHaveLength(8);
  fireEvent.click(button('编辑阶段：上线验收'));
  change('阶段截止', '2027-01-08');
  expect(screen.getByRole('dialog')).toHaveTextContent('4 天');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存修改' }));
  expect(st().projects[0].milestones.find((m) => m.title === '上线验收')?.date).toBe('2027-01-08');
  expect(st().projects[0].deadline).toBe('2027-01-04');
});

it('长期 CRM 只画真实阶段条，任务、交付按各自日期提醒，菜单栏切到有截止日的项目', async () => {
  useSandglassStore.setState({ projects: [], tasks: [], focusSessions: [] });
  const today = todayIso();
  const p = await st().addProject({ title: 'CRM', startDate: shiftIso(today, -4), templateId: 'dev' });
  await st().addTask({ title: '核对客户导入字段', projectId: p.id, dueDate: today });
  render(<CalendarView />);
  expect(screen.getByText('未设项目截止日')).toBeVisible();
  expect(screen.queryByTitle(/^项目计划 /)).toBeNull();
  expect(screen.getByTitle(new RegExp(p.milestones[0].startDate + ' ~ ' + today))).toBeVisible();
  const stats = computeTodayStats(st().tasks, [p], [], 5);
  expect(stats.totalCount).toBe(1);
  expect(deliverableDigest([p], today)?.body).toContain('需求文档与原型');
  const settings = { ...st().settings, statusBar: { ...st().settings.statusBar, pinnedDdlProjectId: p.id, showTodayProgress: false } };
  const context = (projects: Project[]) =>
    buildStatusBarContext(settings, st().timer, stats, projects, st().tasks).rest;
  expect(context([p])).toBe('');
  expect(context([p, { ...p, id: 'other', title: '论文', deadline: shiftIso(today, 3) }])).toBe('论文 3d');
});
