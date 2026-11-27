import type { DeliverableStatus, Project } from '../../domain/types';
import { PROJECT_COLOR_SLOTS } from '../../domain/projectColors';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../../utils/artifactExport';

export const COLOR_PRESETS = PROJECT_COLOR_SLOTS;

export const DELIVERABLE_TONE: Record<DeliverableStatus, { bg: string; fg: string }> = {
  not_started: { bg: 'var(--badge-bg)', fg: 'var(--ink-muted)' },
  in_progress: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' },
  review: { bg: 'var(--warning-soft)', fg: 'var(--warning)' },
  delivered: { bg: 'var(--success-soft)', fg: 'var(--success)' },
  rework: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
};

export async function openLocalPath(path: string) {
  const res = await desktopBridge.openLocalPath(path);
  useSandglassStore.getState().showToast(res.message);
}

/** 复制项目 / 阶段汇报 Markdown；剪贴板不可用时存成文件 */
export async function copyPhaseReport(project: Project, milestoneId: string | null) {
  const { tasks, focusSessions, notes, showToast } = useSandglassStore.getState();
  const md = buildProjectPhaseReportMarkdown(project, tasks, focusSessions, milestoneId, notes);
  try {
    await navigator.clipboard.writeText(md);
    showToast('已复制结构化阶段汇报 Markdown 到剪贴板');
  } catch {
    const saved = await desktopBridge.saveTextFile(`report-${project.id}.md`, md);
    if (saved) showToast(`已导出阶段汇报：${saved}`);
  }
}
