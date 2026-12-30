import { timerIsActive } from '../../platform/timerService';
import { useMemo, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import { ArrowRight, CalendarClock, ChevronDown, ChevronRight, CircleCheck, CirclePause, FolderKanban } from 'lucide-react';
import { replaceSessionState } from '../../hooks/useSessionState';
import { AttentionPlanButton, PauseActions } from '../../components/AttentionPlan';
import { PendingRow, ReviewSource } from '../../components/Intake';
import { EmptyState } from '../../components/EmptyState';
import { computeAttention, pauseLabel, type AttentionItem, type AttentionReason } from '../../domain/attention';
import { onHomeTracks } from '../../domain/projectStatus';
import { resumeTaskOf } from '../../domain/resume';
import type { ProjectHealthItem, TodayStats } from '../../domain/telemetry';
import { useDevice } from '../../platform/screenTime';
import { DeviceSummary } from '../../components/DeviceSummary';
import type { DueItem, Project, Task } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { GradeButton } from '../../components/Grade';
import { dueDaysLeft, dueRelative, formatMoney, inRemindWindow, priceLabel } from '../../domain/dueItems';
import { desktopBridge } from '../../platform/desktop';
import { DueIcon, SettleButton } from '../due/dueUi';

const borderTop = '1px solid var(--hairline)';

/** 每行一个操作：出了问题的用按钮，其余是文字链接，一眼看出先处理哪几行 */
function RowAction({ urgent, title, onClick, children }: { urgent?: boolean; title?: string; onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className={urgent
        ? 'px-btn flex h-7 shrink-0 items-center rounded-[var(--radius-btn)] !border-[var(--accent)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--accent-ink)]'
        : 'sg-link flex h-7 shrink-0 items-center'}>
      {children}
    </button>
  );
}

function PauseDetail({ project, today, withTitle }: { project: Project; today: string; withTitle?: boolean }) {
  const openProject = useSandglassStore(s => s.openProject);
  const pause = project.attentionPause;
  if (!pause) return null;
  const due = pause.reviewDate && pause.reviewDate <= today;
  return (
    <div className={withTitle ? 'flex items-start gap-3.5 px-4 py-3' : 'mt-2 pl-[22px]'}>
      {withTitle && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: project.color }} />}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[150px]">
          {withTitle && <button type="button" onClick={() => openProject(project.id)} className="block max-w-full truncate text-left text-[13px] font-semibold hover:text-[var(--accent-ink)]">{project.title}</button>}
          <div className="flex flex-wrap items-center gap-x-1.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
            <span className="inline-flex items-center gap-1 font-medium" style={{ color: due ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
              {due ? <CalendarClock size={13} /> : !withTitle && '暂缓中 · '}{pauseLabel(pause, today)}
            </span>
            {pause.reason && <span className="break-words [overflow-wrap:anywhere]">{pause.reason}</span>}
          </div>
        </div>
        <PauseActions project={project} today={today} />
      </div>
    </div>
  );
}

function AttentionRow({ item, tasks, first, today }: { item: AttentionItem; tasks: Task[]; first: boolean; today: string }) {
  const { project } = item.health;
  const [reason, ...others] = item.reasons.filter(r => r.kind !== 'revisit');
  const [expanded, setExpanded] = useState(false);
  const openProject = useSandglassStore(s => s.openProject);
  const style = { borderTop: first ? undefined : borderTop };
  if (!reason) return <div style={style}><PauseDetail project={project} today={today} withTitle /></div>;
  return <div className="px-4 py-3" style={style}>
    <div className="flex items-baseline gap-2">
      <button type="button" onClick={() => openProject(project.id)} className="min-w-0 truncate text-left text-[13px] font-semibold hover:text-[var(--accent-ink)]" title={project.title}>
        {project.title}
      </button>
      {!!others.length && <button type="button" className="sg-link inline-flex shrink-0 items-center gap-0.5 text-xs" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)} title={expanded ? undefined : others.map(r => r.head).join('\n')}>
        {expanded ? '收起' : `另有 ${others.length} 处`}<ChevronDown size={12} aria-hidden className={expanded ? 'rotate-180' : ''} />
      </button>}
    </div>
    {/* 色条贯穿这个项目的全部原因，不逐条断开 */}
    <div className="mt-2 space-y-0.5 border-l-[3px] pl-2.5 text-[12.5px] text-[var(--ink-secondary)]" style={{ borderColor: project.color }}>
      {(expanded ? [reason, ...others] : [reason]).map(r =>
        <ReasonRow key={r.kind + (r.taskId ?? r.deliverableId ?? r.milestoneId ?? '')} reason={r} project={project} tasks={tasks} />)}
    </div>
    {project.attentionPause && <PauseDetail project={project} today={today} />}
  </div>;
}

function ReasonRow({ reason, project, tasks }: { reason: AttentionReason; project: Project; tasks: Task[] }) {
  const openProject = useSandglassStore(s => s.openProject);
  const openPhaseSlip = useSandglassStore((s) => s.openPhaseSlip);
  const openDeliverable = useSandglassStore((s) => s.openDeliverable);
  const startFocus = useSandglassStore((s) => s.startFocus);
  const timer = useSandglassStore(s => s.timer);
  const review = project.deliverables.some(d => d.id === reason.deliverableId && d.status === 'review');
  const resume = reason.kind === 'stale' && !timerIsActive(timer) ? resumeTaskOf(project, tasks) : null;
  const resumeTask = resume?.waitingFor ? null : resume;
  let label = '打开项目';
  let onClick = () => openProject(project.id);
  if (reason.kind === 'phase_overdue' && reason.milestoneId) {
    const id = reason.milestoneId;
    label = '延期或收尾';
    onClick = () => openPhaseSlip(project.id, id);
  } else if (reason.kind === 'rework' && reason.deliverableId) {
    const cardId = reason.deliverableId;
    label = '看返工原因';
    onClick = () => useSandglassStore.getState().showTimeline({ projectId: project.id, cardId, rejected: true });
  } else if (reason.taskId) {
    const id = reason.taskId;
    label = '去核验';
    onClick = () => useSandglassStore.getState().openRecord('task', id);
  } else if (reason.deliverableId) {
    const id = reason.deliverableId;
    label = review ? '去验收' : '看交付物';
    onClick = () => openDeliverable(project.id, id);
  } else if (resumeTask) {
    label = '接着做';
    onClick = () => void startFocus(resumeTask.id, 'pomodoro', undefined, timer.revision);
  }

  // 出了问题的用语义色，等本人看一眼的用正文色，强调色只留给右侧操作。
  const quiet = reason.tone === 'accent';
  return <div>
    {reason.kind !== 'pending' && <div className="flex flex-wrap items-start justify-end gap-x-3">
      <div className="min-w-0 flex-1 basis-[11.5rem] break-words py-1 leading-5">
        <span className={quiet ? 'font-medium' : 'font-semibold'} style={{ color: quiet ? 'var(--ink-primary)' : `var(--${reason.tone})` }}>{reason.head}</span>{reason.tail}
        {reason.taskId && <ReviewSource projectId={project.id} object="task" id={reason.taskId} />}
        {review && reason.deliverableId && !reason.requests && <ReviewSource projectId={project.id} object="delivery" id={reason.deliverableId} />}
      </div>
      <RowAction urgent={reason.tone === 'danger'} onClick={onClick} title={resumeTask ? `接着做：${resumeTask.title}` : undefined}>{label}</RowAction>
      {reason.kind === 'stale' && <AttentionPlanButton project={project} pause />}
    </div>}
    {reason.requests?.map(request => <PendingRow key={request.pendingId} request={request} merged={reason.kind !== 'pending'} />)}
  </div>;
}

/** 首页最多列几项快到期的到期事项（F8） */
const DUE_LIMIT = 3;

function DueAttentionRow({ item, today }: { item: DueItem; today: string }) {
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const endDueItem = useSandglassStore((s) => s.endDueItem);
  const left = dueDaysLeft(item, today);
  const verb = item.cycle === 'none' ? '处理' : item.category === 'loan' ? '还' : item.category === 'bill' ? '缴' : '续';
  const head = left < 0 ? `过了 ${-left} 天还没${verb}` : `${dueRelative(left)}${item.autoRenew ? '自动续费' : '到期'}`;
  const detail = priceLabel(item) ?? item.note;
  const tail = item.autoRenew
    ? `${item.amount === null ? '' : ` ${formatMoney(item.amount, item.currency)}`}，不想续记得取消`
    : detail ? ` · ${detail}` : '';
  return (
    <div className="flex items-center gap-2.5 px-4 py-1.5 text-[12.5px]">
      <DueIcon category={item.category} size={20} />
      <button type="button" onClick={() => jumpTo('due')} className="max-w-[45%] shrink-0 truncate text-left font-medium hover:text-[var(--accent-ink)]" title={item.title}>
        {item.title}
      </button>
      <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--ink-secondary)' }} title={head + tail}>
        <span className="font-semibold" style={{ color: left < 0 ? 'var(--danger)' : 'var(--warning)' }}>{head}</span>{tail}
      </span>
      {!item.autoRenew ? <SettleButton item={item} quiet={left >= 0} />
        : item.url ? <RowAction onClick={() => void desktopBridge.openExternal(item.url)}>去管理页</RowAction>
        : <RowAction onClick={() => endDueItem(item.id)}>不再续</RowAction>}
    </div>
  );
}

interface AttentionColumnProps {
  health: ProjectHealthItem[];
  tasks: Task[];
  todayStats: TodayStats;
  lookaheadDays: number;
  variants: Variants;
}

export function AttentionColumn({ health, tasks, todayStats, lookaheadDays, variants }: AttentionColumnProps) {
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const openProject = useSandglassStore((s) => s.openProject);
  const requests = useSandglassStore(s => s.pendingDeliveries);
  const items = useMemo(() => computeAttention(health, tasks, todayStats.todayDate, lookaheadDays, requests), [health, tasks, todayStats.todayDate, lookaheadDays, requests]);
  const dueItems = useSandglassStore((s) => s.dueItems);
  const showDue = useDevice(s => s.prefs.due);
  const due = useMemo(
    () => !showDue ? [] : dueItems.filter((i) => inRemindWindow(i, todayStats.todayDate)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [dueItems, todayStats.todayDate, showDue],
  );
  const openGantt = () => {
    replaceSessionState('calendar.viewMode', 'week', 'gantt');
    replaceSessionState('calendar.viewMode', 'month', 'gantt');
    jumpTo('calendar');
  };
  const active = health.filter((h) => onHomeTracks(h.project.status));
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const listed = new Set(items.map(item => item.health.project.id));
  const paused = health.filter(({ project: p }) => p.status !== 'done' && p.attentionPause && !listed.has(p.id))
    .sort((a, b) => (a.project.attentionPause?.reviewDate ?? 'z').localeCompare(b.project.attentionPause?.reviewDate ?? 'z'));
  const normalCount = active.filter(({ project: p }) => !p.attentionPause && !listed.has(p.id)).length;
  const pauseList = paused.length > 0 && (
    <div style={{ borderTop }}>
      <button type="button" className="flex w-full items-center gap-1.5 px-4 py-2.5 text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <CirclePause size={14} />暂缓中 · {paused.length} 个项目
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {expanded && paused.map(({ project }) => <div key={project.id} style={{ borderTop }}>
        <PauseDetail project={project} today={todayStats.todayDate} withTitle />
      </div>)}
    </div>
  );
  const pinned = active.filter((h) => h.project.pinned);
  const pinnedLinks = pinned.length > 0 && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="shrink-0">重点项目</span>
      {pinned.map(({ project }) => (
        <button key={project.id} type="button" title={project.title} onClick={() => openProject(project.id)}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--badge-bg)] px-2 py-1 text-[var(--ink-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]">
          <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: project.color }}/>
          <span className="max-w-[10rem] truncate">{project.title}</span>
          {project.attentionPause && <CirclePause size={12} aria-label="暂缓中" />}
        </button>
      ))}
    </div>
  );

  return (
    <section className="min-w-0 xl:order-1">
      <motion.div variants={variants} className="mb-2.5 flex min-h-[30px] items-center justify-between gap-2">
        <h2 className="sg-section-title flex items-baseline gap-1.5">
          需要注意
          {items.length + due.length > 0 && <span className="font-mono-num text-[14px]" style={{ color: 'var(--ink-muted)' }}>{items.length + due.length}</span>}
        </h2>
        <button type="button" className="sg-link inline-flex min-h-[30px] items-center gap-1 text-xs" aria-label="甘特时间轴 →" onClick={openGantt}>甘特时间轴 <ArrowRight size={14} aria-hidden/></button>
      </motion.div>
      <motion.div variants={variants}>
        {items.length + due.length > 0 || pauseList ? (
          <div className="overflow-hidden rounded-[var(--radius-md)] shadow-[var(--shadow-card)]" style={{ background: 'var(--bg-surface)', border: borderTop }}>
            {!items.length && !due.length && <p className="px-4 py-3 text-[12.5px] text-[var(--ink-secondary)]">暂无需要处理的提醒</p>}
            {(showAll ? items : items.slice(0, 5)).map((item, i) => <AttentionRow today={todayStats.todayDate} key={item.health.project.id} item={item} tasks={tasks} first={i === 0} />)}
            {items.length > 5 && (
              <button type="button" className="flex w-full items-center gap-1.5 px-4 py-2.5 text-[12.5px]" style={{ borderTop, color: 'var(--accent-ink)' }} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                {showAll ? '收起项目提醒' : `查看全部 · 还有 ${items.length - 5} 个项目需要注意`} <ChevronDown size={12} className={showAll ? 'rotate-180' : ''} />
              </button>
            )}
            {due.length > 0 && <div className="py-2" style={{ borderTop: items.length ? borderTop : undefined }}>
              <div className="flex items-baseline gap-1.5 px-4 pb-0.5 text-xs text-[var(--ink-muted)]">
                到期事项 <span className="font-mono-num">{due.length}</span>
                {due.length > DUE_LIMIT && <button type="button" className="sg-link ml-auto inline-flex items-center gap-1" onClick={() => jumpTo('due')}>
                  还有 {due.length - DUE_LIMIT} 项快到期 <ArrowRight size={12} />
                </button>}
              </div>
              {due.slice(0, DUE_LIMIT).map(item => <DueAttentionRow key={item.id} item={item} today={todayStats.todayDate} />)}
            </div>}
            {pauseList}
            <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[12.5px]" style={{ borderTop, background: 'var(--bg-elevated)', color: 'var(--ink-muted)' }}>
              {normalCount > 0 && <><CircleCheck size={13} style={{ color: 'var(--success)' }} />{items.length > 0 ? '其余 ' : ''}{normalCount} 个项目暂无提醒</>}
              {pinnedLinks}
              <button type="button" className="sg-link ml-auto inline-flex shrink-0 items-center gap-1" onClick={() => jumpTo('projects')}>项目工作台 <ArrowRight size={13} aria-hidden/></button>
            </div>
          </div>
        ) : active.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] px-4 py-3 text-[12.5px]" style={{ background: 'var(--bg-surface)', border: borderTop, color: 'var(--ink-muted)' }}>
            <CircleCheck size={14} style={{ color: 'var(--success)' }} />
            <span className="font-semibold" style={{ color: 'var(--ink-primary)' }}>暂无需要处理的提醒</span>
            <span className="ml-auto flex shrink-0 gap-3">
              <span>完成 <b className="font-mono-num" style={{ color: 'var(--ink-primary)' }}>{todayStats.doneCount}</b></span>
              <GradeButton g={todayStats.grade} label="评级" hint className="-my-1 px-1 py-0.5" />
            </span>
            {pinnedLinks}
          </div>
        ) : (
          <EmptyState icon={FolderKanban} className="py-4">
            {health.some(({ project }) => project.status === 'planned')
              ? '把规划中的项目切到「推进中」，就能在这里查看提醒。'
              : '新建项目后，阶段和交付提醒会出现在这里。'}
            <button type="button" className="sg-link mt-2 flex items-center gap-1" onClick={() => jumpTo('projects')}>
              项目工作台 <ArrowRight size={13} aria-hidden />
            </button>
          </EmptyState>
        )}
      </motion.div>
      <DeviceSummary place="home" date={todayStats.todayDate} scope="day" />
    </section>
  );
}
