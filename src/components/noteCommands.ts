import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { formatTimeHHMM, isoDateOfTs } from '../utils/date';

export const inlineFormats = {
  b: ['**', '**', '加粗'], i: ['*', '*', '斜体'], e: ['`', '`', '行内代码'],
  x: ['~~', '~~', '删除线'], k: ['[', '](url)', '链接'],
} as const;
export type InlineKey = keyof typeof inlineFormats;

export function wrapSelection(state: EditorState, left: string, right: string, toggle = true) {
  let { from, to } = state.selection.main;
  const selected = state.sliceDoc(from, to);
  let insert = left + selected + right;
  let anchor = from + left.length;
  if (toggle) {
    const link = left === '[';
    const before = state.sliceDoc(Math.max(0, from - 3), from);
    const after = state.sliceDoc(to, state.doc.lineAt(to).to);
    // ** 是粗体边界，只有 * 或 *** 才能移除一层斜体。
    const boldOnly = (prefix: string, suffix: string) => left === '*' && prefix.endsWith('**') && suffix.startsWith('**')
      && !(prefix.endsWith('***') && suffix.startsWith('***'));
    const suffix = link ? /^\]\([^)\n]*\)/.exec(after)?.[0] : after.startsWith(right) && right;
    if (suffix && before.endsWith(left) && !boldOnly(before, after)) {
      from -= left.length;
      to += suffix.length;
      insert = selected;
      anchor = from;
    } else if (link ? /^\[.*\]\([^)]*\)$/.test(selected) :
      selected.length >= left.length + right.length && selected.startsWith(left) && selected.endsWith(right)
      && !boldOnly(selected, selected)) {
      insert = selected.slice(left.length, link ? selected.lastIndexOf('](') : -right.length);
      anchor = from;
    }
  }
  return { changes: { from, to, insert }, selection: { anchor, head: anchor + (anchor === from ? insert.length : selected.length) },
    scrollIntoView: true, userEvent: 'input.format' };
}

export function formatInline(view: EditorView, key: InlineKey) {
  const [left, right] = inlineFormats[key];
  view.dispatch(wrapSelection(view.state, left, right));
  view.focus();
}

const pairs: Record<string, string> = { '*': '*', '`': '`', '~': '~', '[': ']', '(': ')' };
const prefixes: Record<string, string> = { '0': '', '1': '# ', '2': '## ', '3': '### ', '7': '1. ', '8': '- ', '9': '- [ ] ' };
const list = /^(\s*)(?:[-+*]|\d+[.)])\s+/;

export function lineChanges(state: EditorState, key: string) {
  const { doc, selection: { main: { from, to } } } = state;
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to > from && doc.lineAt(to).from === to ? to - 1 : to).number;
  const changes = [];
  for (let i = first; i <= last; i++) {
    const line = doc.line(i);
    if (key === 'Tab' || key === 'outdent') {
      if (!list.test(line.text)) continue;
      const out = key === 'outdent';
      const remove = out ? /^(\t| {1,2})/.exec(line.text)?.[0].length ?? 0 : 0;
      changes.push({ from: line.from, to: line.from + remove, insert: out ? '' : '  ' });
    } else {
      const match = /^(\s*)(?:#{1,6}\s+|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/.exec(line.text)!;
      const insert = key === '7' ? (i - first + 1) + '. ' : prefixes[key];
      changes.push({ from: line.from + match[1].length, to: line.from + match[0].length, insert });
    }
  }
  return changes;
}

export function writingKey(view: EditorView, event: KeyboardEvent) {
  if (event.altKey || view.composing || view.state.readOnly) return false;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (mod && Object.hasOwn(inlineFormats, key) && event.shiftKey === (key === 'x' || key === 'k')) {
    formatInline(view, key as InlineKey);
    return true;
  }
  if (!mod && Object.hasOwn(pairs, key) && !view.state.selection.main.empty) {
    view.dispatch(wrapSelection(view.state, key, pairs[key], false));
    return true;
  }
  const digit = event.code.startsWith('Digit') ? event.code.slice(5) : key;
  const tab = !mod && key === 'tab';
  if (!tab && !(mod && (event.shiftKey ? /^[789]$/ : /^[0123]$/).test(digit))) return false;
  const changes = lineChanges(view.state, tab ? event.shiftKey ? 'outdent' : 'Tab' : digit);
  if (!changes.length) return false;
  const { main } = view.state.selection;
  const first = changes[0];
  const selection = main.empty && main.head >= first.from && main.head <= first.to ? { anchor: first.from + first.insert.length } : undefined;
  view.dispatch({ changes, selection, scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

const commands = [
  ['h1', '一级标题', '# '], ['h2', '二级标题', '## '], ['h3', '三级标题', '### '],
  ['todo', '待办', '- [ ] '], ['ul', '无序列表', '- '], ['ol', '有序列表', '1. '],
  ['quote', '引用', '> '], ['callout', '提示块', '> [!NOTE]\n> '], ['hr', '分割线', '---\n'],
  ['code', '代码块', '```\n\n```\n'], ['table', '表格', '| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n'],
  ['date', '今日日期', ''], ['time', '当前时间', ''], ['img', '插入图片', ''], ['link', '关联实体', '@'],
].map(([id, label, template]) => ({ id, label, template }));

export function slashCommands(query: string) {
  return commands.filter(({ id, label }) => id.includes(query.toLowerCase()) || label.includes(query));
}

export function slashText(command: typeof commands[number], now = Date.now()) {
  if (command.id === 'date') return isoDateOfTs(now);
  if (command.id === 'time') return formatTimeHHMM(now);
  return command.template;
}
