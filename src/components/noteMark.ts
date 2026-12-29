import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { Mark } from '../assistant/marks';

const show = StateEffect.define<Mark | undefined>();

/** 助理引用的原文行。编辑正文后跟着那一行走。 */
export const markedLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(show)) {
      const mark = effect.value;
      const line = mark && tr.state.doc.line(Math.min(Math.max(1, mark.line ?? 1), tr.state.doc.lines));
      next = line ? Decoration.set(Decoration.line({ attributes: { 'data-mark': String(mark.number) } }).range(line.from)) : Decoration.none;
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field),
});

export function setMarkedLine(view: EditorView, mark?: Mark) {
  if (!mark && !view.state.field(markedLine, false)?.size) return;
  const line = mark && view.state.doc.line(Math.min(Math.max(1, mark.line ?? 1), view.state.doc.lines));
  view.dispatch({ effects: [show.of(mark), ...(line ? [EditorView.scrollIntoView(line.from, { y: 'center' })] : [])] });
}
