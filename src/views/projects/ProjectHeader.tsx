import { markOf, useMarks } from '../../assistant/marks';
import { DraftDate } from '../../components/DraftMark';
import { ProjectLinkKind } from '../../components/ProjectLinkKind';
import { useDialogEscape } from '../../hooks/useDialogKeyboard';
import { LocalMaterial } from './LocalMaterial';
import { MaterialVersions } from './MaterialVersions';
import { MaterialChecks } from './MaterialChecks';
import { MaterialReuse } from './MaterialReuse';
import { useLayoutEffect, useRef, useState } from 'react';
import { useMaterialIndex } from './useMaterialIndex';
import { projectMaterialCount } from '../../domain/deliverables';
import type { NavigationOrigin } from '../../store/types';
import { DeliverableResources } from './DeliverableResources';
import { AnimatePresence, motion } from 'framer-motion';
import { Archive, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, FileSearch, Flag, FolderOpen, History, PanelLeft, Plus, X } from 'lucide-react';
import { AnchoredPopover } from '../../components/AnchoredPopover';
import { PhaseReportDialog } from '../../components/PhaseReportButton';
import { PixelMeter } from '../../components/PixelMeter';
import { Dialog } from '../../components/Dialog';
import { useToday } from '../../hooks/useToday';
import { needsFollowUp } from '../../domain/projectStatus';
import { PinButton } from '../../components/PinButton';
import { DateField } from '../../components/DateField';
import { Select } from '../../components/Select';
import { PROJECT_STATUS_OPTIONS } from '../../components/statusOptions';
import { phaseCode, phaseName } from '../../domain/phase';
import { dateRangeLabel } from '../../domain/pageStatus';
import type { ProjectHealthItem } from '../../domain/telemetry';
import type { Project, ProjectStatus } from '../../domain/types';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort, isoDateOfTs } from '../../utils/date';
import { displayUrl } from './shared';
import { PendingDeliveries } from '../../components/Intake';
import { HandoffRow, ResumeRow } from './ResumeRow';

export type StudioTab = 'board' | 'milestones' | 'notes' | 'context';

const STATUS_HINT: Record<ProjectStatus, string> = {
  planned: '还没开始：不上首页轨道，不提醒停滞',
  active: '正在推进：上首页轨道，5 天没动静会提示停滞',
  blocked: '写下等待原因。设置跟进日后，过了那天再提醒',
  done: '做完了：记下完成日期，收进项目切换菜单里的已归档',
};

/** 「资料 N」：本地路径和外部链接收进一个下拉，目录原位查看，链接在外部打开 */
export function ResourceMenu({ project, onBind, origin }: { project: Project; onBind: () => void; origin?: NavigationOrigin }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState(false);
  const [checking, setChecking] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const count = projectMaterialCount(project);
  const index = useMaterialIndex(project);
  const attached = new Set(project.deliverables.flatMap(d => d.materialRefs.map(r => r.id)));
  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };
  useDialogEscape(open, () => { setOpen(false); trigger.current?.focus(); });
  useLayoutEffect(() => {
    if (!open) return;
    const align = () => {
      if (trigger.current) setAlignRight(trigger.current.getBoundingClientRect().left + 368 > window.innerWidth);
    };
    align();
    window.addEventListener('resize', align);
    return () => window.removeEventListener('resize', align);
  }, [open]);
  return (
    <div className="relative">
      <button
        type="button"
        ref={trigger} tabIndex={0}
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        title="本地路径和外部链接"
        className="flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
        style={{ border: '1px solid var(--hairline-strong)', color: 'var(--ink-secondary)' }}
      >
        <FolderOpen size={12} style={{ color: 'var(--accent)' }} />
        资料 <span className="font-mono-num">{count}</span>
        <ChevronDown size={11} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
            <motion.div
              role="menu" data-material-group=""
              aria-label="资料"
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -3, scale: 0.98, transition: { duration: 0.1 } }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              className={`sg-menu absolute ${alignRight ? 'right-0' : 'left-0'} top-9 z-40 max-h-[60vh] w-[min(360px,90vw)] overflow-y-auto p-1`}
            >
              {count === 0 && <p className="px-2 py-2 text-xs text-[var(--ink-muted)]">还没有绑定路径或链接</p>}
              {project.localPaths.filter(lp => !lp.deliverableOnly && !attached.has(lp.id)).map(lp => {
                const material = index.byId.get(lp.id)!;
                return <LocalMaterial origin={origin} key={lp.id} projectId={project.id} item={lp} menu
                  preview={index.repeated(material) ? { material, directory: index.directory(material) } : undefined}>
                  <MaterialReuse projectId={project.id} kind={lp.kind} value={lp.path} />
                </LocalMaterial>;
              })}
              {project.links.filter(l => !l.deliverableOnly && !attached.has(l.id)).map((lnk) => (
                <button
                  key={lnk.id}
                  type="button"
                  role="menuitem"
                  onClick={() => run(() => void desktopBridge.openExternal(lnk.url))}
                  title={lnk.url}
                  className="sg-menu-item flex w-full items-center gap-2 text-left"
                >
                  <ProjectLinkKind kind={lnk.kind} />
                  <span className="min-w-0 flex-1 truncate">{lnk.label}</span>
                  <MaterialReuse projectId={project.id} kind={'link'} value={lnk.url} />
                  <span className="font-mono-num max-w-[45%] shrink-0 truncate text-[11px] text-[var(--ink-muted)]">{displayUrl(lnk.url)}</span>
                </button>
              ))}
              <DeliverableResources project={project} origin={origin} onChoose={() => setOpen(false)} />
              <div className="mt-1 pt-1" style={{ borderTop: '1px solid var(--hairline)' }}>
                <button type="button" role="menuitem" onClick={() => run(() => setChecking(true))}
                  className="sg-menu-item flex w-full items-center gap-2 text-left text-[var(--ink-muted)]">
                  <FileSearch size={13} />检查本地资料
                </button>
                <button type="button" role="menuitem" onClick={() => run(() => setVersions(true))}
                  className="sg-menu-item flex w-full items-center gap-2 text-left text-[var(--ink-muted)]">
                  <History size={13} />附件版本
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => run(onBind)}
                  className="sg-menu-item flex w-full items-center gap-2 text-left text-[var(--ink-muted)]"
                >
                  <Plus size={13} />
                  绑定路径 / 链接
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
      {versions && <MaterialVersions key={project.id} project={project} onClose={() => { setVersions(false); trigger.current?.focus(); }} />}
      {checking && <MaterialChecks projectId={project.id} onClose={() => { setChecking(false); trigger.current?.focus(); }} />}
    </div>
  );
}

/** 「项目概况」：起止、三项进度和投入收在下拉卡片里，项目头那一行不动 */
function OverviewMenu({ health }: { health: ProjectHealthItem }) {
  const { project, work } = health;
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const rows = [
    { label: '阶段收尾', done: work.closed, total: project.milestones.length, title: `阶段推进 ${health.progress.percent}% · 已收尾阶段加当前阶段任务进度，交付单独验收` },
    { label: '任务完成', done: work.done, total: work.total, title: '整个项目的任务完成数，不含重复任务' },
    { label: '交付验收', done: work.delivered, total: project.deliverables.length, title: '已交付 / 全部交付物' },
  ].filter(r => r.total > 0);
  return <>
    <button ref={anchor} type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="sg-link inline-flex shrink-0 items-center gap-1 px-1 py-1">
      项目概况<ChevronDown size={14} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}/>
    </button>
    <AnchoredPopover anchor={anchor} open={open} onClose={() => setOpen(false)} width={316} label="项目概况" avoidEdges>
      <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2.5 px-2 pb-3 pt-1.5 text-[13px]">
        <dt className="text-[var(--ink-muted)]">起止</dt>
        <dd className="font-mono-num col-span-2 text-right">{project.deadline ? dateRangeLabel(project.startDate, project.deadline) : `${project.startDate} 起`}</dd>
        {rows.map(({ label, done, total, title }) => <div key={label} className="contents" title={title}>
          <dt className="text-[var(--ink-muted)]">{label}</dt>
          <dd aria-hidden><PixelMeter dots blocks={Math.min(20, total)} height={6} value={100 * done / total} color="var(--progress)" emptyColor="var(--dot-inactive)"/></dd>
          <dd className="font-mono-num text-right">{done}/{total}</dd>
        </div>)}
        <dt className="text-[var(--ink-muted)]">累计投入</dt>
        <dd className="font-mono-num col-span-2 text-right">{formatHoursShort(health.totalFocusMinutes)}</dd>
      </dl>
      <div className="flex items-center justify-between border-t border-[var(--hairline)] pt-1.5">
        {project.status !== 'done' && <PinButton projectId={project.id} pinned={project.pinned} withLabel />}
        <button type="button" className="ml-auto flex h-6 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--bg-hover)]" title="复制结构化项目汇报（Markdown）"
          onClick={() => { setOpen(false); setReporting(true); }}><Copy size={12}/>复制项目汇报</button>
      </div>
    </AnchoredPopover>
    {reporting && <PhaseReportDialog project={project} milestoneId={null} close={() => { setReporting(false); anchor.current?.focus({ preventScroll: true }); }}/>}
  </>;
}

/** 项目头一行：状态 · 重点 · 上次停在 · 资料 · 项目概况。阻塞原因、已归档另起一行 */
export function ProjectHeader({ health, onOpenContext, resourceOrigin }: { health: ProjectHealthItem; onOpenContext: () => void; resourceOrigin?: NavigationOrigin }) {
  const project = health.project;
  const mark = useMarks(s => markOf(s.mark, `project:${project.id}`));
  const today = useToday();
  const quietWait = !!project.blockedFollowUpDate && !needsFollowUp(project.blockedFollowUpDate, today);
  const setProjectStatus = useSandglassStore((s) => s.setProjectStatus);
  // 「阻塞」原因输入框；带上项目 id
  const [blockDraft, setBlockDraft] = useState<{ projectId: string; reason: string; followUp: string } | null>(null);

  return (
    <>
      <section className="flex flex-col gap-2">
        <div data-mark={mark} data-room className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs" style={{ color: 'var(--ink-secondary)' }}>
          <Select
            ariaLabel="项目状态"
            variant="pill"
            value={project.status}
            options={PROJECT_STATUS_OPTIONS}
            onChange={(status) => {
              if (status === 'blocked') setBlockDraft({ projectId: project.id, reason: project.blockedReason, followUp: project.blockedFollowUpDate ?? '' });
              else void setProjectStatus(project.id, status);
            }}
            title={STATUS_HINT[project.status]}
            menuWidth={200}
          />
          {project.status !== 'done' && <PinButton projectId={project.id} pinned={project.pinned} />}
          <DraftDate mark={`project:${project.id}`} name={project.title + ' 截止日'} />
          <div className="min-w-0 flex-1 basis-[240px]"><ResumeRow key={project.id} project={project} origin={resourceOrigin} /></div>
          <ResourceMenu project={project} onBind={onOpenContext} origin={resourceOrigin} />
          <OverviewMenu key={project.id} health={health} />
        </div>

        {project.status === 'blocked' && (
          <button
            type="button"
            onClick={() => setBlockDraft({ projectId: project.id, reason: project.blockedReason, followUp: project.blockedFollowUpDate ?? '' })}
            className="flex w-fit max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-left text-xs font-medium"
            style={{ background: quietWait ? 'var(--badge-bg)' : 'var(--danger-soft)', color: quietWait ? 'var(--ink-muted)' : 'var(--danger)' }}
            title="修改阻塞原因和跟进日期"
          >
            <CircleAlert size={12} className="shrink-0" />
            <span className="truncate">阻塞：{project.blockedReason || '（未写原因）'}{project.blockedFollowUpDate && (quietWait ? ` · ${project.blockedFollowUpDate} 再问` : ' · 待跟进')}</span>
          </button>
        )}
        {project.status === 'done' && (
          <div
            className="flex w-fit flex-wrap items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-xs"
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
        {/* 交接接着「上次停在」读，待确认的定稿另成一组，离工具栏最近 */}
        <HandoffRow project={project} origin={resourceOrigin} />
        <PendingDeliveries projectId={project.id} />
      </section>

      <Dialog open={!!blockDraft} onClose={() => setBlockDraft(null)} size="sm" ariaLabel="阻塞原因">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!blockDraft || !blockDraft.reason.trim()) return;
            void setProjectStatus(blockDraft.projectId, 'blocked', blockDraft.reason, { blockedFollowUpDate: blockDraft.followUp || null });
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
            <div className="flex items-center justify-between gap-2 text-[var(--ink-secondary)]">哪天再问
              <DateField label="哪天再问" value={blockDraft?.followUp ?? ''} onChange={(v) => setBlockDraft((d) => d && { ...d, followUp: v })} />
            </div>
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

/** 任务板与阶段列表、全景共用查看范围，切换不会改变项目的实际进度。 */
export function ProjectToolbar({
  project,
  studioTab,
  setStudioTab,
  taskCount,
  noteCount,
  milestoneFilter,
  setMilestoneFilter,
  onSidebarLayout,
}: {
  project: Project;
  studioTab: StudioTab;
  setStudioTab: (tab: StudioTab) => void;
  taskCount: number;
  noteCount: number;
  milestoneFilter: string;
  setMilestoneFilter: (id: string) => void;
  onSidebarLayout?: () => void;
}) {
  const tabs = [
    { key: 'board', label: '任务板', count: taskCount },
    { key: 'milestones', label: '阶段与交付', count: project.milestones.length },
    { key: 'notes', label: '笔记', count: noteCount },
    { key: 'context', label: '资料与设置', count: null },
  ] as const;
  const currentPhase = project.milestones.find((m) => !m.done);
  const phaseOptions = [
    { value: 'all', label: '全部阶段' },
    ...project.milestones.map((ms, idx) => ({
      value: ms.id,
      label: `${phaseCode(idx)} · ${phaseName(ms.title)}`,
      hint: ms.done ? '已完成' : ms === currentPhase ? '当前' : undefined,
    })),
  ];
  const index = phaseOptions.findIndex(o => o.value === milestoneFilter);
  const selected = phaseOptions[index] ?? phaseOptions[0];
  const arrow = 'flex size-6 items-center justify-center rounded-[var(--radius-sm)] hover:enabled:bg-[var(--bg-hover)] disabled:opacity-30';

  return (
    <div className="@container shrink-0">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="项目视角" className="relative flex shrink-0 rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--bg-sidebar)' }}>
          {tabs.map((tab) => {
            const on = studioTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setStudioTab(tab.key)}
                className="relative z-10 flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 font-semibold @min-[520px]:px-3"
                style={{ color: on ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
              >
                {on && (
                  <motion.span
                    layoutId="studio-tab-pill"
                    transition={{ duration: 0.15 }}
                    className="absolute inset-0 -z-10 rounded-[var(--radius-sm)]"
                    style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
                  />
                )}
                {tab.label}
                {tab.count !== null && <span className="font-mono-num text-[11px] font-normal opacity-80 @max-[510px]:hidden">{tab.count}</span>}
              </button>
            );
          })}
        </div>

        {(studioTab === 'board' || studioTab === 'milestones') && project.milestones.length > 0 && (
          <div className="sg-phase-pick flex min-w-[108px] flex-1 items-center gap-0.5 @max-[432px]:basis-full">
            <Select
              ariaLabel="按阶段筛选"
              title={selected.label}
              value={selected.value}
              options={phaseOptions}
              onChange={setMilestoneFilter}
              menuWidth={300}
              className="max-w-[320px]"
              display={
                <span className="flex min-w-0 items-center gap-1.5">
                  <Flag size={11} strokeWidth={2.4} className="shrink-0" style={{ color: project.color }} />
                  <span className="truncate">{selected.label}</span>
                </span>
              }
            />
            {index > 0 && phaseOptions.length > 2 && <div className="flex shrink-0 text-[var(--ink-secondary)]">
              <button type="button" className={arrow} aria-label="上一阶段" title={index > 1 ? phaseOptions[index - 1].label : '已是第一阶段'}
                disabled={index === 1} onClick={() => setMilestoneFilter(phaseOptions[index - 1].value)}><ChevronLeft size={14}/></button>
              <button type="button" className={arrow} aria-label="下一阶段" title={phaseOptions[index + 1]?.label ?? '已是最后阶段'}
                disabled={index === phaseOptions.length - 1} onClick={() => setMilestoneFilter(phaseOptions[index + 1].value)}><ChevronRight size={14}/></button>
            </div>}
          </div>
        )}

        {onSidebarLayout && (
          <button
            type="button"
            onClick={onSidebarLayout}
            title="项目列表改为竖排侧栏"
            aria-label="项目列表改为竖排侧栏"
            className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-btn)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <PanelLeft size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
