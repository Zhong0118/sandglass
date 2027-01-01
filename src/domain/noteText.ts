import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';

export function noteSummary(content: string) {
  // 列表只解析开头，避免每次输入都重新解析整篇长文。
  const tree = fromMarkdown(content.slice(0, 1024));
  const parts: string[] = [];
  visit(tree, node => {
    if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') {
      parts.push(node.value.replace(/^\[[ xX]\]\s+|^\[!\w+\]|~~/g, '').replace(/\|/g, ' '));
    }
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function noteOutline(content: string) {
  const headings: { level: number; label: string; line: number }[] = [];
  visit(fromMarkdown(content), 'heading', node => {
    if (node.depth <= 3 && node.position) headings.push({
      level: node.depth, label: toString(node).replace(/~~/g, '') || '未命名标题', line: node.position.start.line,
    });
  });
  return headings;
}

export function noteWords(content: string) {
  return content.replace(/!\[[^\]\n]*\]\([^)]*\)|\]\([^)]*\)/g, ' ')
    .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{Script=Latin}\p{N}]+|\p{L}/gu)?.length ?? 0;
}

export const calloutType = (text: string) =>
  /^\s*>?\s*\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]/i.exec(text)?.[1].toLowerCase();
