import { resolveScope, type Scope } from '../domain/assistant/scope';
import type { Project, SandglassSnapshot } from '../domain/types';
import { inspectMaterial, materialMessage, releaseVideo, type Preview } from '../platform/materials';

export type MaterialChoice = {
  projectId: string; id: string; path: string; label: string; deliverables: string[];
};
export type AttachedMaterial = MaterialChoice & {
  format: 'text' | 'docx' | 'pptx' | 'table' | 'pdf';
  text: string; chars: number; truncated: boolean; summary: string;
};

// 旧版 kind='path' 未区分文件与目录，无扩展名路径视为目录不列入单份文件选择。
const isSelectableFile = (r: Project['localPaths'][number]) => r.kind === 'file' ||
  (r.kind === 'path' && !/[\\/]$/.test(r.path) && /[^.]\.[a-z0-9]{1,10}$/i.test(r.path.split(/[\\/]/).pop() ?? ''));

export function materialChoices(project: Project): MaterialChoice[] {
  return project.localPaths.filter(isSelectableFile).map(({ id, path, label }) => ({
    projectId: project.id, id, path,
    label: label.split(/[\\/]/).pop()?.trim() || path.split(/[\\/]/).pop() || '本地文件',
    deliverables: project.deliverables.filter(d => d.materialRefs.some(r => r.id === id)).map(d => d.title),
  }));
}

// 仅在本机比对，不能放进 Scope 或 Turn。
export function materialKey(data: SandglassSnapshot, scope: Scope, file: MaterialChoice) {
  if (!scope.projects.includes(file.projectId)) return;
  const project = resolveScope(data, scope).projects.find(p => p.id === file.projectId);
  if (project?.localPaths.some(r => r.id === file.id && r.path === file.path && isSelectableFile(r))) {
    return JSON.stringify([file.projectId, file.id, file.path]);
  }
}

const limit = 8000;
const normalize = (value: string) => value.replace(/\r\n?/g, '\n').replaceAll('\0', '').trim();
const folder = '仅支持读取单个本地文件，不读取整个文件夹';
const unsupported = '暂不支持读取这类资料的正文，请选择文本、文档、表格或 PDF';
const errors: Record<string, string> = {
  officeInvalid: '文档或表格损坏、加密或格式不兼容，无法提取正文',
  officeLimit: '文档或表格超过本机预览上限，无法提取正文',
  tooLarge: 'PDF 超过 24 MB，无法提取正文',
  unsupported,
};
type Content = Pick<AttachedMaterial, 'format' | 'text' | 'chars' | 'truncated' | 'summary'>;

function excerpt(format: Content['format'], raw: string, partial: boolean, prefix = ''): Content {
  const text = raw.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
  if (!text) throw new Error('这份资料没有可提取的正文');
  const truncated = partial || text.length < raw.length;
  const summary = prefix + '约 ' + text.length.toLocaleString('en-US') + ' 字' + (truncated ? '（已截断）' : '');
  return { format, text, chars: text.length, truncated, summary };
}

function pageReader(format: 'pdf' | 'docx' | 'pptx') {
  const unit = format === 'pptx' ? '张' : '页';
  let text = '', read = 0;
  return {
    add(page: string) {
      read++;
      const content = normalize(page);
      if (content) text += (text ? '\n' : '') + '【第 ' + read + ' ' + unit + '】\n' + content;
      return text.length < limit;
    },
    finish(total: number, partial = false) {
      if (!text && format === 'pdf') throw new Error('这份 PDF 没有可提取的文字层（可能是扫描件），未发送正文');
      return excerpt(format, text, partial || read < total, '已读前 ' + read + '/' + total + ' ' + unit + ' · ');
    },
  };
}

export function formatMaterial(preview: Preview): Content {
  switch (preview.kind) {
    case 'text': return excerpt('text', normalize(preview.text), preview.truncated);
    case 'document': {
      const reader = pageReader(preview.slides ? 'pptx' : 'docx');
      for (const page of preview.pages) if (!reader.add(page.join('\n'))) break;
      return reader.finish(preview.pages.length, preview.truncated);
    }
    case 'table': {
      let text = '', read = 0, rows = 0;
      for (const sheet of preview.sheets) {
        if (text.length >= limit) break;
        read++;
        let heading = '【工作表：' + sheet.name + '】\n';
        for (const [line, cells] of sheet.rows) {
          if (text.length >= limit) return excerpt('table', text, true, '已读 ' + read + ' 表 · ' + rows + ' 行 · ');
          if (!cells.some(c => c.trim())) continue;
          text += (text ? '\n' : '') + heading + line + '：' + cells.map(c => c.replace(/\s+/g, ' ').trim()).join(' | ');
          heading = '';
          rows++;
        }
      }
      return excerpt('table', text, preview.truncated || read < preview.sheets.length, '已读 ' + read + ' 表 · ' + rows + ' 行 · ');
    }
    case 'file': throw new Error(errors[preview.format] ?? unsupported);
    case 'video': throw new Error('暂不支持读取视频正文');
  }
}

export async function readMaterial(file: MaterialChoice, signal: AbortSignal): Promise<AttachedMaterial> {
  signal.throwIfAborted();
  const target = { projectId: file.projectId, id: file.id, root: file.path, relative: '' };
  const preview = await inspectMaterial(target, 'inspect').catch(error => {
    signal.throwIfAborted();
    throw new Error(errors[String(error)] ?? materialMessage(error));
  });
  if (preview.kind === 'video') releaseVideo(preview.token);
  signal.throwIfAborted();
  if (preview.kind === 'directory') throw new Error(folder);
  if (preview.kind === 'opened') throw new Error(unsupported);
  if (preview.kind !== 'file' || preview.format !== 'pdf') return { ...file, ...formatMaterial(preview) };
  const reader = pageReader('pdf');
  let total: number;
  try {
    const { readPdf } = await import('./materialPdf');
    signal.throwIfAborted();
    total = await readPdf(target, signal, reader.add);
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(errors[String(error)] ?? '无法读取 PDF，请检查文件是否加密或损坏');
  }
  signal.throwIfAborted();
  return { ...file, ...reader.finish(total) };
}
