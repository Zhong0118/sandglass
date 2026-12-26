import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { writeDeliverable } from '../domain/deliverables';
import type { Project } from '../domain/types';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore as store } from '../store/useSandglassStore';
import { ProjectSettingsPanel } from '../views/projects/ProjectSettingsPanel';
import { DeliverableEditor } from '../views/projects/DeliverableEditor';
import { ResourceMenu } from '../views/projects/ProjectHeader';

const seed = createSeedSnapshot();
const project: Project = {
  ...seed.projects[0], deliverables: [],
  localPaths: [
    { id: 'one', label: 'Report', path: 'D:\\资料\\初稿.pdf', kind: 'file' },
    { id: 'two', label: 'report（2）', path: '/工作/汇总', kind: 'folder' },
  ],
  links: [{ id: 'url', label: '资料站', url: 'https://example.org/', kind: 'doc' }],
};
const current = () => store.getState().projects[0];
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
function Panel() { return <ProjectSettingsPanel project={store(s => s.projects[0])} />; }

beforeEach(() => {
  store.setState({ ...seed, projects: [project, { ...project, id: 'other', localPaths: [
    { id: 'other', label: 'Report（3）', path: '/other', kind: 'folder' },
  ] }], persist: async () => {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); store.setState(store.getInitialState(), true); });

const reusePicker = () => screen.queryByRole('combobox', { name: '从其他项目选择' });

it('在本项目选用其他项目的文件或目录，只填草稿，确认绑定时沿用本项目的命名规则', async () => {
  const pick = vi.spyOn(desktopBridge, 'pickLocalPath').mockResolvedValue(null);
  const source = writeDeliverable({ ...project, id: 'a', title: '甲项目', localPaths: [
    { id: 'file', label: '接口资料', path: '~/工作/Report', kind: 'file' },
    { id: 'dir', label: '接口资料', path: '~/工作/接口', kind: 'folder' },
    { ...project.localPaths[0], path: 'd:/资料/初稿.pdf' },
  ] }, [], 'card', { title: '验收', status: 'delivered', materials: [
    { id: 'file', evidence: true }, { name: '卡片专用', kind: 'file', value: '/底稿.pdf' },
  ], confirmation: { note: '验收记录', files: [{ id: 'file', sha256: 'a'.repeat(64), size: 42, modified: 1, kept: true }] } }).project;
  const before = structuredClone(source);
  const duplicate = { ...project, id: 'c', localPaths: [{ ...source.localPaths[1], path: '~/工作/接口/' }] };
  store.setState({ projects: [project, source, duplicate] });
  render(<Panel />);
  const picker = screen.getByRole('combobox', { name: '从其他项目选择' });
  const label = screen.getByPlaceholderText('名称（如代码仓）');
  fireEvent.click(picker);
  const list = within(screen.getByRole('listbox', { name: '从其他项目选择' }));
  expect(list.getByText('甲项目')).toBeInTheDocument();
  expect(list.getAllByRole('option')).toHaveLength(2);
  fireEvent.click(list.getByRole('option', { name: /接口资料.*文件.*工作\/Report/ }));
  expect(screen.getByDisplayValue('~/工作/Report')).toBeInTheDocument();
  expect(label).toHaveValue('Report');
  expect(current()).toBe(project);
  click(/采用.*Report（3）/);
  await act(async () => { click('绑定'); });
  expect(current().localPaths.at(-1)).toEqual({ id: expect.any(String), path: '~/工作/Report', kind: 'file', label: 'Report（3）' });
  expect(current().localPaths.at(-1)?.id).not.toBe('file');
  type(label, '乙项目接口');
  fireEvent.click(picker);
  fireEvent.click(screen.getByRole('option', { name: /接口资料.*目录.*工作\/接口/ }));
  expect(label).toHaveValue('乙项目接口');
  await act(async () => { click('绑定'); });
  expect(current().localPaths.at(-1)).toMatchObject({ path: '~/工作/接口', kind: 'folder', label: '乙项目接口' });
  expect(current().deliverables).toEqual([]);
  expect(current().links).toEqual(project.links);
  expect(store.getState().projects[1]).toEqual(before);
  expect(pick).not.toHaveBeenCalled();
  expect(reusePicker()).toBeNull();
});

it('同名文件按路径区分，选第二份再解除绑定不影响来源', async () => {
  const source = { ...project, id: 'a', localPaths: ['初版', '终版'].map(dir => ({
    id: dir, label: '图纸.pdf', kind: 'file' as const, path: '/设计/' + dir + '/图纸.pdf',
  })) };
  const before = structuredClone(source);
  store.setState({ projects: [project, source] });
  render(<Panel />);
  const picker = screen.getByRole('combobox', { name: '从其他项目选择' });
  fireEvent.click(picker);
  const list = within(screen.getByRole('listbox', { name: '从其他项目选择' }));
  expect(list.getAllByRole('option', { name: /图纸.pdf/ })).toHaveLength(2);
  fireEvent.click(list.getByRole('option', { name: /终版/ }));
  expect(current()).toBe(project);
  await act(async () => { click('绑定'); });
  const added = current().localPaths.at(-1)!;
  expect(added.path).toBe('/设计/终版/图纸.pdf');
  await act(async () => { await store.getState().removeLocalResource(project.id, added.id); });
  expect(current().localPaths).toEqual(project.localPaths);
  expect(store.getState().projects[1]).toEqual(before);
});

it('目标只有交付引用时可加入项目资料，保留已有 ID、名称和引用', async () => {
  const target = writeDeliverable({ ...project, localPaths: [] }, [], 'b-card', { title: '本项目交付', materials: [
    { name: '乙项目原名', kind: 'file', value: 'd:/资料/初稿.pdf', evidence: true },
  ] }).project;
  store.setState({ projects: [target, { ...project, id: 'a', localPaths: [project.localPaths[0]] }] });
  render(<Panel />);
  const picker = screen.getByRole('combobox', { name: '从其他项目选择' });
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  fireEvent.keyDown(picker, { key: 'Enter' });
  expect(screen.getByRole('status', { name: '资料名称提示' })).toHaveTextContent('沿用已有名称');
  await act(async () => { click('绑定'); });
  expect(current().localPaths).toEqual([{ ...target.localPaths[0], deliverableOnly: false }]);
  expect(current().deliverables).toEqual(target.deliverables);
  expect(reusePicker()).toBeNull();
});

it('单项目、仅有链接或交付专用材料时不增加选择入口', () => {
  store.setState({ projects: [project] });
  render(<Panel />);
  expect(reusePicker()).toBeNull();
  const source = writeDeliverable({ ...project, id: 'a', localPaths: [] }, [], 'card', {
    title: '仅交付', materials: [{ name: '底稿', kind: 'file', value: '/底稿.pdf' }],
  }).project;
  act(() => { store.setState({ projects: [project, source] }); });
  expect(reusePicker()).toBeNull();
});

it('重选时自动名称跟随目标，手填名保留，文件与目录共享建议名且仅限本项目', async () => {
  vi.spyOn(desktopBridge, 'pickLocalPath').mockResolvedValueOnce('/工作/旧稿')
    .mockResolvedValueOnce('/工作/Report').mockResolvedValueOnce('/工作/终稿.md');
  render(<Panel />);
  const label = screen.getByPlaceholderText('名称（如代码仓）');
  await act(async () => { click('选目录'); });
  expect(label).toHaveValue('旧稿');
  await act(async () => { click('选目录'); });
  expect(label).toHaveValue('Report');
  expect(screen.getByRole('status', { name: '资料名称提示' })).toHaveTextContent(/文件.*初稿.pdf/);
  type(label, '  REPORT  ');
  await act(async () => { click('选文件'); });
  expect(label).toHaveValue('  REPORT  ');
  click(/采用.*REPORT（3）/);
  await act(async () => { click('绑定'); });
  expect(current().localPaths.at(-1)).toMatchObject({ label: 'REPORT（3）', kind: 'file', path: '/工作/终稿.md' });
});

it('改绑定名排除自身，可保留同名，菜单按原文件名区分同一目录中的两个目标', async () => {
  const next = { id: 'three', label: '附件', kind: 'file' as const, path: 'D:\\资料\\终稿.pdf' };
  store.setState({ projects: [{ ...project, localPaths: [...project.localPaths, next] }] });
  const panel = render(<Panel />);
  click('编辑：附件');
  expect(screen.queryByText('保留同名')).toBeNull();
  type(screen.getByLabelText('名称'), 'report');
  click('保留同名');
  await act(async () => { click('保存'); });
  expect(current().localPaths.at(-1)).toEqual({ ...next, label: 'report' });
  panel.unmount();
  render(<ResourceMenu project={current()} onBind={() => {}} />);
  click(/资料 4/);
  const menu = within(screen.getByRole('menu', { name: '资料' }));
  expect(menu.getByText(/初稿.pdf/)).toBeInTheDocument();
  expect(menu.getByText(/终稿.pdf/)).toBeInTheDocument();
});

it('重复路径和等价网址保留 ID、手写名、类型和交付引用，交付专用资料可重新加入项目', async () => {
  const p = writeDeliverable(project, [], 'card', { title: '交付', materials: [{ id: 'one', evidence: true }] }).project;
  store.setState({ projects: [{ ...p, localPaths: p.localPaths.map(l => ({ ...l, deliverableOnly: true })) }] });
  await store.getState().addLocalResource(project.id, { label: '重复', kind: 'folder', path: 'd:/资料/初稿.pdf' });
  expect(current().localPaths[0]).toMatchObject(project.localPaths[0]);
  expect(current().localPaths[0].deliverableOnly).toBeFalsy();
  expect(current().deliverables[0].materialRefs).toEqual([{ id: 'one', evidence: true }]);
  await store.getState().addProjectLink(project.id, { label: '重复', url: 'https://EXAMPLE.org', kind: 'repo' });
  expect(current().links).toEqual(project.links);
  expect(store.getState().toast).toContain('资料站');
});

it('交付编辑器对默认名、手写名和同批新材料检查冲突，保留既有材料 ID', async () => {
  vi.spyOn(desktopBridge, 'pickLocalPath').mockResolvedValueOnce('/工作/Report').mockResolvedValueOnce('/工作/其他');
  const p = writeDeliverable(project, [], 'card', { title: '交付', materials: [{ id: 'one', evidence: true }] }).project;
  store.setState({ projects: [p] });
  const close = vi.fn();
  render(<DeliverableEditor project={p} item={p.deliverables[0]} section="materials" onClose={close} />);
  expect(screen.queryByText('保留同名')).toBeNull();
  click('添加材料');
  fireEvent.click(screen.getByRole('combobox', { name: '材料类型 2' }));
  fireEvent.click(screen.getByRole('option', { name: '本地文件夹' }));
  await act(async () => { click('选择文件夹'); });
  click(/采用.*Report（3）/);
  await act(async () => { click('更换文件夹'); });
  expect(screen.getByLabelText('材料名称 2')).toHaveValue('Report（3）');
  type(screen.getByLabelText('材料名称 1'), 'report（3）');
  click(/采用.*report（4）/);
  click('保存修改');
  await waitFor(() => expect(close).toHaveBeenCalledWith('card'));
  expect(current().deliverables[0].materialRefs[0]).toEqual({ id: 'one', evidence: true });
  expect(current().localPaths.find(l => l.id === 'one')?.label).toBe('report（4）');
});

it('项目资料选择按类型和来源识别同名链接，新增交付绑定选中的 ID', async () => {
  const p = { ...project, links: [...project.links, { ...project.links[0], id: 'url2', url: 'https://second.test/docs' }] };
  store.setState({ projects: [p] });
  const close = vi.fn();
  render(<DeliverableEditor project={p} section="materials" onClose={close} />);
  type(screen.getByLabelText('交付物名称'), '交付');
  fireEvent.click(screen.getByRole('combobox', { name: '从项目资料选择' }));
  fireEvent.click(screen.getByRole('option', { name: /资料站.*链接.*second.test/ }));
  click('创建交付物');
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(current().deliverables[0].materialRefs[0].id).toBe('url2');
});

it.each([true, false])('已选行和新增行目标相同，先选已有材料=%s，两种顺序均不再提示复用', before => {
  render(<DeliverableEditor project={project} section="materials" onClose={() => {}} />);
  const choose = () => {
    fireEvent.click(screen.getByRole('combobox', { name: '从项目资料选择' }));
    fireEvent.click(screen.getByRole('option', { name: /Report.*文件/ }));
  };
  if (before) { choose(); click('添加材料'); }
  const n = before ? 2 : 1;
  fireEvent.click(screen.getByRole('combobox', { name: '材料类型 ' + n }));
  fireEvent.click(screen.getByRole('option', { name: '本地文件' }));
  const path = screen.getByLabelText('链接或路径 ' + n);
  if (!before) { type(path, '/暂存'); choose(); }
  type(path, 'd:/资料/初稿.pdf');
  expect(screen.getByText(/请移除.*改选/)).toBeInTheDocument();
  expect(screen.queryByText(/沿用已有名称/)).toBeNull();
});

it('手填同一网址时提示沿用已有名并排除候选，同域不同路径仍可分辨', () => {
  const links = ['https://example.org/first', 'https://example.org/second', 'http://example.org/first'].map((url, i) => ({ ...project.links[0], id: 'url' + i, url }));
  render(<DeliverableEditor project={{ ...project, links }} section="materials" onClose={() => {}} />);
  const open = () => fireEvent.click(screen.getByRole('combobox', { name: '从项目资料选择' }));
  open();
  expect(screen.getByRole('option', { name: /资料站.*链接.*https:\/\/example.org\/first/ })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: /资料站.*链接.*example.org\/second/ })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('combobox', { name: '从项目资料选择' }), { key: 'Escape' });
  type(screen.getByLabelText('链接或路径 1'), 'https://EXAMPLE.org/first');
  expect(screen.getByText(/沿用已有名称/)).toBeInTheDocument();
  open();
  expect(screen.queryByRole('option', { name: /https:.*first/ })).toBeNull();
  expect(screen.getByRole('option', { name: /http:.*first/ })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: /second/ })).toBeInTheDocument();
});
