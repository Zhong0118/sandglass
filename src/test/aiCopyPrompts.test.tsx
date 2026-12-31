import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OverdueTriageDialog } from '../components/OverdueTriageDialog';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { PhaseReportDialog } from '../components/PhaseReportButton';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildOverdueTriageAiPrompt, buildPhaseReportAiPrompt, buildWeeklyReportAiPrompt } from '../utils/aiCopyPrompts';
import { todayIso } from '../utils/date';
import { ReviewWeek } from '../views/review/ReviewWeek';
import { agentFixture } from './agentFixture';

const initial = useSandglassStore.getState();
const { data, yesterday } = agentFixture();
const project = data.projects[0];
const task = { ...data.tasks[0], dueDate: yesterday, notes: '不应复制的备注' };
const today = todayIso();
const hidden = { ...data.notes[0], id: 'private', private: true, title: '保密标题', content: '保密正文', updatedAt: Date.now() };
data.notes[0].updatedAt = Date.now();
data.notes.push(hidden);
project.deliverables[1].records![1].notes.push({ id: hidden.id, title: '保密旧标题' });
project.localPaths = [{ id: 'file', label: '/Users/secret/稿件.pdf', path: '/Users/secret/稿件.pdf', kind: 'file' }];
project.links = [{ id: 'url', label: '公开链接', url: 'https://example.org/paper', kind: 'doc' }];
const writeText = vi.fn<(text: string) => Promise<void>>();
const showToast = vi.fn();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  showToast.mockClear();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  useSandglassStore.setState({ ...data, showToast });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSandglassStore.setState(initial, true);
});

async function copy(label: string) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制给 AI' })); });
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining('已复制' + label + ' AI 提示词'));
  const prompt = writeText.mock.calls[0][0];
  expect(prompt).not.toMatch(/保密|secret|不应复制/);
  return prompt;
}

it('周报提示词保留完整事实，区分进展和建议', () => {
  const facts = '# 周报\n\n- 完成 2 项\n- 实验/评估任务 2/3';
  const text = buildWeeklyReportAiPrompt(facts, 12, '03-16 – 03-22');
  expect(text).toMatch(/第 12 周（03-16 – 03-22）.*\n只基于下方事实改写，不编造/);
  expect(text).toMatch(/导师或团队[\s\S]*自用复盘[\s\S]*下周重点建议/);
  expect(text.endsWith(facts)).toBe(true);
  expect(buildWeeklyReportAiPrompt('草稿在 C:\\secret\\目录\\稿件.pdf', 1, '本周')).not.toContain('secret');
});

it('周报卡和导出菜单复制同一份过滤后的周报，个人周报保留原笔记', async () => {
  const action = document.createElement('div');
  document.body.appendChild(action);
  try {
    render(<PageHeaderSlotsContext.Provider value={{ action, title: null, status: null }}>
      <ReviewWeek start={yesterday} today={today}/>
    </PageHeaderSlotsContext.Provider>);
    expect(screen.getByText(/保密标题/)).toBeInTheDocument();
    const prompt = await copy('周报');
    expect(prompt).toContain('评审意见');
    expect(prompt).toContain(yesterday);
    fireEvent.click(screen.getByRole('button', { name: '导出' }));
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: '复制给 AI（提示词）' })); });
    expect(writeText.mock.calls).toEqual([[prompt], [prompt]]);
  } finally { action.remove(); }
});

it('阶段和项目提示词同时裁剪隐私关联与历史验收单，不改动本人的资料', () => {
  for (const phase of [task.milestoneId, null]) {
    const text = buildPhaseReportAiPrompt(project, data.tasks, data.focusSessions, phase, data.notes, false);
    expect(text).toMatch(/阶段复盘[\s\S]*对外汇报[\s\S]*风险[\s\S]*不编造/);
    expect(text).toContain('评审意见');
    expect(text).toContain('稿件.pdf');
    expect(text).not.toMatch(/保密|secret|https:/);
  }
  expect(project.deliverables[1].records![1].notes[0].title).toBe('保密旧标题');
});

it('阶段汇报按勾选附上网页链接，复制提示词后关闭', async () => {
  const close = vi.fn();
  render(<PhaseReportDialog project={project} milestoneId={task.milestoneId} close={close}/>);
  expect(screen.getByText(/保密旧标题/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(await copy('阶段汇报')).toContain('https://example.org/paper');
  expect(close).toHaveBeenCalledOnce();
});

it('剪贴板失败只保存已过滤的提示词，取消保存时保留弹窗', async () => {
  const close = vi.fn();
  writeText.mockRejectedValue(new Error('未授权'));
  const save = vi.spyOn(desktopBridge, 'saveTextFile').mockResolvedValueOnce(null).mockResolvedValueOnce('report.md');
  render(<PhaseReportDialog project={project} milestoneId={null} close={close}/>);
  const press = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制给 AI' })); });
  await press();
  expect(close).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
  await press();
  expect(save.mock.calls[1][1]).toBe(writeText.mock.calls[1][0]);
  expect(save.mock.calls[1][1]).not.toMatch(/保密|secret/);
  expect(showToast).toHaveBeenCalledWith('已保存项目汇报 AI 提示词');
  expect(close).toHaveBeenCalledOnce();
});

it('逾期按项目列出阶段、原期限、顺延、等待、估时和剩余步骤，只取必要字段', () => {
  const waiting = { ...task, waitingFor: '不应复制的人名', deferCount: 3, estimatedMinutes: 25, estimateSource: 'manual' as const,
    subtasks: [true, false].map(done => ({ id: String(done), title: '不应复制的子步骤', done })) };
  const text = buildOverdueTriageAiPrompt([{ project, tasks: [waiting] },
    { project: null, tasks: [{ ...task, title: '整理 A/B 对照组 /Users/secret/文档', projectId: null }] }], today);
  expect(text).toContain('今天立刻推进 / 拆小 / 改期 / 建议放弃');
  expect(text).toContain('## 论文');
  expect(text).toContain(project.milestones.find(m => m.id === task.milestoneId)!.title);
  expect(text).toContain(`原截止日 ${yesterday} · 逾期 1 天 · 顺延 3 次 · 等待中 · 预估 25 分钟 · 未完成子步骤 1 个`);
  expect(text).toContain('## 无项目');
  expect(text).toContain('整理 A/B 对照组');
  expect(text).not.toMatch(/不应复制|secret|保密/);
});

it('逾期弹窗复制全部分页，清空后隐藏入口', async () => {
  const tasks = Array.from({ length: 51 }, (_, i) => ({ ...task, id: String(i), title: '任务' + i }));
  useSandglassStore.setState({ triageOpen: true, tasks });
  render(<OverdueTriageDialog/>);
  expect(screen.queryByText('任务50')).toBeNull();
  expect(await copy('逾期整理')).toContain('任务50');
  act(() => useSandglassStore.setState({ tasks: [] }));
  expect(screen.queryByRole('button', { name: '复制给 AI' })).toBeNull();
});
