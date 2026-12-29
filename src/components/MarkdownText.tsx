import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';

export type Cite = { numbers: ReadonlySet<number>; active?: number; open?: (number: number) => void };
type Node = { type: string; value?: string; url?: string; children?: Node[] };
// 只认本轮核对过的编号。正文、列表和表格都处理，代码块原样保留。
const citations = (numbers: ReadonlySet<number>) => () => (tree: Node) => {
  function walk(node: Node) {
    node.children = node.children?.flatMap(child => {
      if (child.type !== 'text' || !child.value) { walk(child); return [child]; }
      return child.value.split(/(\[\d+\])/).filter(Boolean).map(value => {
        const number = Number(value.match(/^\[(\d+)\]$/)?.[1]);
        return numbers.has(number) ? { type: 'link', url: '#cite-' + number, children: [{ type: 'text', value: String(number) }] } : { type: 'text', value };
      });
    });
  }
  walk(tree);
};

// 在阶段详情和交付历史回读正文。保留普通文本的空行，不发起图片请求或打开链接。
export const MarkdownText = memo(function MarkdownText({ text, prefix, file, cite }: { text: string; prefix?: string; file?: boolean; cite?: Cite }) {
  if (!file && !/[*_`~]|\[|^[ \t]*(?:#{1,6}\s|>|[-+]\s|\d+[.)]\s)/m.test(text)) {
    return <div className="whitespace-pre-wrap break-words">{prefix}{text}</div>;
  }
  return <div className="sg-prose sg-writing-read break-words">
    {prefix}
    <ReactMarkdown remarkPlugins={cite?.numbers.size ? [remarkGfm, remarkBreaks, citations(cite.numbers)] : [remarkGfm, remarkBreaks]} skipHtml={file} rehypePlugins={file ? [rehypeSanitize] : []} components={{
      a: ({ href, children }) => cite && typeof children === 'string' && href === '#cite-' + children && cite.numbers.has(Number(children)) ?
        <>{'\u2060'}<button type="button" className="sg-cite" disabled={!cite.open} aria-label={'依据 ' + children}
          aria-current={cite.active === Number(href.slice(6)) || undefined} onClick={() => cite.open?.(Number(href.slice(6)))}>{children}</button>{'\u2060'}</> :
        <span className="sg-writing-link">{children}</span>,
      img: ({ alt }) => <span>{alt}</span>,
      input: ({ checked }) => <span>{checked ? '☑ ' : '☐ '}</span>,
    }}>{text}</ReactMarkdown>
  </div>;
});
