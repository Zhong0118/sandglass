import { useId, useImperativeHandle, type Ref, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AtSign, Bold, CalendarDays, Clock, Code, CodeXml, Flag, Heading1, Heading2, Heading3, ImagePlus, Info, Italic, Link, List,
  ListOrdered, ListTodo, Minus, Package, SquareCheck, Strikethrough, Table, TextQuote } from 'lucide-react';
import { noteLink } from '../domain/noteLinks';
import { noteRefGroups, sameRef, type ResolvedNoteRef } from '../domain/noteRefs';
import type { NoteItem, Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { EditorView } from '@codemirror/view';
import type { NavigationOrigin } from '../store/types';
import { useNoteActions } from '../hooks/useNoteActions';
import WritingArea from './WritingArea';
import { noteWidgets } from './noteWidgets';
import { imagePaste } from './noteImages';
import { markedLine, setMarkedLine } from './noteMark';
import { useMarks } from '../assistant/marks';
import { isImeKey } from '../utils/ime';
import { formatInline, inlineFormats, slashCommands, slashText, writingKey, type InlineKey } from './noteCommands';
import { searchMarks } from './noteSearch';
import './markdownField.css';

const formatIcons = { b: Bold, i: Italic, e: Code, x: Strikethrough, k: Link };
const icons = { task: SquareCheck, milestone: Flag, deliverable: Package };
// 斜杠菜单每项一枚图标和一句说明，和 @ 关联菜单同一行式。
const slashMeta: Record<string, [typeof Bold, string]> = {
  h1: [Heading1, '章节大标题'], h2: [Heading2, '小节标题'], h3: [Heading3, '段落小标题'],
  todo: [ListTodo, '可勾选，也能转成任务'], ul: [List, '圆点列表'], ol: [ListOrdered, '编号列表'],
  quote: [TextQuote, '摘录或他人观点'], callout: [Info, '带类型名的说明块'], hr: [Minus, '细线分隔上下文'],
  code: [CodeXml, '等宽代码，可写语言'], table: [Table, '三列两行起步'], date: [CalendarDays, '插入今天的日期'],
  time: [Clock, '插入现在的时间'], img: [ImagePlus, '从本机选一张图片'], link: [AtSign, '关联任务、交付物或阶段'],
};

function positionMenu(view: EditorView, start: number, menu: HTMLDivElement) {
  const rect = typeof Range.prototype.getClientRects === 'function' && view.coordsAtPos(start);
  const { left: x, top: y, bottom } = rect || view.contentDOM.getBoundingClientRect();
  const line = bottom - y;
  const below = window.innerHeight - y - line - 14;
  const above = y - 14;
  const up = below < Math.min(menu.scrollHeight, 304) && above > below;
  menu.style.maxHeight = Math.min(304, up ? above : below) + 'px';
  menu.style.top = (up ? y - menu.offsetHeight - 4 : y + line + 4) + 'px';
  menu.style.left = Math.max(10, Math.min(x, window.innerWidth - menu.offsetWidth - 10)) + 'px';
}

export function NoteEditor({ note, project, edit, origin, mode, autoFocus, ref }: {
  ref?: Ref<EditorView>;
  autoFocus?: boolean;
  note: NoteItem; project?: Project; edit: (patch: Partial<NoteItem>) => void;
  origin: NavigationOrigin; mode: 'edit' | 'source' | 'split' | 'preview';
}) {
  const tasks = useSandglassStore((s) => s.tasks);
  const area = useRef<EditorView>(null);
  useImperativeHandle(ref, () => area.current!);
  const picker = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<number | null>(null);
  const extensions = useMemo(() => [imagePaste, markedLine, searchMarks, EditorView.updateListener.of(update => {
    const { main } = update.state.selection;
    if (update.selectionSet || update.focusChanged || update.docChanged) {
      setSelection(!main.empty && update.view.hasFocus && !update.view.composing ? main.from : null);
    }
  })], []);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = area.current;
    const el = bar.current;
    if (!view || !el || selection == null) return;
    function position() {
      if (!view || !el || selection == null || selection > view.state.doc.length) return;
      const rect = typeof Range.prototype.getClientRects === 'function' && view.coordsAtPos(selection);
      const bounds = view.scrollDOM.getBoundingClientRect();
      const { top, left } = rect || bounds;
      el.style.visibility = top < bounds.top || top > bounds.bottom ? 'hidden' : 'visible';
      el.style.top = Math.max(4, top - el.offsetHeight - 6) + 'px';
      el.style.left = Math.max(6, Math.min(left, window.innerWidth - el.offsetWidth - 6)) + 'px';
    }
    position();
    view.scrollDOM.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => {
      view.scrollDOM.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
    };
  }, [selection, mode]);
  useLayoutEffect(() => { if (autoFocus) area.current?.focus(); }, [autoFocus]);
  const inserting = useRef<NoteItem['refs'] | undefined>(undefined);
  const { open, convert, notice } = useNoteActions(note, project, tasks, origin, (offset, converted) => {
    const pos = note.content.slice(0, offset).replace(/\r\n/g, '\n').length;
    return 'note-edit-' + (converted ? pos + '- [ ] '.length : pos);
  });
  const latest = useRef({ open, convert, note });
  useLayoutEffect(() => { latest.current = { open, convert, note }; });
  const widgets = useMemo(() => noteWidgets(project, tasks, {
    open: (ref, id) => latest.current.open(ref, id),
    convert: pos => {
      const view = area.current;
      const raw = latest.current.note.content;
      if (!view || raw.replace(/\r\n?/g, '\n') !== view.state.doc.toString()) return;
      // CodeMirror 的换行占一个位置，旧 Markdown 可用 CRLF。
      const offset = raw.includes('\r\n') ? pos + (raw.match(/\r?\n/g) ?? [])
        .slice(0, view.state.doc.lineAt(pos).number - 1).filter(eol => eol.length === 2).length : pos;
      latest.current.convert(offset);
    },
    toggle: id => void useSandglassStore.getState().toggleTaskDone(id),
  }), [project, tasks]);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [mention, setMention] = useState<{ start: number; end: number; query: string; slash: boolean } | null>(null);
  const [index, setIndex] = useState(0);
  const options = useMemo(() => {
    if (!project || !mention || mention.slash) return [];
    return noteRefGroups(project, tasks, mention.query)
      .flatMap((group) => group.items.map((item) => ({
        ...item, type: group.title, linked: note.refs.some((r) => sameRef(item.ref, r)),
      })))
      .sort((a, b) => Number(a.done) - Number(b.done) || Number(a.linked) - Number(b.linked));
  }, [project, tasks, mention, note.refs]);
  const commands = mention?.slash ? slashCommands(mention.query) : [];
  const count = mention?.slash ? commands.length : options.length;
  const selected = Math.min(index, count - 1);

  function change(content: string) {
    const view = area.current!;
    const refs = inserting.current;
    edit(refs ? { content, refs } : { content });
    const { head: end, empty } = view.state.selection.main;
    const line = view.state.doc.lineAt(end);
    const before = line.text.slice(0, end - line.from);
    const slash = /(?:^|\s)\/([^\s/@＠]*)$/u.exec(before);
    const match = !refs && empty && (slash ?? /(?:^|[^\w@＠.])[@＠]([^\s@＠，。！？、：；()[\]{}]*)$/u.exec(before));
    setMention(match ? { start: end - 1 - match[1].length, end, query: match[1], slash: !!slash } : null);
    setIndex(0);
  }

  useLayoutEffect(() => {
    const view = area.current;
    if (!view) return;
    setMention(null);
    setSelection(null);
    if (mode !== 'preview') view.requestMeasure();
  }, [mode]);

  const mark = useMarks(s => s.mark?.key === `note:${note.id}` ? s.mark : undefined);
  // 编辑器按需加载，内容替换后也要重新标出原文行。
  useLayoutEffect(() => {
    const view = area.current;
    if (view) setMarkedLine(view, mode === 'preview' ? undefined : mark);
  }, [mark, mode, note.id]);

  useLayoutEffect(() => {
    const view = area.current;
    if (!view) return;
    const el = view.contentDOM;
    el.setAttribute('aria-autocomplete', 'list');
    if (!mention || !menu.current || mention.end > view.state.doc.length) return;
    el.setAttribute('aria-controls', listId);
    if (selected >= 0) el.setAttribute('aria-activedescendant', listId + '-' + selected);
    const place = () => { if (menu.current) positionMenu(view, mention.start, menu.current); };
    place();
    view.scrollDOM.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    return () => {
      el.removeAttribute('aria-controls');
      el.removeAttribute('aria-activedescendant');
      view.scrollDOM.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [listId, mention, selected, options]);

  useLayoutEffect(() => {
    menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, options]);

  function runCommand(command: typeof commands[number]) {
    const view = area.current;
    if (!mention?.slash || !view || view.composing) return;
    const { start: from, end: to } = mention;
    if (view.state.selection.main.head !== to || view.state.sliceDoc(from, to) !== '/' + mention.query) return;
    const before = view.state.sliceDoc(view.state.doc.lineAt(from).from, from);
    const prefix = before.trim() && command.template && command.id !== 'link' ? '\n' : '';
    const insert = prefix + slashText(command);
    setMention(null);
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + (command.id === 'code' ? prefix.length + 4 : insert.length) },
      scrollIntoView: true, userEvent: 'input.complete',
    });
    view.focus();
    if (command.id === 'img') picker.current?.click();
  }

  function insert({ ref, label }: ResolvedNoteRef) {
    const view = area.current;
    if (!mention || !view || !view.state.selection.main.empty || view.state.selection.main.head !== mention.end ||
        view.state.sliceDoc(mention.start, mention.end).replace(/^＠/, '@') !== '@' + mention.query ||
        view.state.doc.toString() !== note.content.replace(/\r\n?/g, '\n')) return;
    const link = noteLink(ref, label);
    inserting.current = note.refs.some(r => sameRef(r, ref)) ? note.refs : [...note.refs, ref];
    try {
      view.dispatch({
        changes: { from: mention.start, to: mention.end, insert: link },
        selection: { anchor: mention.start + link.length },
        scrollIntoView: true, userEvent: 'input.complete',
      });
    } finally {
      inserting.current = undefined;
    }
    view.focus();
  }

  return (
    <div hidden={mode === 'preview'} className={mode === 'preview' ? 'hidden' : 'flex min-h-0 min-w-0 flex-col'}>
      <div className={'sg-writing sg-note-body min-h-0 flex-1 ' + (mode === 'edit' ? '' : 'sg-note-source')}
        onPointerDown={() => setMention(null)}
        onBlur={() => { setMention(null); setSelection(null); }}
        onKeyDownCapture={(e) => {
          if (isImeKey(e.nativeEvent)) { e.stopPropagation(); return; }
          const view = area.current;
          if (!view || view.composing) return;
          if (writingKey(view, e.nativeEvent)) {
            setMention(null);
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (!mention && selection != null && e.key === 'Escape') {
            setSelection(null);
            e.stopPropagation();
            e.preventDefault();
            return;
          }
          if (!mention) return;
          if (e.key === 'Escape') setMention(null);
          else if (e.key === 'Enter' && selected >= 0) {
            if (mention.slash) runCommand(commands[selected]);
            else insert(options[selected]);
          } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && count) {
            const dir = e.key === 'ArrowDown' ? 1 : -1;
            setIndex((selected + dir + count) % count);
          } else {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(e.key)) setMention(null);
            return;
          }
          e.stopPropagation();
          e.preventDefault();
        }}
      >
        <WritingArea ref={area} label="笔记正文" placeholder="直接写正文，支持 Markdown，输入 / 插入内容，@ 关联任务、交付物或阶段…"
          value={note.content} onChange={change} source={mode !== 'edit'} widgets={widgets} extension={extensions} />
      </div>
      <input hidden type="file" ref={picker} accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.target.files?.[0];
        const view = area.current;
        if (file && view) void view.plugin(imagePaste)?.insert(view, file);
        event.target.value = '';
      }} />
      {notice}
      {mode !== 'preview' && selection != null && !mention && createPortal(
        <div ref={bar} className="sg-menu sg-format-bar fixed z-50 flex items-center gap-0.5 p-1" role="toolbar" aria-label="选区格式" onMouseDown={e => e.preventDefault()}>
          {(Object.keys(formatIcons) as InlineKey[]).map(key => {
            const Icon = formatIcons[key];
            return <span key={key} className="contents">
              {key === 'k' && <span aria-hidden="true" className="sg-find-sep" />}
              <button type="button" className="sg-icon-btn" aria-label={inlineFormats[key][2]} title={inlineFormats[key][2]}
                onClick={() => area.current && formatInline(area.current, key)}><Icon size={15} /></button>
            </span>;
          })}
        </div>, document.body)}
      {mention && createPortal(
        <div ref={menu} className="sg-menu fixed z-50 flex w-[min(344px,calc(100vw-20px))] flex-col p-1.5 text-[12px] text-[var(--ink-muted)]"
          onMouseDown={(e) => e.preventDefault()}>
          {project && !mention.slash && (
            <div className="flex items-center gap-2 px-2 py-1.5">
              <span className="size-2 shrink-0 rounded-[1px]" style={{ background: project.color }} />
              <span className="flex-1 truncate">{project.title}</span>插入关联
            </div>
          )}
          <div id={listId} role="listbox" aria-label={mention.slash ? '插入指令' : '插入关联'} className="min-h-0 overflow-y-auto">
            {mention.slash && !!count && <div className="sg-menu-group" aria-hidden="true">插入内容</div>}
            {commands.map((command, i) => {
              const [Icon, hint] = slashMeta[command.id] ?? [Code, ''];
              return (
                <div role="option" id={listId + '-' + i} key={command.id} aria-selected={i === selected}
                  className="sg-menu-item cursor-pointer aria-selected:bg-[var(--accent-soft)]"
                  onMouseMove={() => setIndex(i)} onClick={() => runCommand(command)}>
                  <span className="sg-menu-icon"><Icon size={14} /></span>
                  <span className="shrink-0">{command.label}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-muted)]">{hint}</span>
                  <span className="num shrink-0 text-[12px] text-[var(--ink-muted)]">/{command.id}</span>
                </div>
              );
            })}
            {!count && <div role="status" className="px-2 py-3">
              {mention.slash ? '没有匹配的指令' : project ? '没有匹配的任务、交付物或阶段' : '先在标题下选择所属项目，再输入 @ 关联'}
            </div>}
            {options.map((item, i) => {
              const Icon = icons[item.ref.kind];
              return (
                <div role="option" id={listId + '-' + i} key={item.ref.kind + item.ref.id} aria-selected={i === selected}
                  className="sg-menu-item cursor-pointer" style={{ background: i === selected ? 'var(--accent-soft)' : undefined }}
                  onMouseMove={() => setIndex(i)} onClick={() => insert(item)}>
                  <span className="sg-menu-icon"><Icon size={14} /></span>
                  <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
                  <span className="text-[12px] text-[var(--ink-muted)]">{item.linked && '已关联 · '}{item.type}</span>
                </div>
              );
            })}
          </div>
          {!!count && <div className="sg-menu-keys mt-1 flex gap-4 border-t border-[var(--hairline)] px-2 pb-1 pt-2">
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 插入</span><span><kbd>Esc</kbd> 收起</span>
          </div>}
        </div>, document.body,
      )}
    </div>
  );
}
