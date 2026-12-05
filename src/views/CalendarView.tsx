import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CircleAlert,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Check,
  Copy,
  FolderOpen,
  ArrowUpRight,
  PackageCheck,
  Flag,
  X,
  ListTodo,
  Package,
} from 'lucide-react';
import { computeProjectDailyPulse, computeProjectHealth, phaseTaskCounts } from '../domain/telemetry';
import type { Milestone } from '../domain/types';
import { desktopBridge } from '../platform/desktop';
import { useSessionState } from '../hooks/useSessionState';
import { useSandglassStore } from '../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../utils/artifactExport';
import {
  daysFromToday,
  formatHoursShort,
  getWeekDates,
  shiftIso,
  todayIso,
  weekdayShort,
} from '../utils/date';
import { phaseCode, phaseName, phaseOverdueDays } from '../domain/phase';
import { Select } from '../components/Select';
import { DELIVERABLE_OPTIONS } from '../components/statusOptions';
import { liveTasks } from '../domain/projectStatus';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton, PageStatus } from '../components/PageHeaderSlots';
import { computeAttention } from '../domain/attention';
import { dateRangeLabel } from '../domain/pageStatus';

const WEEK_DAY_LIMIT = 6;

interface DragState {
  projectId: string;
  msId: string;
  pointerId: number;
  track: HTMLElement;
  mode: 'move' | 'end';
  startX: number;
  dayW: number;
  delta: number;
}

/** 拖动中的阶段起止：整条移动两头一起挪；拖右端只挪截止日，且不早于开始日 */
function dragDates(ms: Milestone, d: DragState): { startDate: string; date: string } {
  if (d.mode === 'move') return { startDate: shiftIso(ms.startDate, d.delta), date: shiftIso(ms.date, d.delta) };
  const date = shiftIso(ms.date, d.delta);
  return { startDate: ms.startDate, date: date < ms.startDate ? ms.startDate : date };
}

export function CalendarView() {
  const {
    projects,
    tasks,
    focusSessions,
    settings: { deliverableLookaheadDays },
    notes,
    openTaskDialog,
    toggleTaskDone,
    updateMilestone,
    updateDeliverable,
    openProject,
    showToast,
    openPhaseSlip,
  } = useSandglassStore();

  // 视角、范围、展开和打开的阶段面板换页再回来还在（S3）
  const [viewMode, setViewMode] = useSessionState<'gantt' | 'week'>('calendar.viewMode', 'gantt');
  const [spanDays, setSpanDays] = useSessionState<28 | 42 | 56>('calendar.spanDays', 28);
  const [windowStart, setWindowStart] = useSessionState('calendar.windowStart', () => shiftIso(todayIso(), -10));
  const [expandedProjects, setExpandedProjects] = useSessionState<Record<string, boolean>>('calendar.expanded', {});
  const [showDone, setShowDone] = useSessionState('calendar.showDone', false);
  const [inspectedStage, setInspectedStage] = useSessionState<{
    projectId: string;
    milestoneId: string;
  } | null>('calendar.inspected', null);

  const today = todayIso();
  const allHealth = useMemo(
    () => computeProjectHealth(projects, tasks, focusSessions),
    [focusSessions, projects, tasks],
  );
  const attention = useMemo(
    () => new Map(computeAttention(allHealth, tasks, today, deliverableLookaheadDays).map(({ health, reasons }) => [health.project.id, reasons[0]])),
    [allHealth, tasks, today, deliverableLookaheadDays],
  );
  const doneCount = allHealth.filter((h) => h.project.status === 'done').length;
  const healthList = showDone ? allHealth : allHealth.filter((h) => h.project.status !== 'done');
  const ganttProjectStatus = attention.size ? `${attention.size} 个项目需要注意` : `${healthList.length} 个项目`;
  // 项目多了默认只看项目总条，阶段按需展开；手动展开 / 折叠过的以手动为准
  const collapseByDefault = healthList.length > 4;
  const isProjectExpanded = (id: string) => expandedProjects[id] ?? !collapseByDefault;
  const allExpanded = healthList.every((h) => isProjectExpanded(h.project.id));
  const setAllExpanded = (expanded: boolean) =>
    setExpandedProjects(Object.fromEntries(healthList.map((h) => [h.project.id, expanded])));

  useEffect(() => {
    if (!inspectedStage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectedStage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectedStage, setInspectedStage]);

  const ganttDates = useMemo(
    () => Array.from({ length: spanDays }, (_, i) => shiftIso(windowStart, i)),
    [spanDays, windowStart],
  );

  const todayOffset = daysFromToday(today, windowStart);
  const todayPercent = ((todayOffset + 0.5) / spanDays) * 100;

  const attentionPosition = todayOffset < 0 || todayOffset >= spanDays
    ? { left: '4px' }
    : todayPercent <= 70 ? { left: `calc(${todayPercent}% + 6px)` } : { right: `calc(${100 - todayPercent}% + 6px)` };

  const weekDates = useMemo(() => getWeekDates(today), [today]);
  const weekTasks = useMemo(() => liveTasks(tasks, projects), [projects, tasks]);
  // 每个项目的每日投入点阵：只随任务 / 专注记录 / 日期范围变化，拖动阶段条时不重算
  const pulseOf = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof computeProjectDailyPulse>>();
    return (id: string) => {
      let pulse = cache.get(id);
      if (!pulse) {
        pulse = computeProjectDailyPulse(id, tasks, focusSessions, ganttDates);
        cache.set(id, pulse);
      }
      return pulse;
    };
  }, [focusSessions, ganttDates, tasks]);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());

  const calcBarGeometry = (startIso: string, endIso: string, keepVisible = false) => {
    const startIdx = daysFromToday(startIso, windowStart);
    const endIdx = daysFromToday(endIso, windowStart);
    if (!keepVisible && (endIdx < 0 || startIdx >= spanDays)) return null;
    const clampedStart = Math.min(spanDays - 1, Math.max(0, startIdx));
    const clampedEnd = Math.min(spanDays - 1, Math.max(clampedStart, endIdx));
    const leftPct = (clampedStart / spanDays) * 100;
    const widthPct = Math.max((1 / spanDays) * 100, ((clampedEnd - clampedStart + 1) / spanDays) * 100);
    return { leftPct, widthPct };
  };

  const inspectedProject = inspectedStage
    ? projects.find((p) => p.id === inspectedStage.projectId) ?? null
    : null;
  const inspectedMilestone =
    inspectedProject && inspectedStage
      ? inspectedProject.milestones.find((m) => m.id === inspectedStage.milestoneId) ?? null
      : null;

  // 拖动阶段条改日期：整条拖动同时挪起止，拖右端只改截止日
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClick = useRef<HTMLElement | null>(null);
  const startDrag = (e: React.PointerEvent<HTMLDivElement>, projectId: string, msId: string) => {
    if (e.button !== 0) return;
    const track = e.currentTarget.parentElement;
    if (!track || track.clientWidth === 0) return;
    track.setPointerCapture(e.pointerId);
    const mode = (e.target as HTMLElement).dataset.edge === 'end' ? 'end' : 'move';
    setDrag({ projectId, msId, pointerId: e.pointerId, track, mode, startX: e.clientX, dayW: track.clientWidth / spanDays, delta: 0 });
  };
  const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag?.pointerId !== e.pointerId || drag.track !== e.currentTarget) return;
    const delta = Math.round((e.clientX - drag.startX) / drag.dayW);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const cancelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag?.pointerId === e.pointerId && drag.track === e.currentTarget) setDrag(null);
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>, projectId: string, ms: Milestone) => {
    if (drag?.pointerId !== e.pointerId || drag.track !== e.currentTarget) return;
    const distance = e.clientX - drag.startX;
    const delta = Math.round(distance / drag.dayW);
    setDrag(null);
    if (delta !== 0 || Math.abs(distance) > 3) suppressClick.current = e.currentTarget.parentElement;
    if (delta !== 0) {
      const next = dragDates(ms, { ...drag, delta });
      void updateMilestone(projectId, ms.id, next);
      showToast(`${phaseName(ms.title)}：${next.startDate.slice(5)} ~ ${next.date.slice(5)}`);
    }
  };

  // 右侧阶段面板打开时让出一点名称列，时间轴尽量不出横向滚动
  const labelCol = inspectedMilestone ? '200px minmax(0, 1fr)' : '248px minmax(0, 1fr)';

  const handleCopyStageReport = async () => {
    if (!inspectedProject || !inspectedMilestone) return;
    const md = buildProjectPhaseReportMarkdown(
      inspectedProject,
      tasks,
      focusSessions,
      inspectedMilestone.id,
      notes,
    );
    try {
      await navigator.clipboard.writeText(md);
      showToast('已复制该阶段汇报 Markdown');
    } catch {
      const saved = await desktopBridge.saveTextFile(`stage-${inspectedMilestone.id}.md`, md);
      if (saved) showToast(`已导出阶段汇报：${saved}`);
    }
  };

  return (
    <motion.div
      className="flex flex-col gap-4"
    >
      <PageStatus>
        {viewMode === 'gantt'
          ? `${dateRangeLabel(ganttDates[0], ganttDates[ganttDates.length - 1])} · ${ganttProjectStatus}`
          : `本周 ${dateRangeLabel(weekDates[0], weekDates[weekDates.length - 1])}`}
      </PageStatus>
      <PageAction>
        <PageActionButton icon={Plus} label="新建任务" onClick={() => openTaskDialog()} />
      </PageAction>
      {/* ==================== TOP TOOLBAR ==================== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {viewMode === 'gantt' && (
            <>
              <button
                onClick={() => setWindowStart(shiftIso(windowStart, -7))}
                className="px-btn flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)]"
                style={{ background: 'var(--bg-surface)' }}
                aria-label="向前一周"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                onClick={() => setWindowStart(shiftIso(today, -10))}
                className="px-btn h-8 rounded-[var(--radius-md)] px-3 text-xs font-semibold"
                style={{ background: 'var(--bg-surface)' }}
              >
                定位今天
              </button>
              <button
                onClick={() => setWindowStart(shiftIso(windowStart, 7))}
                className="px-btn flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)]"
                style={{ background: 'var(--bg-surface)' }}
                aria-label="向后一周"
              >
                <ChevronRight size={15} />
              </button>
              {healthList.length > 1 && (
                <button
                  type="button"
                  onClick={() => setAllExpanded(!allExpanded)}
                  className="ml-2 flex h-8 items-center gap-1 rounded-[var(--radius-md)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {allExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {allExpanded ? '全部折叠' : '全部展开阶段'}
                </button>
              )}
              {doneCount > 0 && (
                <label className="ml-3 flex cursor-pointer items-center gap-1.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
                  <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
                  显示已完成项目 {doneCount}
                </label>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'gantt' && (
            <div className="flex rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--bg-sidebar)' }}>
              {([28, 42, 56] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setSpanDays(days)}
                  className="font-mono-num rounded-[var(--radius-sm)] px-2.5 py-1 font-semibold"
                  style={{
                    background: spanDays === days ? 'var(--bg-surface)' : 'transparent',
                    color: spanDays === days ? 'var(--ink-primary)' : 'var(--ink-muted)',
                  }}
                >
                  {days / 7} 周
                </button>
              ))}
            </div>
          )}

          <div className="relative flex rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--bg-sidebar)' }}>
            {(
              [
                { key: 'gantt', label: '双层甘特时间轴' },
                { key: 'week', label: '本周排期' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setViewMode(tab.key)}
                className="relative z-10 rounded-[var(--radius-sm)] px-3 py-1 font-semibold"
                style={{ color: viewMode === tab.key ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
              >
                {viewMode === tab.key && (
                  <motion.span
                    layoutId="timeline-mode-pill"
                    transition={{ duration: 0.15 }}
                    className="absolute inset-0 -z-10 rounded-[var(--radius-sm)]"
                    style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
                  />
                )}
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ==================== VIEW 1: DUAL-LAYER GANTT + REAL EFFORT PULSE ==================== */}
      {viewMode === 'gantt' ? (
        <div className="flex items-start gap-4">
          <div
            className="min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-lg)]"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--hairline-strong)',
              boxShadow: 'var(--shadow-card)',
            }}
          >
            <div className={inspectedMilestone ? 'min-w-[600px]' : 'min-w-[820px]'}>
              {/* Calendar Header Row */}
              <div
                className="grid items-center px-4 py-2.5 text-xs"
                style={{
                  gridTemplateColumns: labelCol,
                  borderBottom: '1px solid var(--hairline-strong)',
                  background: 'var(--bg-elevated)',
                }}
              >
                <div className="sg-label" title="项目有截止日时显示计划条，下方点阵记录每天实际投入">
                  项目 · 阶段 — 计划 / 实际投入
                </div>
                <div
                  className="font-mono-num grid text-[11px]"
                  style={{
                    gridTemplateColumns: `repeat(${spanDays / 7}, minmax(0, 1fr))`,
                    color: 'var(--ink-muted)',
                  }}
                >
                  {Array.from({ length: spanDays / 7 }, (_, wIdx) => {
                    const startD = ganttDates[wIdx * 7];
                    return (
                      <div
                        key={startD}
                        className="pl-1.5 font-semibold"
                        style={{ borderLeft: '1px solid var(--hairline)' }}
                      >
                        {startD.slice(5)}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Project + Milestone Rows */}
              <div className="relative">
                {healthList.map((item) => {
                  const p = item.project;
                  const reason = attention.get(p.id);
                  const toneColor = reason && `var(--${reason.tone})`;
                  const toneBackground = reason && `var(--${reason.tone}-soft)`;
                  const isExpanded = isProjectExpanded(p.id);
                  const projBar = p.deadline ? calcBarGeometry(p.startDate, p.deadline) : null;
                  const dailyPulse = pulseOf(p.id);

                  return (
                    <div
                      key={p.id}
                      style={{
                        borderBottom: '1px solid var(--hairline-strong)',
                        boxShadow: `inset 3px 0 0 ${toneColor ?? p.color}`,
                      }}
                    >
                      {/* Project Summary Track + Real Effort Micro-Pixel Pulse */}
                      <div
                        className="grid items-center px-4 py-3"
                        style={{
                          gridTemplateColumns: labelCol,
                          background: toneBackground ?? `color-mix(in srgb, ${p.color} 7%, transparent)`,
                        }}
                      >
                        <div className="min-w-0 pr-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedProjects((prev) => ({ ...prev, [p.id]: !isExpanded }))
                              }
                              className="rounded p-0.5 hover:bg-[var(--bg-hover)]"
                              style={{ color: 'var(--ink-muted)' }}
                              aria-label={isExpanded ? '折叠阶段' : '展开阶段'}
                            >
                              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                            <span
                              className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]"
                              style={{ background: p.color }}
                            />
                            <button
                              type="button"
                              onClick={() => openProject(p.id)}
                              className="truncate text-left text-[13px] font-semibold hover:text-[var(--accent-ink)]"
                            >
                              {p.title}
                            </button>
                          </div>
                          <div className="font-mono-num mt-0.5 pl-6 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {p.tag ? `#${p.tag}` : '未分类'} · {p.status === 'blocked' ? '阻塞 · ' : p.status === 'planned' ? '规划中 · ' : ''}{item.progress.label} · {item.progressPercent}% · {formatHoursShort(item.totalFocusMinutes)}
                          </div>
                          {!p.deadline && <div className="pl-6 text-[11px] text-[var(--ink-muted)]">未设项目截止日</div>}
                        </div>

                        {/* Right Dual-Layer Timeline Track */}
                        <div className="relative flex flex-col gap-1.5 py-0.5">
                          {/* Week Gridlines */}
                          <div
                            className="pointer-events-none absolute inset-0 grid"
                            style={{ gridTemplateColumns: `repeat(${spanDays / 7}, minmax(0, 1fr))` }}
                          >
                            {Array.from({ length: spanDays / 7 }, (_, i) => (
                              <div key={i} style={{ borderLeft: '1px dashed var(--hairline)' }} />
                            ))}
                          </div>

                          {/* Today Vertical Line */}
                          {todayOffset >= 0 && todayOffset < spanDays && (
                            <div
                              className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px]"
                              style={{ left: `${todayPercent}%`, background: 'var(--accent)' }}
                            />
                          )}

                          {/* Upper Layer: Overall Planned Project Span */}
                          <div className="relative h-5 w-full">
                            {reason && (
                              <span
                                className="pointer-events-none absolute top-0 z-20 inline-flex items-center gap-1 overflow-hidden whitespace-nowrap rounded-[var(--radius-sm)] px-1.5 py-px text-[11px] font-semibold"
                                style={{
                                  ...attentionPosition,
                                  // 标签从今天往右排时，停在项目条末尾的「DDL」之前，不把截止日盖住
                                  maxWidth:
                                    'left' in attentionPosition && projBar && p.deadline && todayOffset >= 0 &&
                                    projBar.leftPct + projBar.widthPct > todayPercent && projBar.leftPct + projBar.widthPct <= 100
                                      ? `max(7rem, calc(${projBar.leftPct + projBar.widthPct - todayPercent}% - 84px))`
                                      : undefined,
                                  background: toneBackground,
                                  color: toneColor,
                                  boxShadow: '0 0 0 2px var(--bg-surface)',
                                }}
                              >
                                <CircleAlert size={11} className="shrink-0" />
                                {/* 放不下时截交付名，「3 天后到期」这类结论留着 */}
                                <span className="flex min-w-0">
                                  <span className="min-w-0 truncate">{reason.head.slice(0, reason.head.lastIndexOf('」') + 1)}</span>
                                  <span className="shrink-0">{reason.head.slice(reason.head.lastIndexOf('」') + 1)}</span>
                                </span>
                              </span>
                            )}
                            {projBar && (
                              <div
                                title={`项目计划 ${p.startDate} ~ ${p.deadline}`}
                                className="absolute top-0.5 flex h-4 items-center overflow-hidden rounded-[var(--radius-sm)]"
                                style={{
                                  left: `${projBar.leftPct}%`,
                                  width: `${projBar.widthPct}%`,
                                  background: `color-mix(in srgb, ${p.color} 12%, var(--bg-surface))`,
                                  border: `1px solid ${p.color}`,
                                }}
                              >
                                <div
                                  className="h-full"
                                  style={{ width: `${item.progressPercent}%`, background: p.color, opacity: 0.5 }}
                                />
                                <span
                                  className="font-mono-num absolute right-1.5 text-[11px] font-bold"
                                  style={{ color: 'var(--ink-primary)' }}
                                >
                                  {p.deadline ? `DDL ${p.deadline.slice(5)}` : ''}
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Lower Layer: Real Daily Effort Micro-Pixel Pulse */}
                          <div
                            className="relative z-10 grid gap-[2px]"
                            style={{ gridTemplateColumns: `repeat(${spanDays}, minmax(0, 1fr))` }}
                            title="下方点阵反映每日真实投入时长"
                          >
                            {dailyPulse.map((cell) => (
                              <span
                                key={cell.date}
                                title={`${p.title} · ${cell.date} · 专注 ${cell.minutes}m / 完成 ${cell.completed} 项`}
                                className="block h-2 rounded-[var(--radius-dot)]"
                                style={{
                                  background:
                                    cell.level === 0
                                      ? 'var(--heat-0)'
                                      : `color-mix(in srgb, ${p.color} ${[0, 32, 55, 78, 100][cell.level]}%, transparent)`,
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Expanded Milestone Sub-Rows */}
                      {isExpanded &&
                        p.milestones.map((ms, mIdx) => {
                          const preview = drag?.projectId === p.id && drag.msId === ms.id ? dragDates(ms, drag) : null;
                          const bar = calcBarGeometry(preview?.startDate ?? ms.startDate, preview?.date ?? ms.date, !!preview);
                          const overdueDays = phaseOverdueDays(ms, today);
                          const { done: msDone, total: msTotal } = phaseTaskCounts(tasks, ms.id);
                          const msPct = ms.done ? 100 : msTotal === 0 ? 0 : Math.round((msDone / msTotal) * 100);
                          const isSelected =
                            inspectedStage?.projectId === p.id &&
                            inspectedStage?.milestoneId === ms.id;

                          return (
                            <div
                              key={ms.id}
                              onPointerDownCapture={() => { suppressClick.current = null; }}
                              onClick={(e) => {
                                // 只忽略同一次拖动产生的点击。
                                if (e.detail > 0 && suppressClick.current === e.currentTarget) {
                                  suppressClick.current = null;
                                  return;
                                }
                                setInspectedStage(isSelected ? null : { projectId: p.id, milestoneId: ms.id });
                              }}
                              title={isSelected ? '再点一次收起右侧的阶段面板' : '在右侧查看和编辑这个阶段'}
                              className="grid cursor-pointer items-center px-4 py-2 transition-colors hover:bg-[var(--bg-elevated)]"
                              style={{
                                gridTemplateColumns: labelCol,
                                background: isSelected ? `color-mix(in srgb, ${p.color} 12%, transparent)` : undefined,
                                borderTop: '1px solid var(--hairline)',
                              }}
                            >
                              <div className="flex min-w-0 items-center gap-1.5 pl-6 pr-3 text-xs">
                                <span
                                  className="font-mono-num flex shrink-0 items-center gap-0.5 font-bold"
                                  style={{ color: p.color }}
                                >
                                  {ms.done ? <Check size={11} strokeWidth={3} /> : <Flag size={10} strokeWidth={2.5} />}
                                  {phaseCode(mIdx)}
                                </span>
                                <span className="truncate font-medium" style={{ color: 'var(--ink-secondary)' }}>
                                  {phaseName(ms.title)}
                                </span>
                                {ms.summary && (
                                  <span
                                    title="已写阶段性总结"
                                    className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]"
                                    style={{ background: 'var(--success)' }}
                                  />
                                )}
                              </div>

                              <div
                                className="relative h-6 w-full"
                                onPointerMove={moveDrag}
                                onPointerUp={(e) => endDrag(e, p.id, ms)}
                                onPointerCancel={cancelDrag}
                                onLostPointerCapture={cancelDrag}
                              >
                                <div
                                  className="pointer-events-none absolute inset-0 grid"
                                  style={{ gridTemplateColumns: `repeat(${spanDays / 7}, minmax(0, 1fr))` }}
                                >
                                  {Array.from({ length: spanDays / 7 }, (_, i) => (
                                    <div key={i} style={{ borderLeft: '1px dashed var(--hairline)' }} />
                                  ))}
                                </div>
                                {todayOffset >= 0 && todayOffset < spanDays && (
                                  <div
                                    className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px]"
                                    style={{ left: `${todayPercent}%`, background: 'var(--accent)' }}
                                  />
                                )}
                                {bar && (
                                  <div
                                    onPointerDown={(e) => startDrag(e, p.id, ms.id)}
                                    title={`${ms.startDate} ~ ${ms.date}${overdueDays > 0 ? ` · 已超期 ${overdueDays} 天` : ''}\n拖动整条改起止日期，拖右端改截止日`}
                                    className="absolute top-0.5 flex h-5 touch-none select-none items-center overflow-hidden rounded-[var(--radius-sm)] px-2 text-[11px] font-semibold"
                                    style={{
                                      left: `${bar.leftPct}%`,
                                      width: `${bar.widthPct}%`,
                                      background: ms.done
                                        ? `color-mix(in srgb, ${p.color} 30%, var(--bg-surface))`
                                        : `color-mix(in srgb, ${p.color} 10%, var(--bg-surface))`,
                                      borderWidth: isSelected || preview ? 2 : 1,
                                      borderColor: overdueDays > 0 ? 'var(--warning)' : p.color,
                                      borderStyle: ms.done || isSelected || preview ? 'solid' : 'dashed',
                                      color: 'var(--ink-primary)',
                                      cursor: preview ? 'grabbing' : 'grab',
                                      zIndex: preview ? 20 : undefined,
                                      boxShadow: preview ? 'var(--shadow-float)' : undefined,
                                    }}
                                  >
                                    <div
                                      className="pointer-events-none absolute inset-y-0 left-0"
                                      style={{
                                        width: `${msPct}%`,
                                        background: p.color,
                                        opacity: ms.done ? 0 : 0.3,
                                      }}
                                    />
                                    <span className="pointer-events-none relative z-10 truncate">
                                      {preview
                                        ? `${preview.startDate.slice(5)}–${preview.date.slice(5)}`
                                        : `${overdueDays > 0 ? `超期 ${overdueDays} 天 · ` : ''}${ms.startDate.slice(5)}–${ms.date.slice(5)} · ${msDone}/${msTotal}`}
                                    </span>
                                    {/* 右端把手：只改截止日 */}
                                    <span
                                      data-edge="end"
                                      className="absolute inset-y-0 right-0 z-20 w-2 cursor-ew-resize"
                                      aria-hidden
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ==================== 右侧阶段面板：点哪个阶段就在旁边编辑，不用滚到底 ==================== */}
          <AnimatePresence initial={false}>
            {inspectedProject && inspectedMilestone && (
              <motion.aside
                key="stage-inspector"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={{ duration: 0.16 }}
                className="sticky top-1 flex max-h-[calc(100vh-7.5rem)] w-[340px] shrink-0 flex-col overflow-hidden rounded-[var(--radius-lg)]"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--hairline-strong)',
                  boxShadow: 'var(--shadow-card)',
                  borderTop: `3px solid ${inspectedProject.color}`,
                }}
                aria-label="阶段检查"
              >
                <div className="flex items-start gap-2 px-4 pb-3 pt-3.5" style={{ borderBottom: '1px solid var(--hairline)' }}>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => openProject(inspectedProject.id, inspectedMilestone.id)}
                      className="flex max-w-full items-center gap-1.5 text-[11px] font-medium hover:text-[var(--accent-ink)]"
                      style={{ color: 'var(--ink-muted)' }}
                      title="进入项目工作台"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: inspectedProject.color }} />
                      <span className="truncate">{inspectedProject.title}</span>
                      <ArrowUpRight size={11} className="shrink-0" />
                    </button>
                    <div className="mt-1 text-sm font-semibold leading-snug">
                      <span className="font-mono-num mr-1.5" style={{ color: inspectedProject.color }}>
                        {phaseCode(inspectedProject.milestones.indexOf(inspectedMilestone))}
                      </span>
                      {phaseName(inspectedMilestone.title)}
                    </div>
                    <div className="font-mono-num mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      {inspectedMilestone.startDate} ~ {inspectedMilestone.date}
                      {inspectedMilestone.done ? ' · 已完成' : ''}
                    </div>
                    {phaseOverdueDays(inspectedMilestone, today) > 0 && (
                      <button
                        type="button"
                        onClick={() => openPhaseSlip(inspectedProject.id, inspectedMilestone.id)}
                        className="font-mono-num mt-1.5 rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium hover:opacity-80"
                        style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
                      >
                        超期 {phaseOverdueDays(inspectedMilestone, today)} 天 · 延期或收尾
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedStage(null)}
                    aria-label="关闭阶段面板"
                    title="关闭（Esc）"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5" style={{ borderBottom: '1px solid var(--hairline)' }}>
                  <button
                    type="button"
                    onClick={() =>
                      openTaskDialog({
                        defaultProjectId: inspectedProject.id,
                        defaultMilestoneId: inspectedMilestone.id,
                      })
                    }
                    className="flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                    style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                  >
                    <Plus size={12} />
                    阶段小任务
                  </button>
                  {inspectedProject.localPaths[0] && (
                    <button
                      type="button"
                      onClick={() =>
                        void desktopBridge
                          .openLocalPath(inspectedProject.localPaths[0].path)
                          .then((r) => showToast(r.message))
                      }
                      className="flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      <FolderOpen size={12} />
                      打开目录
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyStageReport()}
                    className="sg-link flex h-7 items-center gap-1 px-1.5"
                  >
                    <Copy size={11} />
                    复制汇报
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3.5">
                  {/* 阶段结论放最上面：在甘特图上回看时最常写的就是它 */}
                  <div>
                    <div className="sg-label mb-1.5">阶段结论</div>
                    <textarea
                      value={inspectedMilestone.summary}
                      onChange={(e) =>
                        void updateMilestone(inspectedProject.id, inspectedMilestone.id, {
                          summary: e.target.value,
                        })
                      }
                      rows={4}
                      placeholder="写下本阶段验收情况、实验结论或卡点…"
                      className="w-full resize-y rounded-[var(--radius-md)] p-2.5 text-xs leading-relaxed outline-none"
                      style={{ background: 'var(--bg-field, var(--bg-surface))', border: '1px solid var(--hairline)', color: 'var(--ink-primary)' }}
                    />
                  </div>

                  <div>
                    <div className="sg-label mb-1.5">本阶段任务</div>
                    <div className="flex flex-col gap-0.5">
                      {tasks.filter((t) => t.milestoneId === inspectedMilestone.id).length === 0 && (
                        <EmptyState icon={ListTodo} className="py-1">还没有任务</EmptyState>
                      )}
                      {tasks
                        .filter((t) => t.milestoneId === inspectedMilestone.id)
                        .map((t) => (
                          <div key={t.id} className="flex items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 hover:bg-[var(--bg-hover)]">
                            <button
                              type="button"
                              onClick={() => void toggleTaskDone(t.id)}
                              aria-label={t.done ? `取消完成：${t.title}` : `完成：${t.title}`}
                              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border"
                              style={{
                                borderColor: t.done ? 'var(--accent)' : 'var(--hairline-strong)',
                                background: t.done ? 'var(--accent)' : 'transparent',
                                color: 'var(--on-accent)',
                              }}
                            >
                              {t.done && <Check size={9} strokeWidth={3} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => openTaskDialog({ taskId: t.id })}
                              className={`flex-1 truncate text-left text-xs ${t.done ? 'line-through opacity-60' : 'font-medium'}`}
                            >
                              {t.title}
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>

                  <div>
                    <div className="sg-label mb-1.5 flex items-center gap-1">
                      <PackageCheck size={12} />
                      关联交付物
                    </div>
                    <div className="flex flex-col gap-1">
                      {inspectedProject.deliverables.filter((d) => d.milestoneId === inspectedMilestone.id).length === 0 && (
                        <EmptyState icon={Package} className="py-1">这个阶段没有挂交付物</EmptyState>
                      )}
                      {inspectedProject.deliverables
                        .filter((d) => d.milestoneId === inspectedMilestone.id)
                        .map((d) => (
                          <div key={d.id} className="flex items-center justify-between gap-2 py-1 text-xs">
                            <span className="truncate">{d.title}</span>
                            <Select
                              ariaLabel={`验收状态：${d.title}`}
                              variant="chip"
                              value={d.status}
                              options={DELIVERABLE_OPTIONS}
                              onChange={(status) => void updateDeliverable(inspectedProject.id, d.id, { status })}
                              className="shrink-0"
                            />
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      ) : (
        /* ==================== VIEW 2: LIGHTWEIGHT 7-DAY SCHEDULE ==================== */
        <div
          className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 rounded-[var(--radius-lg)] p-4"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--hairline-strong)',
            boxShadow: 'var(--shadow-card)',
          }}
        >
          {weekDates.map((date) => {
            const isToday = date === today;
            // 已归档项目的任务不排；没做完的在前，同组按开始时间
            const allDayTasks = weekTasks
              .filter((t) => (t.scheduledDate ?? t.dueDate) === date)
              .sort(
                (a, b) =>
                  Number(a.done) - Number(b.done) ||
                  (a.scheduledStart ?? '99:99').localeCompare(b.scheduledStart ?? '99:99'),
              );
            const dayOpen = expandedDays.has(date);
            const dayTasks = dayOpen ? allDayTasks : allDayTasks.slice(0, WEEK_DAY_LIMIT);
            return (
              <div
                key={date}
                className="flex min-h-32 min-w-0 flex-col gap-2 rounded-[var(--radius-md)] p-2"
                style={{
                  background: isToday ? 'var(--accent-soft)' : 'transparent',
                  borderLeft: isToday ? undefined : '1px solid var(--hairline)',
                }}
              >
                <div
                  className="flex items-center justify-between text-xs font-semibold"
                  style={{ color: isToday ? 'var(--accent-ink)' : 'var(--ink-secondary)' }}
                >
                  <span>{weekdayShort(date)}</span>
                  <span className="font-mono-num">{date.slice(5)}</span>
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  {dayTasks.map((t) => {
                    const p = projects.find((x) => x.id === t.projectId);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => openTaskDialog({ taskId: t.id })}
                        className="min-w-0 rounded-[var(--radius-sm)] p-2 text-left text-xs hover:border-[var(--hairline-strong)]"
                        title={`${t.title}\n${p?.title ?? '无项目'}`}
                        style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline)' }}
                      >
                        <div className="mb-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          <span
                            className="h-1.5 w-1.5 rounded-[var(--radius-dot)]"
                            style={{ background: p?.color ?? 'var(--accent)' }}
                          />
                          <span className="font-mono-num">{t.scheduledStart ?? '全天'}</span>
                        </div>
                        <div className={`line-clamp-2 break-words font-medium ${t.done ? 'line-through opacity-60' : ''}`}>
                          {t.title}
                        </div>
                        <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>{p?.title ?? '无项目'}</div>
                      </button>
                    );
                  })}
                </div>
                {allDayTasks.length > WEEK_DAY_LIMIT && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedDays((prev) => {
                        const next = new Set(prev);
                        if (dayOpen) next.delete(date);
                        else next.add(date);
                        return next;
                      })
                    }
                    className="rounded-[var(--radius-sm)] py-1 text-center text-[11px] font-medium hover:bg-[var(--bg-surface)]"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {dayOpen ? '收起' : `还有 ${allDayTasks.length - WEEK_DAY_LIMIT} 项`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openTaskDialog({ defaultScheduledDate: date })}
                  className="rounded-[var(--radius-sm)] py-1 text-center text-[11px] font-medium hover:bg-[var(--bg-surface)]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  + 排期
                </button>
              </div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
