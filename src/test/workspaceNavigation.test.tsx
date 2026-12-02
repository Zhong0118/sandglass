import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { createSeedSnapshot } from '../data/seed';
import type { Deliverable } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));

const now = new Date(2026, 10, 28, 10);
const initialStore = useSandglassStore.getState();
const snapshot = createSeedSnapshot(now);
const first = { ...snapshot.projects[0], deliverables: [] };
const second = {
  ...snapshot.projects[1],
  deliverables: [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `due-${i}`, title: `交付 ${i + 1}`, targetDate: '2026-11-29', status: 'in_progress' })),
    { id: 'open-me', title: '定位到第六项', targetDate: '2026-12-12', status: 'review' },
    { id: 'later', title: '超出十四天的交付', targetDate: '2026-12-13', status: 'in_progress' },
    { id: 'undated', title: '无日期交付', targetDate: null, status: 'not_started' },
    { id: 'done', title: '早已交付', targetDate: '2026-11-25', status: 'delivered' },
  ].map((item) => ({ ...item, milestoneId: null, outcomeNote: '', linkUrl: '', localPath: '', updatedAt: now.getTime() } as Deliverable)),
};
const projectNote = { ...snapshot.notes[0], id: 'project-note', title: '对应项目的实验笔记', projectId: first.id };
const otherNote = { ...projectNote, id: 'other-note', title: '别的项目的笔记', projectId: second.id };

beforeEach(() => {
  vi.setSystemTime(now);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  useSandglassStore.setState({
    ...snapshot, projects: [first, second], tasks: [], notes: [otherNote, projectNote], phase: 'ready',
    view: 'today', selectedProjectId: first.id, hydrate: async () => {}, initTimer: async () => () => {},
    persist: async () => {}, settings: { ...snapshot.settings, onboarded: true, homeMode: 'detail', autoCheckUpdates: false },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useSandglassStore.setState(initialStore, true);
});

describe('首页与项目工作台导航', () => {
  it('用首页标记入口，页头显示今天与日期', async () => {
    render(<App />);
    expect(await screen.findByRole('button', { name: /^首页/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '今天' })).toBeInTheDocument();
    expect(screen.getByText('11 月 28 日 周六')).toBeInTheDocument();
  });

  it('在首页查看完整的临近交付清单，并跳到精确交付物', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /查看全部 6 项/ }));
    const dialog = screen.getByRole('dialog', { name: '临近交付' });
    expect(within(dialog).queryByText('超出十四天的交付')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('无日期交付')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('早已交付')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /定位到第六项/ }));
    const target = await screen.findByLabelText('验收状态：定位到第六项');
    expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
    expect(target).toHaveFocus();
  });

  it('调整提前天数后，首页和完整清单采用同一范围', async () => {
    useSandglassStore.setState({ view: 'settings' });
    render(<App />);
    const field = await screen.findByRole('spinbutton', { name: '首页提前显示天数' });
    expect(field).toHaveValue(14);
    fireEvent.change(field, { target: { value: '15' } });
    fireEvent.blur(field);
    fireEvent.click(screen.getByRole('button', { name: /^首页/ }));
    fireEvent.click(await screen.findByRole('button', { name: /查看全部 7 项/ }));
    expect(within(screen.getByRole('dialog', { name: '临近交付' })).getByText('超出十四天的交付')).toBeInTheDocument();
  });

  it('用当前状态下拉切换，并能按状态筛选全部项目', async () => {
    useSandglassStore.setState({ view: 'projects', projects: [
      { ...first, title: '项目甲', status: 'active' },
      { ...second, title: '项目乙', status: 'active' },
    ] });
    render(<App />);
    const state = await screen.findByRole('combobox', { name: '项目状态' });
    expect(state).toHaveTextContent('推进中');
    fireEvent.click(state);
    fireEvent.click(screen.getByRole('option', { name: /规划中/ }));
    expect(state).toHaveTextContent('规划中');
    expect(useSandglassStore.getState().projects[0].status).toBe('planned');
    fireEvent.click(screen.getByRole('button', { name: /切换项目/ }));
    fireEvent.click(screen.getByRole('radio', { name: /规划中/ }));
    const results = screen.getByRole('region', { name: '全部项目' });
    expect(within(results).getByRole('button', { name: /项目甲/ })).toBeInTheDocument();
    expect(within(results).queryByRole('button', { name: /项目乙/ })).not.toBeInTheDocument();
    // 搜索和状态筛选叠加；回车打开第一个
    fireEvent.click(within(results).getByRole('radio', { name: /全部/ }));
    const search = within(results).getByRole('textbox', { name: '搜索项目' });
    fireEvent.change(search, { target: { value: '乙' } });
    expect(within(results).queryByRole('button', { name: /项目甲/ })).not.toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useSandglassStore.getState().selectedProjectId).toBe(second.id);
    await waitFor(() => expect(screen.queryByRole('region', { name: '全部项目' })).not.toBeInTheDocument());
  });

  it('项目笔记先只读预览，去编辑后能回到项目，视角和选中的笔记都还在', async () => {
    useSandglassStore.setState({ view: 'projects', notes: [otherNote, projectNote, { ...projectNote, id: 'older', title: '更早的笔记', updatedAt: 1 }] });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /笔记/ }));
    fireEvent.click(screen.getByRole('button', { name: /更早的笔记/ }));
    expect(screen.getByRole('article', { name: '预览：更早的笔记' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '去编辑' }));
    expect(await screen.findByDisplayValue('更早的笔记')).toBeInTheDocument();

    const back = screen.getByRole('button', { name: /回到/ });
    expect(back).toHaveAttribute('title', `回到${first.title}`);
    fireEvent.click(back);
    expect(await screen.findByRole('tab', { name: /笔记/, selected: true })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '预览：更早的笔记' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /回到/ })).not.toBeInTheDocument();
  });

  it('每个项目记住自己的视角；侧栏换页不显示回到', async () => {
    useSandglassStore.setState({ view: 'projects' });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /阶段与交付/ }));
    const switchTo = (title: string) => {
      fireEvent.click(screen.getByRole('button', { name: /切换项目/ }));
      const menu = screen.getByRole('region', { name: '全部项目' });
      fireEvent.click(within(menu).getAllByRole('button').find((el) => el.textContent?.includes(title))!);
    };
    switchTo(second.title);
    expect(screen.getByRole('tab', { name: /任务板/ })).toHaveAttribute('aria-selected', 'true');
    switchTo(first.title);
    expect(screen.getByRole('tab', { name: /阶段与交付/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: /^甘特时间轴/ }));
    expect(await screen.findByRole('heading', { name: '甘特时间轴' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /回到/ })).not.toBeInTheDocument();
  });

  it('从项目笔记列表直接打开所选笔记', async () => {
    useSandglassStore.setState({ view: 'projects' });
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /笔记/ }));
    expect(screen.queryByText('别的项目的笔记')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /对应项目的实验笔记/ }));
    fireEvent.click(screen.getByRole('button', { name: '去编辑' }));
    expect(await screen.findByDisplayValue('对应项目的实验笔记')).toBeInTheDocument();
  });
});
