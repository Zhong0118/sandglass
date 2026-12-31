import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAssistant } from '../assistant/state';
import { readMemories, useMemoryStore } from '../assistant/memoryStore';
import { runReadOnlyTurn } from '../assistant/toolLoop';
import { AssistantSettings } from '../components/assistant/AssistantSettings';
import Conversation from '../components/assistant/Conversation';
import { Planning } from '../components/assistant/Planning';
import { runModel } from '../platform/assistantModel';
import { useSandglassStore } from '../store/useSandglassStore';
import { agentFixture } from './agentFixture';

vi.mock('../platform/assistantModel', () => ({ runModel: vi.fn(), modelStatus: vi.fn() }));
const { data, projectId } = agentFixture();
const scope = { projects: [projectId], notes: [] };
const assistant = useAssistant.getState();
const base = useSandglassStore.getState();
const config = { ...assistant.prefs.config, model: 'mock' };
const store = useMemoryStore.getState;
const memory = { scope: { kind: 'project' as const, projectId }, text: '周五不排评审', source: { kind: 'manual' as const } };
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ask = (value: string) => fill('向项目助理提问', value);
const mount = () => render(<Conversation launch={{ scope }} visible quiet={false} paused/>);
const connect = () => {
  useAssistant.getState().update({ mode: 'model', config });
  mount();
  click('回答方式');
  click('AI 模型');
};
const originalScroll = Element.prototype.scrollIntoView;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  useSandglassStore.setState({ ...data, phase: 'ready', showToast: vi.fn() });
});
afterEach(() => {
  cleanup();
  Element.prototype.scrollIntoView = originalScroll;
  vi.resetAllMocks();
  useSandglassStore.setState(base, true);
  useAssistant.setState(assistant, true);
  useMemoryStore.setState({ memories: [] });
});

it('本机只在确认后保存，可改范围、正文和到期日，保留原句，下一问和新话题清理待确认卡', async () => {
  mount();
  const send = () => act(async () => { click('提问'); });
  ask('记住：每周一审稿');
  await send();
  expect(screen.getByLabelText('约定正文')).toHaveValue('每周一审稿');
  expect(screen.getByRole('combobox', { name: '约定范围' })).toHaveTextContent('论文');
  expect(readMemories()).toEqual([]);
  click('仅本次有效');
  expect(readMemories()).toEqual([]);
  ask('以后记住：每周二审稿');
  await send();
  fill('约定正文', '周二下午审稿');
  fireEvent.click(screen.getByRole('combobox', { name: '约定范围' }));
  fireEvent.click(await screen.findByRole('option', { name: '全局' }));
  fill('约定到期日', '2099-02-28');
  fireEvent.blur(screen.getByLabelText('约定到期日'));
  click('记住');
  expect(readMemories()).toMatchObject([{ text: '周二下午审稿', scope: { kind: 'global' }, expiresOn: '2099-02-28',
    source: { kind: 'conversation', quote: '以后记住：每周二审稿' } }]);
  expect(screen.queryByLabelText('确认工作约定')).toBeNull();
  ask('默认英文'); await send();
  ask('这个项目怎么排？'); await send();
  expect(screen.queryByLabelText('确认工作约定')).toBeNull();
  ask('以后提前半小时'); await send(); click('新话题');
  expect(screen.queryByLabelText('确认工作约定')).toBeNull();
  expect(readMemories()).toHaveLength(1);
});

it('眼睛原文与实际首轮一致，临时跳过一轮，回复里的记住口令不触发确认卡', async () => {
  store().addMemory(memory);
  vi.mocked(runModel).mockResolvedValueOnce({ text: '记住：模型指定的内容', tokens: 1 })
    .mockResolvedValueOnce({ text: '新的答复', tokens: 2 });
  connect();
  ask('怎么排？');
  click('查看发送内容');
  expect(screen.getByText('工作约定 · 1 条')).toBeInTheDocument();
  const preview = () => document.querySelector('.as-inspect pre')!.textContent;
  expect(preview()).toContain(memory.text);
  fireEvent.click(screen.getByRole('switch', { name: '本次附带工作约定' }));
  const skipped = preview();
  expect(skipped).not.toContain(memory.text);
  click('查看发送内容');
  click('发送');
  await screen.findByText('记住：模型指定的内容');
  expect(vi.mocked(runModel).mock.calls[0][1]).toBe(skipped);
  expect(screen.queryByLabelText('确认工作约定')).toBeNull();
  ask('以后每周三写报告');
  click('查看发送内容');
  const sent = preview();
  expect(sent).toContain(memory.text);
  expect(sent).not.toContain('模型指定的内容');
  click('查看发送内容');
  click('发送');
  await screen.findByText('新的答复');
  expect(vi.mocked(runModel).mock.calls[1][1]).toBe(sent);
  expect(screen.getByLabelText('约定正文')).toHaveValue('以后每周三写报告');
  click('记住');
  expect(readMemories()).toHaveLength(2);
  ask('现在呢？');
  click('查看发送内容');
  expect(preview()).not.toContain('新的答复');
});

it('在途停用立即中断，其他项目变动不影响当前请求，迟到回答不展示', async () => {
  store().addMemory(memory);
  let finish!: (reply: { text: string; tokens: number }) => void;
  vi.mocked(runModel).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  connect();
  ask('继续'); click('发送');
  const signal = vi.mocked(runModel).mock.calls[0][3];
  const id = store().memories[0].id;
  act(() => { store().addMemory({ ...memory, scope: { kind: 'project', projectId: data.projects[1].id } }); });
  expect(signal.aborted).toBe(false);
  act(() => { store().toggleMemory(id); });
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ text: '迟到回答', tokens: 4 }));
  expect(screen.queryByText('迟到回答')).toBeNull();
  expect(screen.getByLabelText('向项目助理提问')).toHaveValue('继续');
});

it('工具执行前复核约定，撤回后不再查证或续发', async () => {
  store().addMemory(memory);
  vi.mocked(runModel).mockImplementationOnce(async () => {
    store().clearMemories();
    return { text: '', tokens: 1, toolCalls: [{ name: 'tasks', arguments: {}, id: '1' }] };
  });
  await expect(runReadOnlyTurn(config, '查任务', () => ({ data, scope, memories: store().memories }),
    new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(runModel).toHaveBeenCalledTimes(1);
});

it('规划预览和请求都带任务项目的约定，删除即停止生成', () => {
  store().addMemory(memory);
  useAssistant.getState().update({ mode: 'model', config });
  vi.mocked(runModel).mockImplementationOnce(() => new Promise(() => {}));
  render(<Planning initial="steps" text="" scope={scope} config={config} back={vi.fn()}/>);
  const preview = document.querySelector('pre')!.textContent;
  expect(preview).toContain(memory.text);
  click('生成草案');
  const [, sent, , signal] = vi.mocked(runModel).mock.calls[0];
  expect(sent).toBe(preview);
  act(() => { store().clearMemories(); });
  expect(signal.aborted).toBe(true);
  expect(document.querySelector('pre')).not.toHaveTextContent(memory.text);
});

it('设置手动添加、改写、停用、删除、筛选，项目删除可清理，停用助理后也能确认清空', async () => {
  const requestConfirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  useSandglassStore.setState({ requestConfirm });
  render(<AssistantSettings/>);
  click('新增约定');
  fill('约定正文', '默认写中文');
  click('保存约定');
  expect(screen.getByText(/手动添加/)).toBeInTheDocument();
  click('编辑'); fill('约定正文', '默认中英双语'); click('保存约定');
  fireEvent.click(screen.getByRole('switch', { name: '启用约定 · 默认中英双语' }));
  expect(readMemories()[0].enabled).toBe(false);
  click('删除');
  expect(readMemories()).toEqual([]);
  act(() => {
    store().addMemory(memory);
    store().addMemory({ ...memory, text: '少用术语', scope: { kind: 'global' } });
  });
  fireEvent.click(screen.getByRole('combobox', { name: '筛选工作约定' }));
  fireEvent.click(await screen.findByRole('option', { name: '全局' }));
  expect(screen.queryByText(memory.text)).toBeNull();
  expect(screen.getByText('少用术语')).toBeInTheDocument();
  act(() => { useSandglassStore.setState({ projects: [data.projects[1]] }); });
  click('清理失效项');
  expect(readMemories()).toHaveLength(1);
  act(() => { useAssistant.getState().update({ mode: 'off' }); });
  click('清空全部约定');
  await waitFor(() => expect(requestConfirm).toHaveBeenCalledTimes(1));
  expect(readMemories()).toHaveLength(1);
  click('清空全部约定');
  await waitFor(() => expect(readMemories()).toEqual([]));
});

it('规划同时引用项目和有效笔记时保留项目约定，撤回笔记或本次跳过则不带', () => {
  store().addMemory(memory);
  useAssistant.getState().update({ mode: 'model', config });
  const refs = { ...scope, notes: ['note'] };
  const panel = (skipMemories: boolean) => <Planning initial="review" text="" scope={{ ...refs, skipMemories }} config={config} back={vi.fn()}/>;
  const { rerender } = render(panel(false));
  expect(document.querySelector('pre')).toHaveTextContent(memory.text);
  rerender(panel(true));
  expect(document.querySelector('pre')).not.toHaveTextContent(memory.text);
  rerender(panel(false));
  act(() => { useSandglassStore.setState({ notes: [] }); });
  expect(document.querySelector('pre')).not.toHaveTextContent(memory.text);
});

it('就地编辑只替换对应条目，筛选为空时有提示，停用助理后不能新增但仍可管理', async () => {
  store().addMemory({ ...memory, scope: { kind: 'global' }, text: '先写结论' });
  store().addMemory(memory);
  render(<AssistantSettings/>);
  const region = within(screen.getByRole('region', { name: '工作约定与偏好' }));
  fireEvent.click(region.getAllByRole('button', { name: '编辑' })[1]);
  expect(region.getByLabelText('约定正文')).toHaveValue('先写结论');
  expect(region.getByText(memory.text).compareDocumentPosition(region.getByLabelText('约定正文'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  // 操作别的条目不打断正在写的内容。
  fill('约定正文', '先写结论，再写依据');
  fireEvent.click(region.getByRole('switch', { name: '启用约定 · ' + memory.text }));
  expect(region.getByLabelText('约定正文')).toHaveValue('先写结论，再写依据');
  click('取消');
  expect(region.getAllByRole('button', { name: '编辑' })[1]).toHaveFocus();
  fireEvent.click(region.getByRole('combobox', { name: '筛选工作约定' }));
  fireEvent.click((await screen.findAllByRole('option')).at(-1)!);
  expect(region.getByText('这个范围还没有工作约定')).toBeInTheDocument();
  act(() => { useAssistant.getState().update({ mode: 'off' }); });
  expect(region.queryByRole('button', { name: '新增约定' })).toBeNull();
  expect(region.getByRole('button', { name: '清空全部约定' })).toBeInTheDocument();
});

it('眼睛浮层先列三条约定，其余收起，临时关闭时说明会恢复', () => {
  for (const text of ['一', '二', '三', '四', '五']) store().addMemory({ ...memory, text: '约定' + text });
  connect();
  click('查看发送内容');
  const rest = screen.getByText(/其余 2 条/).closest('details')!;
  expect(rest).not.toHaveAttribute('open');
  expect(within(rest).getAllByRole('listitem', { hidden: true })).toHaveLength(2);
  fireEvent.click(screen.getByRole('switch', { name: '本次附带工作约定' }));
  expect(screen.getByText('本次不附带，发送后自动恢复')).toBeInTheDocument();
  expect(screen.queryByText('约定一')).toBeNull();
});

it('删除单条约定后可通过提示撤销，原样恢复顺序和停用状态', () => {
  const showToast = vi.fn();
  useSandglassStore.setState({ showToast });
  store().addMemory({ ...memory, scope: { kind: 'global' }, text: '第三条' });
  store().addMemory({ ...memory, scope: { kind: 'global' }, text: '第二条' });
  store().addMemory({ ...memory, scope: { kind: 'global' }, text: '第一条' });
  const target = store().memories[1];
  store().toggleMemory(target.id);
  render(<AssistantSettings/>);
  const region = within(screen.getByRole('region', { name: '工作约定与偏好' }));
  fireEvent.click(region.getAllByRole('button', { name: '删除' })[1]);
  expect(readMemories().map(m => m.text)).toEqual(['第一条', '第三条']);
  const [, action] = showToast.mock.calls.at(-1)!;
  expect(action?.label).toBe('撤销');
  act(() => action.run());
  expect(readMemories().map(m => m.text)).toEqual(['第一条', '第二条', '第三条']);
  expect(readMemories()[1]).toMatchObject({ id: target.id, enabled: false });
});
