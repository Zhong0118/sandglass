import { Prec, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { hasMatch } from './noteSearch';
import { markedLine } from './noteMark';

type SyntaxNode = ReturnType<typeof markdownLanguage.parser.parse>['topNode'];
const tags: Record<string, string> = { StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 's', InlineCode: 'code' };

// 单元格里只排加粗、斜体、删除线、代码和链接文字，标记符号不显示。
function fill(host: HTMLElement, node: SyntaxNode, text: string) {
  let pos = node.from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.from > pos) host.append(text.slice(pos, child.from));
    pos = child.to;
    if (child.name === 'Escape') host.append(text.slice(child.from + 1, child.to));
    else if (child.name === 'URL' && node.name !== 'Link' && node.name !== 'Image') host.append(text.slice(child.from, child.to));
    else if (!/Mark$|^URL$|^LinkTitle$/.test(child.name)) {
      const el = document.createElement(tags[child.name] ?? 'span');
      if (child.name === 'Link') el.className = 'sg-writing-link';
      fill(el, child, text);
      host.append(el);
    }
  }
  // 链接只留方括号里的字，后面的地址和空格都略过。
  if (node.name !== 'Link' && node.name !== 'Image') host.append(text.slice(pos, node.to));
}

class TableWidget extends WidgetType {
  constructor(readonly text: string) { super(); }
  eq(other: TableWidget) { return this.text === other.text; }
  toDOM(view: EditorView) {
    const { text } = this;
    const source = markdownLanguage.parser.parse(text).topNode.getChild('Table')!;
    const rule = source.getChild('TableDelimiter')!;
    const align = text.slice(rule.from, rule.to).replace(/^\s*\||\|\s*$/g, '').split('|')
      .map(cell => /-:\s*$/.test(cell) ? /^\s*:/.test(cell) ? 'center' : 'right' : '');
    const host = document.createElement('div');
    host.className = 'sg-writing-table';
    const table = host.appendChild(document.createElement('table'));
    for (const row of [...source.getChildren('TableHeader'), ...source.getChildren('TableRow')]) {
      const tr = table.appendChild(document.createElement('tr'));
      // 空单元格没有语法节点，按竖线数列。
      let column = text[row.from] === '|' ? -1 : 0;
      const cells = new Map<number, SyntaxNode>();
      const ends: number[] = [];
      for (let child = row.firstChild; child; child = child.nextSibling) {
        if (child.name === 'TableDelimiter') {
          if (column >= 0) ends[column] = child.from;
          column++;
        } else if (child.name === 'TableCell') cells.set(column, child);
      }
      align.forEach((side, i) => {
        const cell = cells.get(i);
        const el = tr.appendChild(document.createElement(row.name === 'TableHeader' ? 'th' : 'td'));
        if (side) el.style.textAlign = side;
        el.dataset.pos = String(cell?.to ?? ends[i] ?? row.to);
        if (cell) fill(el, cell, text);
      });
    }
    // 点哪一格就在哪一格展开原文，光标落在那格末尾。
    host.onmousedown = event => {
      if (event.button) return;
      event.preventDefault();
      const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-pos]');
      view.focus();
      view.dispatch({ selection: { anchor: view.posAtDOM(host) + Number(cell?.dataset.pos ?? 0) }, scrollIntoView: true });
    };
    return host;
  }
}

const focus = StateEffect.define<boolean>();

function tables(state: EditorState, focused: boolean): DecorationSet {
  const { from, to } = state.selection.main;
  const mark = state.field(markedLine, false)?.iter().from ?? -1;
  return Decoration.set(syntaxTree(state).topNode.getChildren('Table').flatMap(node => {
    const start = state.doc.lineAt(node.from).from;
    const end = state.doc.lineAt(node.to).to;
    // 正在编辑或被助理引用的表格显示原文。
    if (focused && from <= end && to >= start || mark >= start && mark <= end || hasMatch(state, start, end)) return [];
    return Decoration.replace({ widget: new TableWidget(state.sliceDoc(start, end)), block: true }).range(start, end);
  }));
}

const field = StateField.define<{ focused: boolean; shown: DecorationSet }>({
  create: state => ({ focused: false, shown: tables(state, false) }),
  update(value, tr) {
    const focused = tr.effects.reduce((on, effect) => effect.is(focus) ? effect.value : on, value.focused);
    if (focused === value.focused && !tr.docChanged && !tr.selection && !tr.effects.length &&
        syntaxTree(tr.startState) === syntaxTree(tr.state)) return value;
    return { focused, shown: tables(tr.state, focused) };
  },
  provide: f => EditorView.decorations.from(f, value => value.shown),
});

// 排好的表格是一整块，上下键默认会跳过去。
const enter = (down: boolean) => (view: EditorView) => {
  const { main } = view.state.selection;
  const { shown } = view.state.field(field);
  if (!main.empty || !shown.size) return false;
  const next = view.moveVertically(main, down).head;
  let anchor: number | undefined;
  shown.between(Math.min(main.head, next), Math.max(main.head, next), (from, to) => {
    anchor = down ? from : view.state.doc.lineAt(to).from;
    return down ? false : undefined;
  });
  if (anchor === undefined) return false;
  view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

/** 即时编辑里把 Markdown 表格排成表格，光标进去时回到原文。 */
export const liveTable = [
  field,
  EditorView.focusChangeEffect.of((_, on) => focus.of(on)),
  Prec.high(keymap.of([{ key: 'ArrowDown', run: enter(true) }, { key: 'ArrowUp', run: enter(false) }])),
];
