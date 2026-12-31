import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { blankScope } from '../assistant/state';
import { extendTopic, type Topic } from '../assistant/topics';
import Conversation from '../components/assistant/Conversation';
import { useSandglassStore } from '../store/useSandglassStore';

const records = new Map<string, Topic>();
vi.mock('../assistant/topics', async original => ({
  ...await original<typeof import('../assistant/topics')>(),
  saveTopic: async (t: Topic) => records.set(t.id, t),
  listTopics: async () => [...records.values()],
  removeTopic: async (id: string) => records.delete(id),
}));

const key = 'sandglass.assistant.window.v1';
const box = { left: 150, top: 120, width: 480, height: 440 };
const store = useSandglassStore.getState();
const mount = () => render(<Conversation launch={{ scope: blankScope() }} visible quiet={false} paused/>);
const dialog = () => screen.getByRole('dialog', { name: '沙雀对话' });
const button = (name: string) => screen.getByRole('button', { name });
const click = async (name: string) => act(async () => { fireEvent.click(button(name)); });
const history = () => screen.getByRole('region', { name: '历史对话' });
const input = () => screen.getByLabelText('向项目助理提问');
function seed(title: string) {
  const topic = extendTopic(undefined, { question: title, text: '回答' + title, scope: blankScope(), time: Date.now(), sources: [] });
  records.set(topic.id, topic);
  return topic;
}
function expectBox(expected: Partial<typeof box>) {
  const style = dialog().style;
  for (const [name, value] of Object.entries(expected)) expect(style.getPropertyValue(name)).toBe(value + 'px');
}
function drag(selector: string, x: number, y: number) {
  const target = document.querySelector(selector)!;
  fireEvent.pointerDown(target, { button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(target, { clientX: 100 + x, clientY: 100 + y });
  fireEvent.pointerUp(target);
}
beforeEach(() => {
  vi.stubGlobal('innerWidth', 1024);
  vi.stubGlobal('innerHeight', 768);
  vi.stubGlobal('PointerEvent', MouseEvent);
  localStorage.setItem(key, JSON.stringify(box));
});
afterEach(() => {
  cleanup();
  records.clear();
  vi.unstubAllGlobals();
  useSandglassStore.setState(store, true);
});

it.each([
  ['w', 170, 120, 460, 440], ['e', 150, 120, 500, 440],
  ['n', 150, 150, 480, 410], ['s', 150, 120, 480, 470],
  ['nw', 170, 150, 460, 410], ['ne', 150, 150, 500, 410],
  ['sw', 170, 120, 460, 470], ['se', 150, 120, 500, 470],
] as const)('从 %s 缩放，固定对边并保存', (edge, left, top, width, height) => {
  mount();
  drag('[data-edge=' + edge + ']', 20, 30);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ left, top, width, height });
  expectBox({ left, top, width, height });
});

it('拖移、缩至下限、重挂载、双击或按钮放大还原，视口变化不改写偏好', async () => {
  const view = mount();
  drag('.as-head', 100, 70);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...box, left: 250, top: 190 });
  drag('[data-edge=nw]', 999, 999);
  const saved = { left: 350, top: 270, width: 380, height: 360 };
  expectBox(saved);
  view.unmount();
  const reopened = mount();
  expectBox(saved);
  await click('放大对话窗');
  expectBox({ left: 12, top: 58, width: 1000, height: 692 });
  expect(document.querySelector('.as-resize')).toBeNull();
  await click('还原窗口大小');
  expectBox(saved);
  const head = document.querySelector('.as-head')!;
  await act(async () => { fireEvent.doubleClick(head); });
  expect(dialog()).toHaveAttribute('data-full');
  fireEvent.doubleClick(head);
  expectBox(saved);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 400);
  fireEvent(window, new Event('resize'));
  const small = { left: 12, top: 58, width: 366, height: 324 };
  expectBox(small);
  reopened.unmount();
  mount();
  expectBox(small);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(saved);
});

it.each(['bad json', '{"width":"530","height":360,"left":10,"top":80}'])('无效偏好 %s 使用稳定默认尺寸', value => {
  localStorage.setItem(key, value);
  mount();
  expectBox({ width: 480, height: 620 });
  drag('.as-head', -999, -999);
  expectBox({ left: 12, top: 58 });
});

it('第一问自动保存，重开后窄窗选中话题返回对话，确认删除当前话题后留在历史', async () => {
  const view = mount();
  fireEvent.change(input(), { target: { value: '我有哪些项目' } });
  await click('提问');
  expect(records.size).toBe(1);
  expect(dialog().querySelector('.as-title')).toHaveTextContent('我有哪些项目');
  view.unmount();
  mount();
  await click('历史话题');
  expect(input()).not.toBeVisible();
  await click('我有哪些项目');
  expect(screen.queryByLabelText('搜索对话')).toBeNull();
  expect(dialog().querySelector('.as-msg-user > .as-bubble-user')).toHaveTextContent('我有哪些项目');
  expect(dialog().querySelector('.as-msg-assistant .as-byline')).toHaveTextContent('本机规则');
  await click('历史话题');
  expect(button('我有哪些项目')).toHaveAttribute('aria-current', 'true');
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  useSandglassStore.setState({ requestConfirm: confirm });
  await click('删除「我有哪些项目」');
  expect(records.size).toBe(1);
  await click('删除「我有哪些项目」');
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true, message: '我有哪些项目' }));
  expect(records.size).toBe(0);
  expect(history()).toBeVisible();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(input()).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
});

it('720px 起双栏常驻，切换保留草稿和阅读位置，可折叠，再缩窄回到单栏', async () => {
  seed('甲');
  seed('乙');
  localStorage.setItem(key, JSON.stringify({ ...box, width: 720 }));
  mount();
  await screen.findByRole('button', { name: '甲' });
  expect(input()).toHaveFocus();
  await click('甲');
  expect(history()).toBeVisible();
  fireEvent.change(input(), { target: { value: '还没发送' } });
  const body = document.querySelector('.as-body')!;
  body.scrollTop = 74;
  fireEvent.scroll(body);
  await click('乙');
  expect(button('乙')).toHaveAttribute('aria-current', 'true');
  expect(input()).toHaveValue('');
  expect(screen.getByText('回答乙')).toBeVisible();
  await click('甲');
  expect(input()).toHaveValue('还没发送');
  expect(body.scrollTop).toBe(74);
  await click('历史话题');
  expect(screen.queryByLabelText('搜索对话')).toBeNull();
  await click('历史话题');
  expect(history()).toBeVisible();
  drag('[data-edge=e]', -10, 0);
  expect(screen.queryByLabelText('搜索对话')).toBeNull();
  await click('历史话题');
  await click('乙');
  expect(screen.queryByLabelText('搜索对话')).toBeNull();
  expect(screen.getByText('回答乙')).toBeVisible();
});

it('宽窗即时同步，置顶、归档及恢复，行内改名保护输入法，删除当前话题清空右栏', async () => {
  seed('乙');
  mount();
  await click('放大对话窗');
  fireEvent.change(input(), { target: { value: '甲' } });
  await click('提问');
  expect(button('甲')).toHaveAttribute('aria-current', 'true');
  await click('置顶「甲」');
  await click('置顶');
  expect(screen.queryByRole('button', { name: '乙' })).toBeNull();
  await click('取消置顶「甲」');
  expect(screen.queryByRole('button', { name: '甲' })).toBeNull();
  await click('全部');
  await click('管理「甲」');
  await click('重命名');
  const field = within(history()).getByLabelText('话题名称');
  fireEvent.change(field, { target: { value: '甲方' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  expect(field).toHaveFocus();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(button('甲')).toBeVisible();
  await click('管理「甲」');
  await click('重命名');
  const next = screen.getByLabelText('话题名称');
  fireEvent.change(next, { target: { value: '甲方' } });
  await act(async () => { fireEvent.keyDown(next, { key: 'Enter' }); });
  expect(dialog().querySelector('.as-title')).toHaveTextContent('甲方');
  await click('管理「甲方」');
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '归档' }).find(b => !history().contains(b))!); });
  expect(screen.queryByRole('button', { name: '甲方' })).toBeNull();
  await click('归档 1');
  expect(button('甲方')).toHaveAttribute('aria-current', 'true');
  await click('管理「甲方」');
  await click('恢复');
  await click('全部');
  useSandglassStore.setState({ requestConfirm: async () => true });
  await click('删除「甲方」');
  expect(history()).toBeVisible();
  expect(button('乙')).toBeVisible();
  expect(input()).toHaveValue('');
  expect(screen.queryByRole('article')).toBeNull();
});

it('搜索可一键清空并留在输入框，窄窗与宽窗的历史按钮如实标出展开状态', async () => {
  seed('甲');
  seed('乙');
  mount();
  expect(button('历史话题')).toHaveAttribute('aria-expanded', 'false');
  await click('历史话题');
  const search = screen.getByLabelText('搜索对话');
  expect(screen.queryByRole('button', { name: '清空搜索' })).toBeNull();
  fireEvent.change(search, { target: { value: '甲' } });
  expect(screen.queryByRole('button', { name: '乙' })).toBeNull();
  await click('清空搜索');
  expect(search).toHaveValue('');
  expect(search).toHaveFocus();
  expect(button('乙')).toBeVisible();
  await click('放大对话窗');
  expect(button('历史话题')).toHaveAttribute('aria-expanded', 'true');
});

it('草案里的原话和提问用同一种气泡，从菜单打开时不重复草案类型', async () => {
  mount();
  fireEvent.change(input(), { target: { value: '帮我拆解一下任务' } });
  await click('提问');
  const planning = () => screen.getByRole('region', { name: '规划工作区' });
  expect(planning().querySelector('.as-msg-user > .as-bubble-user')).toHaveTextContent('帮我拆解一下任务');
  await click('不用了');
  fireEvent.change(input(), { target: { value: '' } });
  await click('草拟计划或引用资料');
  await click('拆任务');
  expect(planning().querySelector('.as-bubble-user')).toBeNull();
});

it('会话窗配色只取主题令牌', () => {
  const css = readFileSync('src/components/assistant/assistant.css', 'utf8');
  expect(css.replaceAll('#000', '').match(/#[\da-f]{3,8}\b/gi)).toBeNull();
});
