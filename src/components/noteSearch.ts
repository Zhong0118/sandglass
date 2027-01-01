import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

export interface Match { from: number; to: number }

export function findText(text: string, query: string, sensitive: boolean): Match[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), sensitive ? 'gu' : 'giu');
  return Array.from(text.matchAll(pattern), m => ({ from: m.index, to: m.index + m[0].length }));
}

export function replacements(matches: Match[], insert: string, index?: number) {
  return (index === undefined ? matches : matches.slice(index, index + 1)).map(range => ({ ...range, insert }));
}

export const setSearchMarks = StateEffect.define<DecorationSet>();
export const searchMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setSearchMarks)) return effect.value;
    return tr.docChanged ? Decoration.none : value;
  },
  provide: field => EditorView.decorations.from(field),
});

// 命中被折叠的链接、图片或表格时临时展开该处原文。
export function hasMatch(state: EditorState, start: number, end: number) {
  let found = false;
  state.field(searchMarks, false)?.between(start, end, (from, to) => {
    if (from < end && to > start) { found = true; return false; }
  });
  return found;
}

export function highlight(view: EditorView, matches: Match[], index: number) {
  const marks = matches.map(({ from, to }, i) => Decoration.mark({
    class: i === index ? 'sg-hit sg-current' : 'sg-hit',
  }).range(from, to));
  view.dispatch({ effects: [
    setSearchMarks.of(Decoration.set(marks)),
    ...(matches[index] ? [EditorView.scrollIntoView(matches[index].from, { y: 'center' })] : []),
  ] });
}
