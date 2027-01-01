import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/normalize';
import { editNote } from '../domain/noteHistory';
import { getNote } from '../domain/agentApi';
import { noteOutline, noteSummary, noteWords } from '../domain/noteText';
import { lineChanges, slashCommands, slashText, wrapSelection } from '../components/noteCommands';
import { findText, replacements } from '../components/noteSearch';
import { useSandglassStore } from '../store/useSandglassStore';
import { NotesView } from '../views/NotesView';
import { NotePreview } from '../components/NotePreview';
import { noteBody, writeNote } from './writing';

const seed = createSeedSnapshot();
const initial = useSandglassStore.getState();
const note = { ...seed.notes[0], id: 'n', title: '笔记测试', content: '# 标题\n\nCat cat CAT\n\n## 结论', projectId: null, refs: [] };
const current = () => useSandglassStore.getState().notes[0];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const key = (key: string, options = {}) => fireEvent.keyDown(noteBody().contentDOM, { key, ...options });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  useSandglassStore.setState({ ...seed, notes: [note], phase: 'ready', persist: async () => {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSandglassStore.setState(initial, true);
});

it('摘要只保留文字，大纲忽略围栏和缩进代码并保留源行号', () => {
  expect(noteSummary('## **计划**\n- [ ] [关联](#sg/task/id)\n![图片](#sg-image/abc)')).toBe('计划 关联');
  expect(noteSummary('![图片](https://example.org)')).toBe('');
  expect(noteOutline('## **实验**\n~~~\n# 无效\n~~~\n\n    # 示例\n\n### 结论\n#### 详情')).toEqual([
    { level: 2, line: 1, label: '实验' }, { level: 3, line: 8, label: '结论' },
  ]);
  expect(noteWords('你好 world [任务](#sg/task/id)')).toBe(5);
});

it('仅换纸色不写版本、不打断连续编辑、不能解除隐藏或泄漏到 MCP', () => {
  const draft = editNote({ ...note, private: true }, { content: '第一稿' }, 10);
  const changed = editNote(draft, { paper: 'sage' }, 20);
  expect(changed).toMatchObject({ private: true, updatedAt: 10, paper: 'sage' });
  expect(changed.versions).toBe(draft.versions);
  expect(editNote(changed, { content: '定稿' }, 30).versions).toBe(draft.versions);
  const saved = normalizeSnapshot({ ...seed, notes: [changed] });
  expect(saved.notes[0].paper).toBe('sage');
  expect(() => getNote(saved, note.id)).toThrow();
  expect(getNote({ ...seed, notes: [{ ...note, paper: 'ink' }] }, note.id)).not.toHaveProperty('paper');
  expect(normalizeSnapshot(JSON.parse(JSON.stringify(saved).replace('"sage"', '"invalid"'))).notes[0]).not.toHaveProperty('paper');
});

it('格式包裹和取消、行首切换与斜杠过滤', () => {
  const state = EditorState.create({ doc: 'abc', selection: { anchor: 0, head: 3 } });
  const bold = state.update(wrapSelection(state, '**', '**')).state;
  expect(bold.doc.toString()).toBe('**abc**');
  expect(bold.update(wrapSelection(bold, '**', '**')).newDoc.toString()).toBe('abc');
  const lines = EditorState.create({ doc: '# a\n- [x] b', selection: { anchor: 0, head: 11 } });
  expect(lines.update({ changes: lineChanges(lines, '7') }).newDoc.toString()).toBe('1. a\n2. b');
  expect(slashCommands('标题')).toHaveLength(3);
  expect(slashCommands('TABLE')[0].template.split('\n')).toHaveLength(5);
  expect(slashText(slashCommands('日期')[0], new Date(2026, 0, 2).getTime())).toBe('2026-01-02');
  expect(slashText(slashCommands('time')[0], new Date(2026, 0, 2, 5, 4).getTime())).toBe('05:04');
});

it('查找按字面量处理正则符号、非 ASCII 偏移和替换中的美元符号', () => {
  const state = EditorState.create({ doc: 'İA+ a+' });
  const hits = findText(state.doc.toString(), 'a+', false);
  expect(hits).toEqual([{ from: 1, to: 3 }, { from: 4, to: 6 }]);
  expect(state.update({ changes: replacements(hits, '$&') }).newDoc.toString()).toBe('İ$& $&');
  expect(findText('aaa', '', true)).toEqual([]);
});

it('列表显示摘要，Aa 可设全局和本篇纸色并恢复，专注临时收展', () => {
  render(<NotesView />);
  expect(within(screen.getByRole('complementary')).getByText('标题 Cat cat CAT 结论')).toBeInTheDocument();
  click('显示设置');
  click('暖羊皮');
  click('宽屏');
  click('衬线');
  click('大');
  expect(document.querySelector('[data-paper="warm"][data-width="wide"][data-font="serif"][data-size="lg"]')).toBeTruthy();
  click('本篇纸色');
  click('深夜墨纸');
  expect(current().paper).toBe('ink');
  expect(current().versions).toBeUndefined();
  click('跟随全局');
  expect(current()).not.toHaveProperty('paper');
  fireEvent.keyDown(window, { key: 'Escape' });
  key('\\', { metaKey: true });
  expect(screen.getByRole('complementary')).toHaveClass('hidden');
  click('退出专注');
  expect(screen.getByRole('complementary')).not.toHaveClass('hidden');
});

it('斜杠与关联菜单互斥，输入法选词不执行，模板与列表缩进可继续编辑', () => {
  render(<NotesView />);
  writeNote('https://example.com/test');
  expect(screen.queryByRole('listbox')).toBeNull();
  writeNote('/标题');
  key('ArrowDown');
  key('Enter', { keyCode: 229 });
  expect(current().content).toBe('/标题');
  key('Enter');
  expect(current().content).toBe('## ');
  writeNote('/todo');
  key('Enter');
  key('Tab');
  expect(current().content).toBe('  - [ ] ');
  key('Tab', { shiftKey: true });
  expect(current().content).toBe('- [ ] ');
  writeNote('/关联');
  key('Enter');
  expect(screen.getByRole('listbox', { name: '插入关联' })).toBeInTheDocument();
  key('Escape');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('选区浮条与快捷键共享命令，Esc 只关浮条，保留 Mod-K', () => {
  render(<NotesView />);
  const view = noteBody();
  act(() => { view.focus(); view.dispatch({ selection: { anchor: 2, head: 4 } }); });
  click('加粗');
  expect(current().content).toContain('**标题**');
  key('Escape');
  expect(screen.queryByRole('toolbar')).toBeNull();
  key('b', { ctrlKey: true, isComposing: true });
  expect(current().content).toContain('**标题**');
  key('b', { ctrlKey: true });
  expect(current().content).toBe(note.content);
  key('k', { metaKey: true });
  expect(current().content).toBe(note.content);
  key('K', { metaKey: true, shiftKey: true });
  expect(current().content).toContain('[标题](url)');
  key('(');
  expect(current().content).toContain('[(标题)](url)');
});

it.each(['即时', '源码', '分屏'])('%s 查找循环、大小写与单个及全部替换，Esc 归焦正文', mode => {
  render(<NotesView />);
  click(mode);
  key('f', { ctrlKey: true });
  const input = screen.getByLabelText('查找');
  fireEvent.change(input, { target: { value: 'cat' } });
  expect(document.querySelectorAll('.cm-content .sg-hit')).toHaveLength(3);
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(screen.getByText('3/3')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByText('1/3')).toBeTruthy();
  click('区分大小写');
  expect(screen.getByText('1/1')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'h', ctrlKey: true });
  fireEvent.change(screen.getByLabelText('替换为'), { target: { value: 'dog' } });
  click('替换');
  expect(current().content).toContain('Cat dog CAT');
  click('区分大小写');
  click('全部替换');
  expect(current().content).toContain('dog dog dog');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(noteBody().contentDOM).toHaveFocus();
  expect(document.querySelector('.sg-hit')).toBeNull();
});

it('大纲定位源行、阅读只查找且滚到对应标题', () => {
  render(<NotesView />);
  click('大纲');
  click('结论');
  expect(noteBody().state.selection.main.head).toBe(note.content.indexOf('##'));
  click('阅读');
  const heading = screen.getByRole('heading', { name: '结论' });
  heading.scrollIntoView = vi.fn();
  click('结论');
  expect(heading.scrollIntoView).toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'f', metaKey: true, altKey: true });
  fireEvent.change(screen.getByLabelText('查找'), { target: { value: 'cat' } });
  expect(screen.queryByLabelText('展开替换')).toBeNull();
  expect(screen.queryByLabelText('替换为')).toBeNull();
  expect(document.querySelectorAll('mark.sg-hit')).toHaveLength(3);
  click('下一个');
  expect(document.querySelector('mark.sg-current')).toHaveTextContent('cat');
});

it('围栏与提示块即时排版，项目只读预览保留行号、复制及清洗', async () => {
  const content = '```ts\nlet n = 1\n```\n\n> [!TIP]\n> 提示\n\n---\n\n<script>bad()</script>';
  const { unmount } = render(<NotesView />);
  writeNote(content);
  expect(document.querySelectorAll('.sg-code-row')).toHaveLength(3);
  expect(document.querySelector('.sg-code-row')).toHaveAttribute('data-language', 'ts');
  expect(document.querySelectorAll('.sg-quote-row[data-callout="tip"]')).toHaveLength(2);
  expect(document.querySelector('.sg-writing-rule')).toBeTruthy();
  unmount();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  render(<NotePreview note={{ ...note, content }} origin={{ label: '项目' }} />);
  expect(document.querySelector('pre')).toHaveAttribute('data-line', '1');
  expect(document.querySelector('blockquote')).toHaveAttribute('data-callout', 'tip');
  expect(document.querySelector('script')).toBeNull();
  expect(screen.getByText('ts')).toBeTruthy();
  click('复制代码');
  expect(await screen.findByText('已复制')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith('let n = 1');
});

it('正文编辑中通过 Aa 换纸色，短时间继续编辑仍只保留最初的正文', () => {
  render(<NotesView />);
  writeNote('第一稿');
  const first = current();
  expect(first.versions?.map(v => v.content)).toEqual([note.content]);
  click('显示设置');
  click('本篇纸色');
  click('豆沙绿');
  expect(current().paper).toBe('sage');
  expect(current().updatedAt).toBe(first.updatedAt);
  fireEvent.keyDown(window, { key: 'Escape' });
  writeNote('第二稿');
  expect(current().versions).toBe(first.versions);
  expect(current().content).toBe('第二稿');
});

it('粗体正文选区切换斜体保留粗体和选区，再按恢复原文', () => {
  const bold = EditorState.create({ doc: '**正文**', selection: { anchor: 2, head: 4 } });
  const both = bold.update(wrapSelection(bold, '*', '*')).state;
  expect(both.doc.toString()).toBe('***正文***');
  expect(both.selection.main).toMatchObject({ from: 3, to: 5 });
  const restored = both.update(wrapSelection(both, '*', '*')).state;
  expect(restored.doc.toString()).toBe('**正文**');
  expect(restored.selection.main).toMatchObject({ from: 2, to: 4 });
});

it('完整选中短链接时按实际边界解包，保留标签选区', () => {
  const link = EditorState.create({ doc: '[x](a)', selection: { anchor: 0, head: 6 } });
  const result = link.update(wrapSelection(link, '[', '](url)')).state;
  expect(result.doc.toString()).toBe('x');
  expect(result.selection.main).toMatchObject({ from: 0, to: 1 });
});

it('笔记快捷键对完整粗体切换斜体，对完整短链接解包', () => {
  render(<NotesView />);
  const view = noteBody();
  function selectAll(text: string) {
    writeNote(text);
    act(() => view.dispatch({ selection: { anchor: 0, head: text.length } }));
  }
  selectAll('**正文**');
  key('i', { metaKey: true });
  expect(current().content).toBe('***正文***');
  key('i', { metaKey: true });
  expect(current().content).toBe('**正文**');
  selectAll('[x](a)');
  key('K', { metaKey: true, shiftKey: true });
  expect(current().content).toBe('x');
});
