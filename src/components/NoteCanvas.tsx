import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Dispatch, type SetStateAction } from 'react';
import { EditorView } from '@codemirror/view';
import { ArrowDown, ArrowUp, CaseSensitive, ChevronRight, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { isImeKey } from '../utils/ime';
import { noteOutline, noteWords } from '../domain/noteText';
import type { Appearance } from './NoteAppearance';
import { NoteEditor } from './NoteEditor';
import { NotePreview } from './NotePreview';
import { findText, highlight, replacements, searchMarks } from './noteSearch';

type CanvasProps = ComponentProps<typeof NoteEditor> & {
  focused: boolean; setFocused: Dispatch<SetStateAction<boolean>>; outline: boolean; appearance: Appearance;
};

export function NoteCanvas({ focused, setFocused, outline, appearance, ...props }: CanvasProps) {
  const { note, mode } = props;
  const read = mode === 'preview';
  const view = useRef<EditorView>(null);
  const paper = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [bar, setBar] = useState<'find' | 'replace' | null>(null);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const [index, setIndex] = useState(0);
  const [previewCount, setPreviewCount] = useState(0);
  const words = useMemo(() => noteWords(note.content), [note.content]);
  const headings = useMemo(() => outline ? noteOutline(note.content) : [], [outline, note.content]);
  const text = useMemo(() => note.content.replace(/\r\n?/g, '\n'), [note.content]);
  const matches = useMemo(() => bar && !read ? findText(text, query, sensitive) : [], [bar, read, text, query, sensitive]);
  const total = read ? previewCount : matches.length;
  const current = Math.min(index, Math.max(0, total - 1));
  const step = (by: number) => setIndex(total ? (current + by + total) % total : 0);

  useLayoutEffect(() => {
    if (view.current && bar && !read) highlight(view.current, matches, current);
    else if (view.current?.state.field(searchMarks).size) highlight(view.current, [], 0);
  }, [matches, current, read, bar, mode]);

  const closeSearch = useCallback(() => {
    setBar(null);
    if (read) paper.current?.focus();
    else view.current?.focus();
  }, [read]);

  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (bar && e.key === 'Escape' && !e.defaultPrevented && !isImeKey(e) && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        closeSearch();
      }
    }
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || isImeKey(e) || document.querySelector('dialog[open]')) return;
      if ((!e.metaKey && !e.ctrlKey) || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === '\\' && !e.altKey) {
        e.preventDefault();
        setFocused(value => !value);
      } else if (key === 'f' || e.code === 'KeyF' || (e.ctrlKey && key === 'h')) {
        e.preventDefault();
        e.stopPropagation();
        setBar(!read && (e.altKey || key === 'h') ? 'replace' : 'find');
        input.current?.select();
      }
    }
    // macOS 的 CodeMirror 标准键位会先把 Ctrl-H 当成退格。
    window.addEventListener('keydown', shortcuts, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', shortcuts, true);
      window.removeEventListener('keydown', escape);
    };
  }, [bar, read, setFocused, closeSearch]);

  function replace(all: boolean) {
    const editor = view.current;
    if (read || !editor || !total || editor.state.doc.toString() !== text) return;
    editor.dispatch({ changes: replacements(matches, replacement, all ? undefined : current), userEvent: 'input.replace' });
    const end = matches[current].from + replacement.length;
    const next = findText(editor.state.doc.toString(), query, sensitive).findIndex(m => m.from >= end);
    setIndex(all || next < 0 ? 0 : next);
  }

  function jump(line: number) {
    const editor = view.current;
    if (read) {
      paper.current?.querySelector(':is(h1,h2,h3)[data-line="' + line + '"]')?.scrollIntoView?.({
        block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    } else if (editor) {
      const anchor = editor.state.doc.line(line).from;
      editor.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start' }) });
      editor.focus();
    }
  }

  // 查找条浮在纸面右上角，不把正文往下顶。
  const findBar = bar && <div className="sg-menu sg-find-bar" role="search" aria-label="篇内查找"
    style={{ right: outline ? 'calc(min(28%, 200px) + 18px)' : 10 }}
    onKeyDown={e => {
      if (isImeKey(e.nativeEvent) || e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }}>
    <div className="flex items-center gap-1">
      {!read && <button className="sg-icon-btn" aria-label="展开替换" aria-expanded={bar === 'replace'}
        onClick={() => setBar(bar === 'replace' ? 'find' : 'replace')}>
        <ChevronRight size={14} className={'transition-transform motion-reduce:transition-none ' + (bar === 'replace' ? 'rotate-90' : '')} />
      </button>}
      <input autoFocus ref={input} className="sg-find-input" aria-label="查找" placeholder="查找" value={query}
        onChange={e => { setQuery(e.target.value); setIndex(0); }} />
      <span role="status" className="num sg-find-count" data-empty={!!query && !total || undefined}>{total ? current + 1 : 0}/{total}</span>
      <button className="sg-icon-btn" aria-label="区分大小写" title="区分大小写" aria-pressed={sensitive}
        onClick={() => { setSensitive(!sensitive); setIndex(0); }}><CaseSensitive size={16} /></button>
      <span aria-hidden="true" className="sg-find-sep" />
      <button className="sg-icon-btn" aria-label="上一个" title="上一个 · Shift + 回车" disabled={!total} onClick={() => step(-1)}><ArrowUp size={14} /></button>
      <button className="sg-icon-btn" aria-label="下一个" title="下一个 · 回车" disabled={!total} onClick={() => step(1)}><ArrowDown size={14} /></button>
      <button className="sg-icon-btn" aria-label="关闭查找" title="关闭 · Esc" onClick={closeSearch}><X size={14} /></button>
    </div>
    {!read && bar === 'replace' && <div className="mt-1 flex items-center gap-1 pl-[32px]">
      <input className="sg-find-input" aria-label="替换为" placeholder="替换为" value={replacement}
        onChange={e => setReplacement(e.target.value)} />
      <button className="sg-find-btn" disabled={!total} onClick={() => replace(false)}>替换</button>
      <button className="sg-find-btn" disabled={!total} onClick={() => replace(true)}>全部替换</button>
    </div>}
  </div>;

  return <>
    <div className="relative flex min-h-0 flex-1 gap-2">
      {findBar}
      {/* 阅读时保留编辑器实例、滚动与撤销栈。 */}
      <div ref={paper} tabIndex={-1} data-paper={note.paper ?? appearance.paper} data-width={appearance.width}
        data-size={appearance.size} data-font={appearance.font}
        className={'sg-note-paper sg-note-sheet grid min-h-0 min-w-0 flex-1 grid-rows-1 overflow-hidden rounded-[var(--radius-md)] outline-none ' +
          (mode === 'split' ? 'grid-cols-2' : 'grid-cols-1')}>
        <NoteEditor {...props} ref={view} />
        {(read || mode === 'split') && <NotePreview note={note} split={!read} edit={props.edit} origin={props.origin}
          query={bar ? query : ''} sensitive={sensitive} current={read && bar ? current : undefined}
          countMatches={setPreviewCount} />}
      </div>
      {outline && <nav aria-label="笔记大纲" className="sg-outline w-[min(28%,200px)] shrink-0 overflow-y-auto border-l border-[var(--hairline)] pl-2 text-xs">
        <h3 className="sg-label px-2 py-2">大纲</h3>
        {!headings.length && <p className="px-2 leading-relaxed text-[var(--ink-muted)]">暂无标题<br />用 # 开头的行会列在这里</p>}
        {headings.map(h => <button className="sg-outline-item" data-level={Math.min(h.level, 3)}
          key={h.line} title={h.label} onClick={() => jump(h.line)}>{h.label}</button>)}
      </nav>}
    </div>
    <div className="num sg-note-status">
      <span>{words} 字</span><span aria-hidden="true">·</span><span>预计阅读 {Math.ceil(words / 400)} 分钟</span>
      <button className="sg-note-status-btn ml-auto" aria-pressed={focused}
        title="专注 · ⌘/Ctrl + 反斜线" onClick={() => setFocused(v => !v)}>
        {focused ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}{focused ? '退出专注' : '专注'}
      </button>
    </div>
  </>;
}
