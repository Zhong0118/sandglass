import { useState } from 'react';
import { motion } from 'framer-motion';
import { Archive, Building2, CircleAlert, Copy, ExternalLink, FileCode2, FolderOpen, Pencil, Plus, X } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { PinButton } from '../../components/PinButton';
import { ProjectTagMenu } from '../../components/ProjectTagPicker';
import type { ProjectHealthItem } from '../../domain/telemetry';
import { PROJECT_STATUS_LABEL, type ProjectStatus } from '../../domain/types';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort, isoDateOfTs } from '../../utils/date';
import { copyPhaseReport, openLocalPath } from './shared';

export type StudioTab = 'board' | 'milestones' | 'context';

const PROJECT_STATUSES: ProjectStatus[] = ['planned', 'active', 'blocked', 'done'];
const STATUS_HINT: Record<ProjectStatus, string> = {
  planned: '还没开始：不上首页轨道，不提醒停滞',
  active: '正在推进：上首页轨道，5 天没动静会提示停滞',
  blocked: '在等别人或外部条件：要写一句原因，首页和周报里标红显示',
  done: '做完了：记下完成日期，收进「全部」菜单里的已归档',
};

/** 项目头：分类、日期与进度、状态切换、现场链接，以及下方的视角切换；阻塞原因弹窗也在这里 */
export function ProjectHeader({
  health,
  taskCount,
  studioTab,
  setStudioTab,
}: {
  health: ProjectHealthItem;
  taskCount: number;
  studioTab: StudioTab;
  setStudioTab: (tab: StudioTab) => void;
}) {
  const project = health.project;
  const setProjectStatus = useSandglassStore((s) => s.setProjectStatus);
  // 「阻塞」原因输入框；带上项目 id
  const [blockDraft, setBlockDraft] = useState<{ projectId: string; reason: string } | null>(null);
  const handleOpenLocalPath = openLocalPath;
  const handleCopyPhaseReport = (milestoneId: string | null) => copyPhaseReport(project, milestoneId);

  return (
    <>
      <section className="pt-1">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <ProjectTagMenu projectId={project.id} tag={project.tag} />
              {project.stakeholder && (
                <span
                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
                >
                  <Building2 size={11} />
                  <span style={{ color: 'var(--ink-muted)' }}>服务对象</span>
                  {project.stakeholder}
                </span>
              )}
              <span className="font-mono-num text-xs" style={{ color: 'var(--ink-muted)' }}>
                {project.startDate} ~ {project.deadline ?? '持续'} · 投入{' '}
                {formatHoursShort(health.totalFocusMinutes)}
              </span>
              <span
                className="font-mono-num text-xs"
                style={{ color: 'var(--ink-muted)' }}
                title="进度按阶段算：已完成的阶段 + 当前阶段里任务的完成比例；重复任务不计入"
              >
                · {health.progress.label} · {health.progressPercent}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <h2 className="sg-display min-w-0 text-[22px] leading-tight tracking-[-0.01em]">{project.title}</h2>
              <button
                type="button"
                onClick={() => setStudioTab('context')}
                className="flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--ink-muted)' }}
                title="修改名称、颜色、日期、服务对象与说明"
              >
                <Pencil size={12} />
                编辑
              </button>
            </div>
            {project.status === 'blocked' && (
              <button
                type="button"
                onClick={() => setBlockDraft({ projectId: project.id, reason: project.blockedReason })}
                className="mt-1.5 flex max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-left text-xs font-medium"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                title="点击修改阻塞原因"
              >
                <CircleAlert size={12} className="shrink-0" />
                <span className="truncate">阻塞：{project.blockedReason || '（未写原因）'}</span>
              </button>
            )}
            {project.status === 'done' && (
              <div
                className="mt-1.5 flex w-fit flex-wrap items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-xs"
                style={{ background: 'var(--success-soft)', color: 'var(--success)' }}
              >
                <Archive size={12} />
                {project.completedAt ? `${isoDateOfTs(project.completedAt)} 完成，` : '已完成，'}已归档
                <button
                  type="button"
                  onClick={() => void setProjectStatus(project.id, 'active')}
                  className="font-semibold underline-offset-2 hover:underline"
                >
                  重新启用
                </button>
              </div>
            )}
            {project.description && (
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                {project.description}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {project.localPaths.map((lp) => (
                <button
                  key={lp.id}
                  type="button"
                  onClick={() => void handleOpenLocalPath(lp.path)}
                  title={`点击打开：${lp.path}`}
                  className="flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                >
                  {lp.kind === 'folder' ? (
                    <FolderOpen size={12} style={{ color: 'var(--accent)' }} />
                  ) : (
                    <FileCode2 size={12} style={{ color: 'var(--accent)' }} />
                  )}
                  <span>{lp.label}</span>
                </button>
              ))}
              {project.links.map((lnk) => (
                <button
                  key={lnk.id}
                  type="button"
                  onClick={() => void desktopBridge.openExternal(lnk.url)}
                  title={lnk.url}
                  className="flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium hover:bg-[var(--accent-soft)]"
                  style={{ background: 'var(--badge-bg)', color: 'var(--accent-ink)' }}
                >
                  <ExternalLink size={12} />
                  <span>{lnk.label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => setStudioTab('context')}
                className="flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <Plus size={12} />
                绑定路径 / 链接
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {project.status !== 'done' && <PinButton projectId={project.id} pinned={project.pinned} withLabel />}
            <div className="flex rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--badge-bg)' }}>
              {PROJECT_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    if (st === project.status) return;
                    if (st === 'blocked') setBlockDraft({ projectId: project.id, reason: project.blockedReason });
                    else void setProjectStatus(project.id, st);
                  }}
                  title={STATUS_HINT[st]}
                  className="rounded-[var(--radius-sm)] px-2 py-1 font-medium transition-colors"
                  style={{
                    background: project.status === st ? 'var(--bg-surface)' : 'transparent',
                    color: project.status === st ? 'var(--ink-primary)' : 'var(--ink-muted)',
                  }}
                >
                  {PROJECT_STATUS_LABEL[st]}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyPhaseReport(null)}
              className="sg-link flex h-8 items-center gap-1 px-1"
              title="复制结构化项目汇报（Markdown）"
            >
              <Copy size={12} />
              复制项目汇报
            </button>
          </div>
        </div>

        {/* 视角切换：独立一行，与上方的现场链接分开 */}
        <div className="mt-4 flex items-end gap-1" style={{ borderBottom: '1px solid var(--hairline)' }}>
          {(
            [
              { key: 'board', label: '阶段任务板', count: taskCount },
              { key: 'milestones', label: '阶段与交付', count: project.milestones.length },
              { key: 'context', label: '项目设置与资料', count: null },
            ] as const
          ).map((tab) => {
            const on = studioTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStudioTab(tab.key)}
                className="relative -mb-px flex items-center gap-1.5 px-3 pb-2 pt-1 text-[13px] transition-colors hover:text-[var(--ink-primary)]"
                style={{ color: on ? 'var(--ink-primary)' : 'var(--ink-muted)', fontWeight: on ? 600 : 500 }}
              >
                {tab.label}
                {tab.count !== null && (
                  <span className="font-mono-num rounded-[var(--radius-sm)] px-1 text-[10.5px]" style={{ background: 'var(--badge-bg)' }}>
                    {tab.count}
                  </span>
                )}
                {on && (
                  <motion.span
                    layoutId="studio-tab-underline"
                    transition={{ duration: 0.18 }}
                    className="absolute inset-x-2 -bottom-px h-[2px] rounded-[var(--radius-bar)]"
                    style={{ background: 'var(--accent)' }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </section>

      <Dialog open={!!blockDraft} onClose={() => setBlockDraft(null)} size="sm" ariaLabel="阻塞原因">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!blockDraft || !blockDraft.reason.trim()) return;
            void setProjectStatus(blockDraft.projectId, 'blocked', blockDraft.reason);
            setBlockDraft(null);
          }}
          className="flex flex-col"
        >
          <div className="flex items-center justify-between px-6 pb-2 pt-5">
            <span className="text-sm font-semibold">卡在哪里了？</span>
            <button type="button" onClick={() => setBlockDraft(null)} aria-label="关闭弹窗">
              <X size={16} />
            </button>
          </div>
          <div className="flex flex-col gap-2 px-6 pb-5 pt-1 text-xs">
            <input
              required
              autoFocus
              maxLength={80}
              value={blockDraft?.reason ?? ''}
              onChange={(e) => setBlockDraft((d) => (d ? { ...d, reason: e.target.value } : d))}
              placeholder="一句话，例如：等客户提供测试账号 / 等导师回复修改意见"
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            <p style={{ color: 'var(--ink-muted)' }}>
              阻塞的项目在首页和周报里标红显示这句原因，不会被算作「停滞」。等事情解决了，切回「推进中」即可。
            </p>
          </div>
          <div
            className="flex justify-end gap-2 px-6 py-3.5"
            style={{ borderTop: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}
          >
            <button type="button" onClick={() => setBlockDraft(null)} className="rounded-[var(--radius-sm)] px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="submit"
              disabled={!blockDraft?.reason.trim()}
              className="px-btn-primary rounded-[var(--radius-sm)] px-4 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
              style={{ background: 'var(--accent)' }}
            >
              标为阻塞
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
