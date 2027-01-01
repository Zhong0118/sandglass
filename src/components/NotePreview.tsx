import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { imageHash, mountNoteImage } from './noteImages';
import { useNoteActions } from '../hooks/useNoteActions';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeSanitize from 'rehype-sanitize';
import { calloutType } from '../domain/noteText';
import { findText } from './noteSearch';
import { Check, Copy, ArrowUpRight, Flag, ListPlus, Package, Square, SquareCheck } from 'lucide-react';
import { parseNoteLink, todoLine } from '../domain/noteLinks';
import { resolveNoteRef } from '../domain/noteRefs';
import { TASK_BOARD_LABEL, type NoteItem, type NoteRef, type Project, type Task } from '../domain/types';
import { useSessionScroll } from '../hooks/useSessionState';
import type { NavigationOrigin } from '../store/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { useMarks } from '../assistant/marks';

interface PreviewContext {
  query: string;
  sensitive: boolean;
  note: NoteItem;
  project?: Project;
  tasks: Task[];
  open: (ref: NoteRef, sourceId: string) => void;
  convert: (offset: number) => void;
  edit?: (patch: Partial<NoteItem>) => void;
}
// 只分割展示文字，关联 ID、待办原文和行号始终从原始 Markdown 读取。
function textParts(value: string, query: string, sensitive: boolean) {
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  for (const { from, to } of findText(value, query, sensitive)) {
    if (from > cursor) parts.push({ text: value.slice(cursor, from), hit: false });
    parts.push({ text: value.slice(from, to), hit: true });
    cursor = to;
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor), hit: false });
  return parts;
}

function LinkLabel({ text }: { text: string }) {
  const { query, sensitive } = useContext(Preview);
  return query ? textParts(text, query, sensitive).map((part, i) =>
    part.hit ? <mark className="sg-hit" key={i}>{part.text}</mark> : part.text) : text;
}

type HtmlNode = { type: string; value?: string; tagName?: string; position?: { start: { line: number } }; properties?: Record<string, unknown>; children?: HtmlNode[] };
// Callout 的类型名由样式写成标题，正文里去掉 [!NOTE] 和紧跟的换行。
function stripCallout(quote: HtmlNode) {
  const first = quote.children?.find(child => child.type === 'element');
  const text = first?.tagName === 'p' ? first.children?.[0] : undefined;
  const marker = text?.type === 'text' && /^\s*\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\][^\S\n]*/i.exec(text.value ?? '');
  if (!first?.children || !text || !marker) return;
  text.value = text.value!.slice(marker[0].length);
  let rest = first.children;
  if (!text.value) rest = rest.slice(1);
  while (rest[0]?.type === 'text' && !rest[0].value?.trim()) rest = rest.slice(1);
  if (rest[0]?.tagName === 'br') rest = rest.slice(1);
  if (rest[0]?.type === 'text') rest[0].value = rest[0].value!.replace(/^\n/, '');
  first.children = rest;
}

// 记下每块正文在原文里的起始行，来源定位时使用。
const lines = (query: string, sensitive: boolean) => () => (tree: HtmlNode) => {
  function walk(node: HtmlNode) {
    if (node.type === 'element' && node.position) node.properties = { ...node.properties, dataLine: node.position.start.line };
    if (node.tagName === 'blockquote') stripCallout(node);
    if (!node.children) return;
    node.children.forEach(walk);
    if (!query) return;
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text' || !child.value) return [child];
      return textParts(child.value, query, sensitive).map(({ text, hit }) => {
        const value = { type: 'text', value: text };
        return hit ? { type: 'element', tagName: 'mark', properties: { className: ['sg-hit'] }, children: [value] } : value;
      });
    });
  }
  walk(tree);
};
const Preview = createContext<PreviewContext>(null!);

const components: Components = {
  blockquote: function Quote({ node, ...props }) {
    const { note } = useContext(Preview);
    const start = node?.position?.start.offset ?? 0;
    return <blockquote {...props} data-callout={calloutType(note.content.slice(start, start + 40))} />;
  },
  pre: function CodeBlock({ node, children, ...props }) {
    const [copied, setCopied] = useState(false);
    const code = useRef<HTMLPreElement>(null);
    const language = node?.children[0]?.type === 'element' && node.children[0].properties.className;
    const label = Array.isArray(language) && String(language[0]).replace(/^language-/, '');
    useEffect(() => {
      if (!copied) return;
      const timeout = setTimeout(() => setCopied(false), 1500);
      return () => clearTimeout(timeout);
    }, [copied]);
    async function copy() {
      try {
        await navigator.clipboard.writeText((code.current?.textContent ?? '').replace(/\n$/, ''));
        setCopied(true);
      } catch { useSandglassStore.getState().showToast('复制失败，请手动选择代码'); }
    }
    return <div className="sg-code-block">
      <div className="flex items-center justify-between pl-3 pr-1.5 pt-1.5 text-xs">
        <span className="sg-code-lang">{label || '代码'}</span>
        <button type="button" className="sg-code-copy" data-copied={copied || undefined} onClick={copy}>
          {copied ? <Check size={13} /> : <Copy size={13} />}<span aria-live="polite">{copied ? '已复制' : '复制代码'}</span>
        </button>
      </div>
      <pre ref={code} {...props}>{children}</pre>
    </div>;
  },
  img: function NoteImage({ src, alt }) {
    const host = useRef<HTMLSpanElement>(null);
    const hash = imageHash(src);
    useEffect(() => {
      if (host.current && hash) return mountNoteImage(host.current, hash, alt ?? '');
    }, [hash, alt]);
    return hash ? <span ref={host} /> : <>{alt || '外部图片'}</>;
  },
  a: function InlineLink({ node, href, children, ...props }) {
    const { project, tasks, open } = useContext(Preview);
    const ref = parseNoteLink(href);
    if (!ref) return <a {...props} href={href}>{children}</a>;
    const target = resolveNoteRef(ref, project, tasks, props.title === 'sg:todo');
    if (!target) return <>{children}</>;
    const Icon = ref.kind === 'task' ? SquareCheck : ref.kind === 'deliverable' ? Package : Flag;
    const id = 'note-link-' + node?.position?.start.offset;
    return (
      <button type="button" id={id} aria-label={target.label} data-line={node?.position?.start.line} className="sg-note-link" onClick={() => open(ref, id)}>
        <Icon size={13} className="mr-1 inline align-[-1px]" /><LinkLabel text={target.label} />
      </button>
    );
  },
  li: function Todo({ node, children, ...props }) {
    const { note, project, tasks, edit, convert, open } = useContext(Preview);
    const offset = node?.position?.start.offset;
    if (offset == null || !props.className?.includes('task-list-item')) {
      return <li {...props}>{children}</li>;
    }
    const row = todoLine(note.content, offset);
    const multiline = node?.position?.start.line !== node?.position?.end.line;
    if (!row || (multiline && !row.syncTodo)) return <li {...props}>{children}</li>;
    const task = row.syncTodo && tasks.find((t) => t.id === row.taskId);
    const checked = task ? task.done : row.checked;
    const Icon = checked ? SquareCheck : Square;
    const id = 'note-link-' + offset;
    function toggle() {
      if (task) void useSandglassStore.getState().toggleTaskDone(task.id);
      else if (edit) {
        const index = offset! + row!.line.indexOf('[') + 1;
        edit({ content: note.content.slice(0, index) + (checked ? ' ' : 'x') + note.content.slice(index + 1) });
      }
    }
    return (
      <li className="sg-note-todo" data-line={node?.position?.start.line} data-done={checked || undefined}>
        <button type="button" role="checkbox" aria-checked={checked} aria-label={task ? task.title : row.text}
          className="shrink-0" disabled={!task && !edit} onClick={toggle}>
          <Icon size={16} />
        </button>
        {task && row.taskOnly && !multiline ? (
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" id={id}
            onClick={() => open({ kind: 'task', id: task.id }, id)}>
            <span className="sg-note-link"><LinkLabel text={task.title} /></span>
            <span className="ml-auto flex shrink-0 items-center gap-1 text-[12px] text-[var(--ink-muted)]">
              {TASK_BOARD_LABEL[task.boardStatus]} <ArrowUpRight size={13} />
            </span>
          </button>
        ) : (
          <>
            <div className="min-w-0 flex-1">{children}</div>
            {!checked && !row.taskId && project?.status !== 'done' && (
              <button type="button" className="px-btn-primary sg-note-convert" id={id} onClick={() => convert(offset)}>
                <ListPlus size={14} />{note.projectId ? '转成任务' : '转成临时待办'}
              </button>
            )}
          </>
        )}
      </li>
    );
  },
};

/** 笔记页与项目中的只读预览共用。项目中可以转换待办，但不能改写普通清单。 */
export function NotePreview({ note, origin, edit, split, query = '', sensitive = false, current, countMatches }: {
  current?: number; countMatches?: (count: number) => void;
  query?: string; sensitive?: boolean;
  note: NoteItem; origin: NavigationOrigin; edit?: PreviewContext['edit']; split?: boolean;
}) {
  const project = useSandglassStore((s) => s.projects.find((p) => p.id === note.projectId));
  const tasks = useSandglassStore((s) => s.tasks);
  const pane = useSessionScroll('note.preview.' + note.id);
  const { open, convert, notice } = useNoteActions(note, project, tasks, origin, pos => 'note-link-' + pos);
  const mark = useMarks(s => s.mark?.key === `note:${note.id}` ? s.mark : undefined);
  useLayoutEffect(() => {
    if (!countMatches || current == null) return;
    const hits = pane.current?.querySelectorAll<HTMLElement>('mark.sg-hit');
    countMatches(hits?.length ?? 0);
    const active = hits?.[current];
    active?.classList.add('sg-current');
    active?.scrollIntoView?.({ block: 'center' });
    return () => active?.classList.remove('sg-current');
  }, [current, countMatches, pane, query, sensitive, note.content, project, tasks]);

  useEffect(() => {
    if (!mark) return;
    const blocks = [...pane.current?.querySelectorAll<HTMLElement>(':is(p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr)[data-line]') ?? []];
    const target = blocks.filter(el => Number(el.dataset.line) <= (mark.line ?? 1)).at(-1);
    target?.setAttribute('data-mark', String(mark.number));
    return () => target?.removeAttribute('data-mark');
  }, [mark, pane, note.content]);
  return (
    <div className={edit ? 'flex h-full min-h-0 min-w-0 flex-col' : undefined} style={{ borderLeft: split ? '1px solid var(--note-paper-border, var(--hairline))' : undefined }}>
      <div ref={pane} className={'sg-prose sg-note-preview [overflow-wrap:anywhere]' + (edit ? ' min-h-0 flex-1 overflow-y-auto' : ' text-sm')}>
        <Preview.Provider value={{ note, project, tasks, open, convert, edit, query, sensitive }}>
          <article>
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeSanitize, lines(note.content ? query : '', sensitive)]} components={components}>
              {note.content || '*暂无正文内容*'}
            </ReactMarkdown>
          </article>
        </Preview.Provider>
      </div>
      {notice}
    </div>
  );
}
