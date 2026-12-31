import { useRef, useState, type ReactNode } from 'react';
import { ClipboardCopy, X } from 'lucide-react';
import type { Project } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { copyAiPrompt } from '../platform/copyAiPrompt';
import { buildPhaseReportAiPrompt } from '../utils/aiCopyPrompts';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';
import { Dialog } from './Dialog';
import { desktopBridge } from '../platform/desktop';

export function PhaseReportButton({ project, milestoneId, children, className, style, title }: {
  project: Project; milestoneId: string | null; children: ReactNode; className?: string; style?: React.CSSProperties; title?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }); };
  return <>
    <button ref={button} type="button" tabIndex={0} title={title} className={className} style={style} onClick={() => setOpen(true)}>{children}</button>
    {open && <PhaseReportDialog project={project} milestoneId={milestoneId} close={close}/>}
  </>;
}
export function PhaseReportDialog({ project, milestoneId, close }: { project: Project; milestoneId: string | null; close: () => void }) {
  const [links, setLinks] = useState(false);
  const tasks = useSandglassStore(s => s.tasks);
  const focusSessions = useSandglassStore(s => s.focusSessions);
  const notes = useSandglassStore(s => s.notes);
  const markdown = buildProjectPhaseReportMarkdown(project, tasks, focusSessions, milestoneId, notes, links);
  async function copy() {
    const { showToast } = useSandglassStore.getState();
    try {
      await navigator.clipboard.writeText(markdown);
      showToast('已复制结构化阶段汇报 Markdown 到剪贴板');
    } catch {
      try {
        const file = milestoneId ? `stage-${milestoneId}.md` : `report-${project.id}.md`;
        if (!await desktopBridge.saveTextFile(file, markdown)) return;
        showToast('已导出阶段汇报');
      } catch (err) {
        showToast('导出汇报失败：' + String(err));
        return;
      }
    }
    close();
  }
  const title = milestoneId ? '阶段汇报' : '项目汇报';
  async function copyForAi() {
    const prompt = buildPhaseReportAiPrompt(project, tasks, focusSessions, milestoneId, notes, links);
    if (await copyAiPrompt(title, `report-${milestoneId ?? project.id}-ai.md`, prompt)) close();
  }
  return <Dialog open containFocus onClose={close} size="md" ariaLabel={title}>
    <header className="flex items-center justify-between px-5 pt-4"><h2 className="sg-section-title">{title}</h2>
      <button type="button" tabIndex={0} onClick={close} aria-label="关闭汇报"><X size={16}/></button></header>
    <label className="flex items-center gap-2 px-5 py-3 text-xs"><input autoFocus type="checkbox" tabIndex={0} checked={links} onChange={e => setLinks(e.target.checked)}/>附上网页链接</label>
    <pre className="mx-5 min-h-0 overflow-y-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)] bg-[var(--bg-elevated)] p-3 text-xs leading-relaxed">{markdown}</pre>
    <footer className="flex items-center justify-end gap-2 px-5 py-3 text-xs"><button type="button" tabIndex={0} className="h-[30px] rounded-[var(--radius-btn)] px-2.5 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]" onClick={close}>关闭</button>
      <button type="button" tabIndex={0} className="flex h-[30px] items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--hairline-strong)] px-2.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]" onClick={() => void copyForAi()}>
        <ClipboardCopy size={13} aria-hidden="true"/>复制给 AI
      </button>
      <button type="button" tabIndex={0} className="px-btn-primary h-[30px] rounded-[var(--radius-btn)] bg-[var(--accent)] px-3" onClick={() => void copy()}>复制汇报</button></footer>
  </Dialog>;
}
