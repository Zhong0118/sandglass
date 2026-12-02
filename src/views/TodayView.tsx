import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, type Variants } from 'framer-motion';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Flag,
  RotateCcw,
  Maximize2,
  Moon,
  Pause,
  Play,
  Plus,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  CalendarCheck,
  Star,
  Package,
} from 'lucide-react';
import { MOTIFS } from '../domain/motifs';
import { computeProjectHealth, computeWeeklyTelemetry } from '../domain/telemetry';
import { focusDeliveryLine, todayPickCount } from '../domain/attention';
import { AttentionColumn } from './today/AttentionColumn';
import { ResourceMenu } from './projects/ProjectHeader';
import {
  type FocusMode,
  type Milestone,
  type Project,
  type Task,
} from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { daysFromToday, formatHoursShort, formatTimeHHMM, formatTimerMMSS, todayIso } from '../utils/date';
import { HeroScene } from '../components/hero/HeroScene';
import { MotifIcon } from '../components/MotifIcon';
import { PixelClock } from '../components/PixelClock';
import { PixelMeter } from '../components/PixelMeter';
import { useTimerClock } from '../hooks/useTimerClock';
import { useTodayStats } from '../hooks/useTodayStats';
import { useAppearance } from '../hooks/useAppearance';
import { useHeroData } from '../hooks/useHeroData';
import { CLOCK_ROUND, THEME_MOTION } from '../theme/motion';
import { phaseName } from '../domain/phase';
import { archivedProjectIds, inArchivedProject, isTodayTodo, personalTodos, pickFocusTask } from '../domain/projectStatus';
import { AssignToProject } from '../components/AssignToProject';
import { QuickWinMinutes } from '../components/QuickWinMinutes';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton } from '../components/PageHeaderSlots';



/* ================================================================
 * 首页共享数据：意境态和推进态读取同一份，切换时数字不跳
 * ================================================================ */
function useHomeModel() {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const sessions = useSandglassStore((s) => s.focusSessions);
  const settings = useSandglassStore((s) => s.settings);
  const sandBurstTick = useSandglassStore((s) => s.sandBurstTick);

  const clock = useTimerClock();
  const { timer } = clock;
  const appearance = useAppearance();
  const hero = useHeroData(timer);

  const todayStats = useTodayStats();
  const weekly = useMemo(() => computeWeeklyTelemetry(tasks, sessions, projects), [projects, sessions, tasks]);
  const health = useMemo(() => computeProjectHealth(projects, tasks, sessions), [projects, sessions, tasks]);

  const focusTask: Task | null = pickFocusTask(tasks, projects, timer.taskId);
  const focusProject: Project | null = focusTask?.projectId
    ? projects.find((p) => p.id === focusTask.projectId) ?? null
    : null;
  const focusMilestone: Milestone | null =
    focusProject && focusTask?.milestoneId
      ? focusProject.milestones.find((m) => m.id === focusTask.milestoneId) ?? null
      : null;

  const pick = useMemo(() => todayPickCount(tasks, projects, todayStats.todayDate), [tasks, projects, todayStats.todayDate]);
  const deliveryLine = useMemo(
    () => focusDeliveryLine(focusProject, focusTask, todayStats.todayDate, settings.deliverableLookaheadDays),
    [focusProject, focusTask, todayStats.todayDate, settings.deliverableLookaheadDays],
  );

  const homeMotion = useMemo(() => {
    const tm = THEME_MOTION[settings.motif];
    return { ...tm, item: quickItem(tm.item) };
  }, [settings.motif]);


  return {
    settings,
    copy: MOTIFS[settings.motif],
    motion: homeMotion,
    appearance,
    sandBurstTick,
    clock,
    hero,
    todayStats,
    weekly,
    health,
    tasks,
    focusTask,
    focusProject,
    focusMilestone,
    pick,
    deliveryLine,
  };
}

type HomeModel = ReturnType<typeof useHomeModel>;

/**
 * 首页模块入场：只在「意境态 ↔ 推进态」切换时播放，并压缩成一次短暂的形变 + 淡入；
 * 冷启动和从别的页面回来时直接显示（页面本身已有一次淡入），避免看起来「加载了两遍」。
 */
function useHomeEntrance() {
  const switchedAt = useSandglassStore((s) => s.homeModeSwitchedAt);
  const [animate] = useState(() => Date.now() - switchedAt < 900);
  return {
    initial: animate ? ('hidden' as const) : false,
    variants: { container: { hidden: {}, show: { transition: { staggerChildren: 0.012, delayChildren: 0.04 } } } },
  };
}

/** 首页模块的入场比主题默认更短：切换形态时模块和共享元素几乎同时到位 */
function quickItem(item: Variants): Variants {
  const show = item.show as { transition?: Record<string, unknown> };
  return { ...item, show: { ...show, transition: { ...show.transition, duration: 0.3 } } };
}

/* ================================================================
 * 主视觉、计时数字、主按钮：两种形态共享 layoutId
 * ================================================================ */
function HomeHero({ m, size }: { m: HomeModel; size: number | string }) {
  const { settings, appearance, hero, clock, sandBurstTick, motion: tm, copy } = m;
  return (
    <motion.div layoutId="home-hero" transition={tm.layout} className="shrink-0" style={{ width: size, height: size }}>
      <HeroScene
        motif={settings.motif}
        appearance={appearance}
        progress={hero.progressAt}
        running={clock.timer.running}
        paused={clock.active && !clock.timer.running}
        burstTick={sandBurstTick}
        satellites={hero.satellites}
        reducedMotion={settings.motion === 'system' ? undefined : settings.motion === 'reduce'}
        persistKey="home"
        className="h-full w-full"
        label={`${copy.name}主视觉：今日投入 ${Math.round(hero.progress * 100)}%`}
      />
    </motion.div>
  );
}

function HomeTimer({ m, dotSize }: { m: HomeModel; dotSize: number }) {
  return (
    <motion.div layoutId="home-timer" transition={m.motion.layout} className="shrink-0">
      <PixelClock
        value={formatTimerMMSS(m.clock.displaySeconds)}
        dotSize={dotSize}
        gap={dotSize * 0.32}
        running={m.clock.timer.running}
        round={CLOCK_ROUND[m.settings.motif]}
      />
    </motion.div>
  );
}

function usePrimaryActions(m: HomeModel, immersive = false) {
  const startFocus = useSandglassStore((s) => s.startFocus);
  const setHyperfocusOpen = useSandglassStore((s) => s.setHyperfocusOpen);
  const toggleFocusRunning = useSandglassStore((s) => s.toggleFocusRunning);
  const finishFocusSession = useSandglassStore((s) => s.finishFocusSession);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const { timer, active } = m.clock;
  return {
    primaryLabel: timer.running ? '暂停' : active ? '继续' : '开始专注',
    onPrimary: () => {
      // 意境态是首页的安静落地页；真正开始（或继续）一轮就进入全屏专注，两者不再重复
      const starting = !timer.running;
      if (!active) void startFocus(m.focusTask?.id ?? null, timer.mode);
      else void toggleFocusRunning();
      if (immersive && starting) setHyperfocusOpen(true);
    },
    onDone: () => {
      if (!m.focusTask) return;
      if (active && timer.taskId === m.focusTask.id) void finishFocusSession(true);
      else void toggleTaskDone(m.focusTask.id);
    },
  };
}

function PrimaryButton({ m, large }: { m: HomeModel; large?: boolean }) {
  // 大按钮只出现在意境态
  const { primaryLabel, onPrimary } = usePrimaryActions(m, large);
  const running = m.clock.timer.running;
  return (
    <motion.button
      layoutId="home-primary"
      transition={m.motion.layout}
      type="button"
      onClick={onPrimary}
      title={large && !running ? '开始后进入全屏专注（Esc 退出）' : undefined}
      className={`px-btn-primary flex shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] font-semibold ${
        large ? 'h-10 px-5 text-[13px]' : 'h-8 px-3.5 text-xs'
      }`}
      style={{ background: 'var(--accent)' }}
    >
      {running ? <Pause size={large ? 14 : 13} /> : <Play size={large ? 14 : 13} />}
      {primaryLabel}
    </motion.button>
  );
}

function FocusContext({ m, calm = false }: { m: HomeModel; calm?: boolean }) {
  const { focusProject: project, deliveryLine: line } = m;
  const openProject = useSandglassStore((s) => s.openProject);
  const openDeliverable = useSandglassStore((s) => s.openDeliverable);
  if (!project || (!line && !project.resumeNote)) return null;

  const row = calm ? 'flex min-w-0 max-w-full items-center justify-center gap-1.5' : 'flex min-w-0 items-center gap-1.5';
  return (
    <motion.div
      variants={m.motion.item}
      className={calm ? 'mt-2 flex max-w-[620px] flex-col items-center gap-1 text-[12px]' : 'mt-3 flex flex-col gap-1.5 text-[12.5px]'}
      style={{ color: calm ? 'var(--ink-muted)' : 'var(--ink-secondary)' }}
    >
      {line?.kind === 'deliverable' && (
        <button type="button" className={row} onClick={() => openDeliverable(project.id, line.deliverable.id)}>
          <Package size={13} className="shrink-0" style={{ color: 'var(--accent)' }} />
          <span className="min-w-0 truncate">交付「{line.deliverable.title}」</span>
          {line.when && (
            <span className={line.tone === 'muted' ? 'shrink-0' : 'shrink-0 font-semibold'}
              style={{ color: line.tone === 'muted' ? 'var(--ink-muted)' : `var(--${line.tone})` }}>
              {line.when}
            </span>
          )}
          {line.acceptance && <span className="shrink-0" style={{ color: 'var(--ink-muted)' }}>· 阶段验收 {line.acceptance.delivered}/{line.acceptance.total}</span>}
        </button>
      )}
      {line?.kind === 'phase' && (
        <div className={row}><Flag size={13} className="shrink-0" style={{ color: 'var(--ink-muted)' }} /><span className="truncate">{line.text}</span></div>
      )}
      {project.resumeNote && (
        <div className={row}>
          <RotateCcw size={13} className="shrink-0" style={{ color: 'var(--ink-muted)' }} />
          <span className="shrink-0" style={{ color: 'var(--ink-muted)' }}>上次停在：</span>
          <button type="button" className="min-w-0 truncate text-left hover:text-[var(--accent-ink)]" title={project.resumeNote} onClick={() => openProject(project.id)}>
            {project.resumeNote}
          </button>
          {project.localPaths.length + project.links.length > 0 && (
            <div className="ml-1.5 shrink-0"><ResourceMenu project={project} onBind={() => openProject(project.id)} /></div>
          )}
        </div>
      )}
    </motion.div>
  );
}

/* ================================================================
 * 意境态：一个主视觉 + 一个入口，其余全部退场
 * ================================================================ */
function CalmHome({ m, onExpand }: { m: HomeModel; onExpand: () => void }) {
  const { copy, motion: tm, focusTask, focusProject, focusMilestone, settings } = m;
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const setCmdkOpen = useSandglassStore((s) => s.setCmdkOpen);
  const updateSettings = useSandglassStore((s) => s.updateSettings);
  const { onDone } = usePrimaryActions(m);
  const entrance = useHomeEntrance();

  return (
    <motion.div
      variants={entrance.variants.container}
      initial={entrance.initial}
      animate="show"
      className="relative flex h-full min-h-[540px] flex-col"
    >
      <motion.div
        variants={tm.item}
        data-tauri-drag-region
        className="flex h-14 shrink-0 items-center justify-between pl-[86px] pr-6"
      >
        <div data-tauri-drag-region className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink-secondary)' }}>
          <MotifIcon motif={settings.motif} size={15} className="text-[var(--accent)]" />
          {copy.name}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCmdkOpen(true)}
            className="font-mono-num h-7 rounded-[var(--radius-sm)] px-2 text-[11px] hover:bg-[var(--bg-hover)]"
            style={{ border: '1px solid var(--hairline-strong)', color: 'var(--ink-muted)' }}
            aria-label="搜索或命令"
          >
            ⌘K
          </button>
          <button
            type="button"
            onClick={() => void updateSettings({ themeMode: m.appearance === 'dark' ? 'light' : 'dark' })}
            className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-muted)' }}
            aria-label="切换明暗"
          >
            {m.appearance === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            onClick={onExpand}
            className="flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-3 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ border: '1px solid var(--hairline-strong)', color: 'var(--ink-secondary)' }}
          >
            {copy.expandLabel}
            <ArrowDown size={12} />
          </button>
        </div>
      </motion.div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 text-center">
        <HomeHero m={m} size="clamp(200px, 44vh, 360px)" />

        <motion.p variants={tm.item} className="sg-kicker mt-1 text-[13px]">
          {copy.kicker}
        </motion.p>

        <motion.button
          layoutId="home-title"
          transition={tm.layout}
          type="button"
          onClick={() => (focusTask ? openTaskDialog({ taskId: focusTask.id }) : openTaskDialog())}
          className="sg-display mt-3 max-w-[620px] text-[22px] leading-snug tracking-[-0.01em] hover:text-[var(--accent-ink)]"
          style={{ color: 'var(--ink-primary)' }}
        >
          {focusTask ? focusTask.title : '今天想推进什么？'}
        </motion.button>

        <motion.div
          variants={tm.item}
          className="mt-1.5 flex max-w-[620px] flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12.5px]"
          style={{ color: 'var(--ink-muted)' }}
        >
          {focusProject ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[var(--radius-dot)]" style={{ background: focusProject.color }} />
              {focusProject.title}
              {focusMilestone ? ` · ${phaseName(focusMilestone.title)}` : ''}
            </span>
          ) : (
            <span>{focusTask ? '未归属项目的任务' : '新建一个任务，或直接开始一轮自由专注'}</span>
          )}
        </motion.div>

        <FocusContext m={m} calm />
        <div className="mt-5">
          <HomeTimer m={m} dotSize={7.2} />
        </div>

        <div className="mt-6 flex items-center gap-1.5">
          <PrimaryButton m={m} large />
          {focusTask && (
            <motion.button
              variants={tm.item}
              type="button"
              onClick={onDone}
              className="flex h-10 items-center gap-1 rounded-[var(--radius-btn)] px-3 text-[13px] font-medium hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-muted)' }}
            >
              <Check size={14} />
              完成
            </motion.button>
          )}
        </div>
      </div>

      <div className="relative flex shrink-0 justify-center gap-12 pb-7 pt-4">
        <CalmStat m={m} id="hours" value={formatHoursShort(m.todayStats.focusMinutes)} label={copy.statHours} />
        <CalmStat m={m} id="pick" value={m.pick.total ? `${m.pick.done}/${m.pick.total}` : '未设'} label="今日主推" />
        <CalmStat m={m} id="streak" value={`${m.weekly.streakDays} 天`} label={copy.statStreak} />
        <motion.button
          variants={tm.item}
          type="button"
          onClick={onExpand}
          className="absolute bottom-7 right-7 hidden text-[11px] md:block"
          style={{ color: 'var(--ink-muted)' }}
        >
          滚动或 ↓ 展开
        </motion.button>
      </div>
    </motion.div>
  );
}

function CalmStat({ m, id, value, label }: { m: HomeModel; id: string; value: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <motion.span
        layoutId={`home-stat-${id}`}
        layout="position"
        transition={m.motion.layout}
        className="font-mono-num text-[17px]"
        style={{ color: 'var(--ink-secondary)' }}
      >
        {value}
      </motion.span>
      <motion.span variants={m.motion.item} className="sg-label">
        {label}
      </motion.span>
    </div>
  );
}

/* ================================================================
 * 推进态：主视觉缩成焦点带左侧仪表，其余模块按主题动效入场
 * ================================================================ */
function DetailHome({ m }: { m: HomeModel }) {
  const entrance = useHomeEntrance();
  return (
    <motion.div variants={entrance.variants.container} initial={entrance.initial} animate="show" className="flex flex-col gap-8 pb-4">
      <FocusBand m={m} />
      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)]">
        <SideColumn m={m} />
        <AttentionColumn health={m.health} tasks={m.tasks} todayStats={m.todayStats} lookaheadDays={m.settings.deliverableLookaheadDays} variants={m.motion.item} />
      </div>
    </motion.div>
  );
}

function FocusBand({ m }: { m: HomeModel }) {
  const { motion: tm, focusTask, focusProject, focusMilestone, clock, settings, todayStats, copy } = m;
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const openProject = useSandglassStore((s) => s.openProject);
  const setTimerMode = useSandglassStore((s) => s.setTimerMode);
  const toggleSound = useSandglassStore((s) => s.toggleSound);
  const logDistraction = useSandglassStore((s) => s.logDistraction);
  const setHyperfocusOpen = useSandglassStore((s) => s.setHyperfocusOpen);
  const setHomeMode = useSandglassStore((s) => s.setHomeMode);
  const { onDone } = usePrimaryActions(m);
  const timerActive = clock.active;

  const iconBtn =
    'flex h-8 w-8 items-center justify-center rounded-[var(--radius-btn)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <section className="sg-l1 grid grid-cols-1 items-center gap-6 px-6 py-5 lg:grid-cols-[150px_minmax(0,1fr)_248px]">
      <div className="flex justify-center">
        <HomeHero m={m} size={150} />
      </div>

      <div className="min-w-0">
        <motion.div variants={tm.item} className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!focusProject}
            onClick={() => focusProject && openProject(focusProject.id, focusMilestone?.id ?? null)}
            className="flex min-w-0 items-center gap-1.5 text-xs enabled:hover:text-[var(--accent-ink)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: focusProject?.color ?? 'var(--accent)' }} />
            <span className="truncate">
              {focusProject ? focusProject.title : '当前专注'}
              {focusMilestone ? ` / ${phaseName(focusMilestone.title)}` : ''}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
          <div className="relative flex shrink-0 rounded-[var(--radius-md)] p-0.5 text-[11.5px]" style={{ background: 'var(--badge-bg)' }}>
            {(['pomodoro', 'stopwatch'] as FocusMode[]).map((mode) => {
              const on = clock.timer.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void setTimerMode(mode)}
                  disabled={timerActive && !on}
                  title={timerActive && !on ? '本轮结束后可切换模式' : undefined}
                  className="relative z-10 rounded-[var(--radius-sm)] px-2.5 py-0.5 font-medium disabled:cursor-not-allowed disabled:opacity-45"
                  style={{ color: on ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
                >
                  {on && (
                    <motion.span
                      layoutId="focus-mode-pill"
                      transition={{ duration: 0.16 }}
                      className="absolute inset-0 -z-10 rounded-[var(--radius-sm)]"
                      style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
                    />
                  )}
                  {mode === 'pomodoro' ? `番茄 ${settings.pomodoroMinutes}′` : '正计时'}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setHomeMode('calm')}
            title={`${copy.calmLabel}（顶部继续上滚 / ↑）`}
            aria-label={copy.calmLabel}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <ArrowUp size={14} />
          </button>
          </div>
        </motion.div>

        <motion.button
          layoutId="home-title"
          transition={tm.layout}
          type="button"
          onClick={() => (focusTask ? openTaskDialog({ taskId: focusTask.id }) : openTaskDialog())}
          className="sg-display mt-1.5 block max-w-full text-left text-[16px] leading-snug hover:text-[var(--accent-ink)]"
          style={{ color: 'var(--ink-primary)' }}
        >
          {focusTask ? focusTask.title : '今天想推进什么？'}
        </motion.button>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          <HomeTimer m={m} dotSize={4.4} />
          <div className="flex items-center gap-1">
            <PrimaryButton m={m} />
            <motion.div variants={tm.item} className="flex items-center gap-1">
              {focusTask && (
                <button
                  type="button"
                  onClick={onDone}
                  className="flex h-8 items-center gap-1 rounded-[var(--radius-btn)] px-3 text-xs font-semibold hover:bg-[var(--bg-hover)]"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                >
                  <Check size={13} />
                  完成
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleSound()}
                className={iconBtn}
                style={{ color: settings.soundMode !== 'off' ? 'var(--accent-ink)' : 'var(--ink-muted)' }}
                title={settings.soundMode === 'off' ? '打开白噪音' : '关闭白噪音'}
                aria-label="白噪音"
              >
                {settings.soundMode === 'off' ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => void logDistraction('临时消息打断')}
                disabled={!timerActive}
                className={iconBtn}
                style={{ color: 'var(--ink-muted)' }}
                title={`记一次分心（本轮 ${clock.timer.distractions}）`}
                aria-label="记一次分心"
              >
                <AlertCircle size={14} />
              </button>
              <button
                type="button"
                onClick={() => setHyperfocusOpen(true)}
                className={iconBtn}
                style={{ color: 'var(--ink-muted)' }}
                title="全屏专注"
                aria-label="全屏专注"
              >
                <Maximize2 size={14} />
              </button>
            </motion.div>
          </div>
        </div>

        <FocusContext m={m} />
      </div>

      <div className="flex flex-col lg:border-l lg:pl-5" style={{ borderColor: 'var(--hairline)' }}>
        <div className="flex items-baseline justify-between">
          <motion.span variants={tm.item} className="sg-label">
            {copy.statHours}
          </motion.span>
          <motion.span
            layoutId="home-stat-hours"
            layout="position"
            transition={tm.layout}
            className="font-mono-num text-[18px]"
            style={{ color: 'var(--ink-primary)' }}
          >
            {formatHoursShort(m.todayStats.focusMinutes)}
          </motion.span>
        </div>
        <motion.div variants={tm.item}>
          <div className="mt-2.5">
            <PixelMeter
              blocks={20}
              height={8}
              segments={todayStats.strata.map((seg) => ({ percent: seg.percent, color: seg.color }))}
            />
          </div>
          <div className="mt-2.5 flex flex-col gap-1 text-[11.5px]" style={{ color: 'var(--ink-secondary)' }}>
            {todayStats.strata.length === 0 ? (
              <span style={{ color: 'var(--ink-muted)' }}>开始第一轮专注后，这里按项目分层</span>
            ) : (
              todayStats.strata.slice(0, 3).map((seg) => (
                <div key={seg.label} className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-[var(--radius-dot)]" style={{ background: seg.color }} />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="font-mono-num shrink-0" style={{ color: 'var(--ink-muted)' }}>
                    {seg.percent}%
                  </span>
                </div>
              ))
            )}
          </div>
          <div className="mt-3 flex items-baseline justify-between pt-2.5" style={{ borderTop: '1px dashed var(--hairline-strong)' }}>
            <span className="inline-flex items-center gap-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              <Star size={12} fill="currentColor" style={{ color: 'var(--accent)' }} />今日主推
            </span>
            <motion.span layoutId="home-stat-pick" layout="position" transition={tm.layout}
              className={m.pick.total ? 'font-mono-num text-[18px]' : 'text-xs'}
              style={{ color: m.pick.total ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
              title={m.pick.total ? undefined : '在「今天要做」里给任务标星'}>
              {m.pick.total ? <>{m.pick.done}<span className="text-[13px]" style={{ color: 'var(--ink-muted)' }}>/{m.pick.total}</span></> : '未设'}
            </motion.span>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------------- 今天要做：今日主推 + 逾期 + 今天截止 + 排在今天的任务（「每日待办」就是这张表，不是另一种东西） ---------------- */
function TodayTodo({ m }: { m: HomeModel }) {
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const applyPersonalTodoAction = useSandglassStore((s) => s.applyPersonalTodoAction);
  const tm = m.motion;
  const today = todayIso();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const list = useMemo(() => {
    const archived = archivedProjectIds(projects);
    const rows = tasks
      .filter((t) => isTodayTodo(t, today) && !inArchivedProject(t, archived))
      .map((t) => {
        const overdue = !!t.dueDate && t.dueDate < today;
        // 主推成组排在最上面，其次逾期、排在今天、今天截止
        const rank = t.isFocus ? 0 : overdue ? 1 : t.scheduledDate === today ? 2 : 3;
        return { t, overdue, rank, personal: false };
      });
    // 临时待办排在项目任务之后：先推进项目，再顺手清掉零碎
    const personal = personalTodos(tasks, today).pending.map((t) => ({ t, overdue: false, rank: 4, personal: true }));
    rows.sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.t.scheduledStart ?? '99:99').localeCompare(b.t.scheduledStart ?? '99:99') ||
        (a.t.dueDate ?? '').localeCompare(b.t.dueDate ?? ''),
    );
    return [...rows, ...personal];
  }, [projects, tasks, today]);
  const [expanded, setExpanded] = useState(false);
  const [capture, setCapture] = useState('');
  const shown = expanded ? list : list.slice(0, 5);
  const overdueCount = list.filter((r) => r.overdue).length;
  const setTriageOpen = useSandglassStore((s) => s.setTriageOpen);

  return (
    <div className="mb-6">
      <div className="mb-1 flex items-baseline justify-between">
        <motion.h2 variants={tm.item} className="sg-section-title flex items-baseline gap-1.5">
          今天要做
          <span className="font-mono-num text-[14px]" style={{ color: 'var(--ink-muted)' }}>
            {list.length}
          </span>
        </motion.h2>
        {overdueCount > 0 ? (
          <motion.button
            variants={tm.item}
            type="button"
            onClick={() => setTriageOpen(true)}
            className="rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold hover:bg-[var(--danger-soft)]"
            style={{ color: 'var(--danger)' }}
            title="一次把逾期的任务改到今天、明天或某天，或去掉截止日"
          >
            整理逾期 {overdueCount} →
          </motion.button>
        ) : (
          <motion.span variants={tm.item} className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            主推 · 逾期 · 今天截止 · 排在今天 · 临时待办
          </motion.span>
        )}
      </div>
      <motion.div variants={tm.item}>
        {list.length === 0 ? (
          <EmptyState icon={CalendarCheck}>
            今天没有主推、到期或排期的任务。把任务标为今日主推，或给它设「截止」「排期」日期，它就会出现在这里；零碎的事在下面记一句就行。
          </EmptyState>
        ) : (
          shown.map(({ t, overdue, personal }) => {
            const proj = t.projectId ? projectById.get(t.projectId) : undefined;
            const meta = personal
              ? null
              : overdue
                ? `逾期 ${-daysFromToday(t.dueDate!, today)} 天`
                : t.scheduledDate === today && t.scheduledStart
                  ? `${t.scheduledStart}${t.scheduledEnd ? `–${t.scheduledEnd}` : ''}`
                  : t.dueDate === today
                    ? '今天截止'
                    : t.scheduledDate === today
                      ? '今天'
                      : null;
            return (
              <div key={t.id} className="sg-row group flex items-center gap-2.5 py-2">
                <button
                  type="button"
                  onClick={() => void toggleTaskDone(t.id)}
                  aria-label={`完成任务：${t.title}`}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px] transition-colors hover:bg-[var(--accent-soft)]"
                  style={{
                    borderColor: overdue ? 'var(--danger)' : 'var(--hairline-strong)',
                    borderStyle: personal ? 'dashed' : undefined,
                  }}
                />
                {personal ? (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px]" title={t.title}>{t.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>临时待办 · 还没归入项目</span>
                  </span>
                ) : (
                  <button type="button" onClick={() => openTaskDialog({ taskId: t.id })} className="min-w-0 flex-1 text-left">
                    <span className="flex min-w-0 items-center gap-1 text-[12.5px] hover:text-[var(--accent-ink)]">
                      {t.isFocus && <Star size={11} fill="currentColor" className="shrink-0 text-[var(--accent)]" role="img" aria-label="今日主推" />}
                      <span className="truncate">{t.title}</span>
                    </span>
                    {proj && (
                      <span className="flex min-w-0 items-center gap-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-[var(--radius-dot)]" style={{ background: proj.color }} />
                        <span className="truncate">{proj.title}</span>
                      </span>
                    )}
                  </button>
                )}
                {personal ? (
                  <AssignToProject taskId={t.id} title={t.title} />
                ) : (
                  <span
                    className="font-mono-num shrink-0 text-[11px]"
                    style={{ color: overdue ? 'var(--danger)' : 'var(--ink-muted)' }}
                  >
                    {meta}
                  </span>
                )}
              </div>
            );
          })
        )}
        {list.length > 5 && (
          <button type="button" onClick={() => setExpanded((v) => !v)} className="sg-link mt-1.5">
            {expanded ? '收起' : `还有 ${list.length - 5} 项 →`}
          </button>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const title = capture.trim();
            if (!title) return;
            void applyPersonalTodoAction({ kind: 'add', title });
            setCapture('');
          }}
          className="mt-2 flex items-center gap-2 rounded-[var(--radius-sm)] px-0.5 py-1"
        >
          <Plus size={13} style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          <input
            value={capture}
            onChange={(e) => setCapture(e.target.value)}
            aria-label="记一条临时待办"
            placeholder="记一条临时待办，回车保存；之后可以归入项目"
            className="flex-1 bg-transparent text-xs outline-none"
            style={{ color: 'var(--ink-primary)' }}
          />
        </form>
      </motion.div>
    </div>
  );
}

/* ---------------- 右栏：今天要做、计划外产出与今日完成 ---------------- */
function SideColumn({ m }: { m: HomeModel }) {
  const { motion: tm, copy, todayStats, focusProject } = m;
  const logQuickWin = useSandglassStore((s) => s.logQuickWin);
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const [quickWin, setQuickWin] = useState('');
  const [quickWinMinutes, setQuickWinMinutes] = useState('');
  const [showDone, setShowDone] = useState(false);

  return (
    <section className="min-w-0 xl:order-2">
      <TodayTodo m={m} />
      <motion.form
        variants={tm.item}
        onSubmit={(e) => {
          e.preventDefault();
          if (!quickWin.trim()) return;
          void logQuickWin(quickWin, focusProject?.id ?? null, Number(quickWinMinutes) || null);
          setQuickWin('');
          setQuickWinMinutes('');
        }}
        className="mt-6 flex items-center gap-2 border-b pb-2"
        style={{ borderColor: 'var(--hairline)' }}
      >
        <Sparkles size={13} style={{ color: 'var(--ink-muted)' }} />
        <input
          value={quickWin}
          onChange={(e) => setQuickWin(e.target.value)}
          placeholder="补记一条计划外产出，回车入账"
          className="min-w-0 flex-1 bg-transparent text-xs outline-none"
          style={{ color: 'var(--ink-primary)' }}
        />
        <QuickWinMinutes value={quickWinMinutes} onChange={setQuickWinMinutes} />
        {/* 有两个输入框时，表单里要有提交按钮，回车才会提交 */}
        <button type="submit" className="sr-only">补记</button>
      </motion.form>

      <motion.div variants={tm.item} className="mt-2">
        <button
          type="button"
          onClick={() => setShowDone((v) => !v)}
          className="flex items-center gap-1 text-[11.5px]"
          style={{ color: 'var(--ink-muted)' }}
          aria-expanded={showDone}
        >
          <ChevronDown size={12} className={`transition-transform ${showDone ? '' : '-rotate-90'}`} />
          今日已完成 {todayStats.completedToday.length}
        </button>
        <AnimatePresence initial={false}>
          {showDone && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden"
            >
              {todayStats.completedToday.length === 0 ? (
                <p className="py-2 pl-4 text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
                  完成的任务会汇总在这里
                </p>
              ) : (
                todayStats.completedToday.slice(0, 8).map((t) => (
                  <div key={t.id} className="flex items-baseline gap-2 py-1 pl-4 text-[11.5px]">
                    <span className="font-mono-num shrink-0" style={{ color: 'var(--ink-muted)' }}>
                      {t.completedAt ? formatTimeHHMM(t.completedAt) : '--:--'}
                    </span>
                    <span className="truncate" style={{ color: 'var(--ink-secondary)' }}>
                      {t.title}
                    </span>
                  </div>
                ))
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <div className="mt-5 flex items-center justify-between text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
        <motion.span variants={tm.item} className="flex gap-3">
          <button type="button" onClick={() => jumpTo('telemetry')} className="sg-link">
            复盘与档案 →
          </button>
        </motion.span>
        <span className="flex items-baseline gap-1">
          <motion.span variants={tm.item}>{copy.statStreak}</motion.span>
          <motion.span layoutId="home-stat-streak" layout="position" transition={tm.layout} className="font-mono-num">
            {m.weekly.streakDays} 天
          </motion.span>
        </span>
      </div>
    </section>
  );
}

/* ================================================================
 * 入口：两种形态 + 滚轮 / 方向键切换
 * ================================================================ */
export function TodayView() {
  const m = useHomeModel();
  const homeMode = m.settings.homeMode;
  const setHomeMode = useSandglassStore((s) => s.setHomeMode);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const rootRef = useRef<HTMLDivElement>(null);

  const switchTo = (mode: 'calm' | 'detail') => {
    const scroller = rootRef.current?.closest('main');
    if (scroller) scroller.scrollTop = 0;
    setHomeMode(mode);
  };

  // 滚轮：意境态向下滚进入推进态；推进态在顶部停稳后继续上滚回到意境态
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest('main') as HTMLElement | null;
    if (!scroller) return;
    let acc = 0;
    const lockedUntil = performance.now() + 700;
    let atTopSince = scroller.scrollTop <= 0 ? performance.now() : Infinity;
    const onScroll = () => {
      if (scroller.scrollTop <= 0) {
        if (atTopSince === Infinity) atTopSince = performance.now();
      } else {
        atTopSince = Infinity;
        acc = 0;
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest('dialog, [role="dialog"]')) return;
      const now = performance.now();
      if (now < lockedUntil || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (homeMode === 'calm') {
        if (e.deltaY > 0) {
          acc += e.deltaY;
          if (acc > 40) setHomeMode('detail');
        } else acc = 0;
        return;
      }
      if (scroller.scrollTop > 0 || now - atTopSince < 380) {
        acc = 0;
        return;
      }
      if (e.deltaY < 0) {
        acc -= e.deltaY;
        if (acc > 90) setHomeMode('calm');
      } else acc = 0;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable)) return;
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      if (homeMode === 'calm' && e.key === 'ArrowDown') {
        e.preventDefault();
        setHomeMode('detail');
      } else if (homeMode === 'detail' && e.key === 'ArrowUp' && scroller.scrollTop <= 0) {
        e.preventDefault();
        setHomeMode('calm');
      }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    };
  }, [homeMode, setHomeMode]);

  return (
    <div ref={rootRef} className={homeMode === 'calm' ? 'h-full' : undefined}>
      <PageAction>
        <PageActionButton icon={Plus} label="新建任务" onClick={() => openTaskDialog()} />
      </PageAction>
      <LayoutGroup id="home">
        {homeMode === 'calm' ? <CalmHome m={m} onExpand={() => switchTo('detail')} /> : <DetailHome m={m} />}
      </LayoutGroup>
    </div>
  );
}
