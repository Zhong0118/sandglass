import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAssistant } from '../assistant/state';
import { historyTopic, listTopics, saveTopic } from '../assistant/topics';
import Conversation from '../components/assistant/Conversation';
import { runModel } from '../platform/assistantModel';
import { inspectMaterial, type Preview } from '../platform/materials';
import { useSandglassStore } from '../store/useSandglassStore';
import { agentFixture } from './agentFixture';

vi.mock('../platform/assistantModel', () => ({ runModel: vi.fn(), listModels: vi.fn(async () => []) }));
vi.mock('../platform/materials', async original => ({
  ...await original<typeof import('../platform/materials')>(), inspectMaterial: vi.fn(),
}));
vi.mock('../assistant/topics', async original => ({
  ...await original<typeof import('../assistant/topics')>(), saveTopic: vi.fn(async () => 'saved'), listTopics: vi.fn(async () => []),
}));

const base = useAssistant.getState();
const store = useSandglassStore.getState();
const { data, projectId } = agentFixture();
const [project, other] = data.projects;
project.title = '论文研究';
const file = { id: 'one', label: '审稿.txt', path: '/private/审稿.txt', kind: 'file' as const };
project.localPaths = [file, { ...file, id: 'two', path: '/private/修订.md', label: 'C:\\private\\修订.md' },
  { ...file, id: 'folder', kind: 'folder', label: '私人文件夹' }];
project.deliverables[0].materialRefs = [{ id: file.id, evidence: true }];
other.localPaths = [{ ...file, label: '范围外.txt' }];
const scope = { projects: [projectId], notes: [] };
const config = { ...base.prefs.config, endpoint: 'http://localhost/v1', model: 'test' };
const inspect = vi.mocked(inspectMaterial);
const run = vi.mocked(runModel);
const text = (text: string): Preview => ({ kind: 'text', text, truncated: false });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const fill = (value: string) => fireEvent.change(screen.getByLabelText('向项目助理提问'), { target: { value } });
const refs = () => { click('草拟计划或引用资料'); click('引用项目或笔记'); };
const engine = (name: string) => { click('回答方式'); click(name); };
function mount(model = true, projects = scope.projects) {
  const launch = { scope: { projects, notes: [] } };
  const view = (visible: boolean) => <Conversation launch={launch} visible={visible} quiet={false} paused />;
  const { rerender } = render(view(true));
  if (model) engine('AI 模型');
  return (visible: boolean) => rerender(view(visible));
}
async function pick(name = /审稿.txt/) {
  refs();
  await act(async () => { click(name); });
}
function preview() {
  if (!document.querySelector('.as-inspect')) click('查看发送内容');
  return document.querySelector('pre')!.textContent!;
}
function cleared() {
  expect(preview()).not.toMatch(/授权本地资料正文|仅本轮秘密/);
  expect(screen.queryByLabelText('移除本地资料')).toBeNull();
}
beforeEach(() => {
  useSandglassStore.setState({ ...store, ...data, phase: 'ready' });
  useAssistant.setState({ ...base, prefs: { ...base.prefs, mode: 'model', config } }, true);
  inspect.mockImplementation(async target => text(target.id === 'one' ? '仅本轮秘密' : '第二份正文'));
  run.mockResolvedValue({ text: '回答完成', tokens: 1 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSandglassStore.setState(store, true);
  useAssistant.setState(base, true);
});

it('本机禁用，引用项目和检索笔记都不读文件，只显示范围内单个文件', async () => {
  mount(false);
  fill('@');
  expect(screen.getByText('切到自有模型后可读本地资料')).toBeVisible();
  expect(button(/审稿.txt/)).toBeDisabled();
  expect(screen.queryByText('范围外.txt')).toBeNull();
  expect(screen.queryByText('私人文件夹')).toBeNull();
  fireEvent.keyDown(screen.getByLabelText('查找项目或笔记'), { key: 'Escape' });
  engine('AI 模型');
  click('查看发送内容');
  click('按需检索关联笔记');
  fill('项目进展如何');
  await act(async () => { click('发送'); });
  expect(inspect).not.toHaveBeenCalled();
  expect(run.mock.calls[0][1]).not.toContain('授权本地资料正文');
});

it('本机规则下方向键跳过本地资料，切到模型后可用键盘选中', async () => {
  mount(false);
  refs();
  const search = screen.getByLabelText('查找项目或笔记');
  const active = () => document.getElementById(search.getAttribute('aria-activedescendant') ?? '');
  const press = (key: string) => fireEvent.keyDown(search, { key });
  expect(active()).toHaveTextContent('论文研究');
  press('ArrowUp');
  expect(active()).toHaveTextContent('评审意见');
  press('ArrowDown');
  expect(active()).toHaveTextContent('论文研究');
  fireEvent.change(search, { target: { value: '审稿' } });
  expect(button(/审稿.txt/)).toBeDisabled();
  expect(active()).toBeNull();
  press('ArrowDown');
  press('Enter');
  expect(active()).toBeNull();
  expect(screen.queryByText(/读取中/)).toBeNull();
  press('Escape');
  engine('AI 模型');
  refs();
  const list = document.getElementById('as-references')!;
  expect(screen.getByText('本地资料 · 单份 · 仅本轮').nextElementSibling).toBe(button(/审稿.txt/));
  expect(list).toContainElement(screen.getByText('本地资料 · 单份 · 仅本轮'));
  fireEvent.change(screen.getByLabelText('查找项目或笔记'), { target: { value: '审稿' } });
  await act(async () => { fireEvent.keyDown(screen.getByLabelText('查找项目或笔记'), { key: 'Enter' }); });
  expect(inspect).toHaveBeenCalledOnce();
});

it('历史重开未保存的回答只留参考标记，不给复制', async () => {
  mount();
  await pick();
  fill('概括主要观点');
  await act(async () => { click('发送'); });
  expect(button('复制回复')).toBeInTheDocument();
  expect(saveTopic).toHaveBeenCalledOnce();
  const saved = vi.mocked(saveTopic).mock.calls[0][0];
  expect(saved.turns[0]).toMatchObject({ question: '概括主要观点', attachedMaterial: { label: '审稿.txt' } });
  expect(JSON.stringify(saved)).not.toMatch(/回答完成|仅本轮秘密|private/);
  vi.mocked(listTopics).mockResolvedValueOnce([historyTopic(saved)]);
  click('新话题');
  await act(async () => { click('历史话题'); });
  fireEvent.click(document.querySelector('.as-topic')!);
  expect(screen.getByText('为保护本地资料，本轮回答未保存。')).toBeVisible();
  expect(screen.getByText(/本轮曾参考本地资料《审稿.txt》/)).toBeVisible();
  expect(screen.queryByText('回答完成')).toBeNull();
  expect(screen.queryByRole('button', { name: '复制回复' })).toBeNull();
});

it('双栏置顶只改话题信息，当前资料回答仍能阅读，历史搜索和重开都不带正文', async () => {
  mount();
  await act(async () => { click('放大对话窗'); });
  await pick();
  fill('概括主要观点');
  run.mockResolvedValueOnce({ text: '模型复述仅本轮秘密', tokens: 2 });
  await act(async () => { click('发送'); });
  await act(async () => { click('置顶「概括主要观点」'); });
  expect(screen.getByText('模型复述仅本轮秘密')).toBeVisible();
  expect(vi.mocked(saveTopic).mock.calls[1][0].pinned).toBe(true);
  expect(JSON.stringify(vi.mocked(saveTopic).mock.calls)).not.toMatch(/仅本轮秘密|private/);
  const search = screen.getByLabelText('搜索对话');
  fireEvent.change(search, { target: { value: '仅本轮秘密' } });
  expect(screen.getByLabelText('历史对话')).toHaveTextContent('没有匹配的话题');
  fireEvent.change(search, { target: { value: '' } });
  click('概括主要观点');
  expect(screen.queryByText('模型复述仅本轮秘密')).toBeNull();
  expect(screen.getByText('为保护本地资料，本轮回答未保存。')).toBeVisible();
});

it('全局选文件后归属项目，预览逐字匹配首次发送，回答后清除，保存和追问不带复述', async () => {
  mount(true, []);
  await pick();
  expect(inspect).toHaveBeenCalledWith({ projectId, id: file.id, root: file.path, relative: '' }, 'inspect');
  fill('概括主要观点');
  const prompt = preview();
  expect(button('移除引用 · 论文研究')).toBeVisible();
  expect(screen.getByText(/TEXT · 约 5 字/)).toBeVisible();
  expect(screen.getByText('仅本轮发送，用完即清不落盘')).toBeVisible();
  expect(prompt).toContain('仅本轮秘密');
  expect(prompt).toContain('待审表格');
  expect(prompt).not.toMatch(/private|另一个项目的表格/);
  run.mockResolvedValueOnce({ text: '模型复述仅本轮秘密', tokens: 2 });
  await act(async () => { click('发送'); });
  expect(run.mock.calls[0][1]).toBe(prompt);
  expect(screen.getByText(/本轮曾参考本地资料《审稿.txt》/)).toBeVisible();
  expect(screen.getByText('模型复述仅本轮秘密')).toBeVisible();
  cleared();
  expect(JSON.stringify(vi.mocked(saveTopic).mock.calls[0])).not.toMatch(/private|仅本轮秘密/);
  expect(JSON.stringify(localStorage)).not.toContain('仅本轮秘密');
  expect(JSON.stringify(useSandglassStore.getState())).not.toContain('仅本轮秘密');
  fill('继续');
  await act(async () => { click('发送'); });
  expect(run.mock.calls[1][1]).not.toMatch(/授权本地资料正文|仅本轮秘密/);
  expect(inspect).toHaveBeenCalledOnce();
});

it('读取中阻止发送，改选后丢弃迟到结果，眼睛里可直接移除', async () => {
  mount();
  let finish!: (value: Preview) => void;
  inspect.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await pick();
  fill('读取');
  expect(button('发送')).toBeDisabled();
  fireEvent.keyDown(screen.getByLabelText('向项目助理提问'), { key: 'Enter' });
  expect(run).not.toHaveBeenCalled();
  await pick(/修订.md/);
  await act(async () => finish(text('旧文件')));
  expect(preview()).toContain('第二份正文');
  expect(preview()).not.toMatch(/旧文件|private/);
  click('移除本地资料');
  cleared();
});

it('浏览器读取失败只提示桌面端，不自动发送', async () => {
  mount();
  inspect.mockRejectedValueOnce('desktop');
  await pick();
  expect(screen.getByText('请在流沙桌面端查看本地材料')).toBeVisible();
  expect(run).not.toHaveBeenCalled();
  cleared();
});

it('失败和手动停止都保留同一授权，重试成功才清除', async () => {
  mount();
  await pick();
  fill('详细解释');
  run.mockRejectedValueOnce(new Error('发送失败'));
  await act(async () => { click('发送'); });
  expect(preview()).toContain('仅本轮秘密');
  run.mockImplementationOnce(() => new Promise(() => {}));
  click('发送');
  click('停止');
  expect(run.mock.calls[1][3].aborted).toBe(true);
  expect(preview()).toContain('仅本轮秘密');
  fill('简短概括');
  await act(async () => { click('发送'); });
  expect(run.mock.calls[2][1]).toContain('仅本轮秘密');
  expect(inspect).toHaveBeenCalledOnce();
  cleared();
});

it('补查后模型发送失败仍能用同一份资料重试', async () => {
  mount();
  await pick();
  fill('概括并核对');
  run.mockResolvedValueOnce({ text: '', tokens: 2, toolCalls: [{ name: 'projects', arguments: {} }] })
    .mockRejectedValueOnce(new Error('网络断开'));
  await act(async () => { click('发送'); });
  expect(screen.getByText('网络断开')).toBeVisible();
  expect(preview()).toContain('仅本轮秘密');
  await act(async () => { click('发送'); });
  expect(inspect).toHaveBeenCalledOnce();
  cleared();
});

it.each(['移除引用', '移除文件', '删除项目', '解绑', '改路径', '改目录', '切服务', '收起'])('%s 立即撤权，停止在途回答并忽略迟到输出', async action => {
  const visible = mount();
  await pick();
  fill('简要概括');
  let finish!: (value: { text: string; tokens: number }) => void;
  run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  click('发送');
  const [, , delta, signal] = run.mock.calls[0];
  act(() => delta('未完答复'));
  if (action === '移除引用' || action === '移除文件') {
    click('查看发送内容');
    click(action === '移除引用' ? '移除引用 · 论文研究' : '移除本地资料');
  } else if (action === '切服务') {
    act(() => useAssistant.setState({ prefs: { ...useAssistant.getState().prefs, config: { ...config, endpoint: 'http://other/v1' } } }));
  } else if (action === '收起') {
    visible(false);
    visible(true);
  } else {
    const localPaths = action === '解绑' ? [] : action === '改路径' ? [{ ...file, path: '/new' }] : [{ ...file, kind: 'folder' as const }];
    act(() => useSandglassStore.setState({ projects: action === '删除项目' ? [other] : [{ ...project, localPaths }, other] }));
  }
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ text: '迟到答复', tokens: 1 }));
  expect(screen.queryByText(/未完答复|迟到答复/)).toBeNull();
  cleared();
});

it.each(['本机规则', '临时模型', '新话题', '历史话题'])('%s 清除已读取文件', async action => {
  mount();
  fill('进展');
  await act(async () => { click('发送'); });
  await pick();
  if (action === '本机规则') {
    engine('本机规则');
    engine('AI 模型');
  } else if (action === '临时模型') {
    engine('选择对话模型');
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'other' } });
    click('使用此模型');
  } else if (action === '新话题') click(action);
  else {
    await act(async () => { click(action); });
    click('返回对话');
  }
  cleared();
});
