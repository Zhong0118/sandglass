import { create } from 'zustand';
import { normalizeSnapshot, sandglassRepository } from '../data/repository';
import { createSeedSnapshot, DEFAULT_SETTINGS } from '../data/seed';
import { buildStatusBarContext, computeTodayStats, countsForProgress } from '../domain/telemetry';
import { cleanTagInput, phasesFromTemplate, templateFromProject } from '../domain/projectTemplates';
import { NAV_LABEL } from '../domain/nav';
import { phaseName, sortPhases } from '../domain/phase';
import { MAX_PINNED, pickFocusTask, todayTodoCount } from '../domain/projectStatus';
import { closePhase, deadlineAfterSlip, deferCountAfter, planPhaseSlip, rescheduleTaskList } from '../domain/reschedule';
import { applyTaskPatch, buildTask, uid, type NewTaskInput } from '../domain/taskPatch';
import { applyWindowOp, replayWindowOps, type WindowOp, type WindowOpBody } from '../domain/windowOps';
import type {
  AppSettings,
  CompletedFocus,
  DailyReview,
  Deliverable,
  DeliverableStatus,
  FocusMode,
  FocusSession,
  LocalResource,
  Milestone,
  NavView,
  NoteItem,
  NoteRef,
  NoteTemplate,
  PersonalTodoAction,
  Project,
  ProjectLink,
  ProjectStatus,
  SandglassSnapshot,
  SoundMode,
  StatusBarConfig,
  Task,
  TaskBoardStatus,
  TimerSnapshot,
} from '../domain/types';
import { currentWindowLabel, desktopBridge, type AgentAccess, type WindowLabel } from '../platform/desktop';
import { backupService, type SafetyReason } from '../platform/backupService';
import { IDLE_TIMER, timerIsActive, timerService } from '../platform/timerService';
import { shiftIso, todayIso } from '../utils/date';

export { applyTaskPatch, nextRecurrenceDate, uid } from '../domain/taskPatch';

const DELIVERABLE_CYCLE: DeliverableStatus[] = [
  'not_started',
  'in_progress',
  'review',
  'delivered',
  'rework',
];

interface SandglassStore {
  phase: 'loading' | 'ready' | 'error';
  error: string | null;

  projects: Project[];
  tasks: Task[];
  focusSessions: FocusSession[];
  dailyReviews: DailyReview[];
  notes: NoteItem[];
  settings: AppSettings;
  agentAccess: AgentAccess | null;
  agentAccessBusy: boolean;
  agentBridgeReady: boolean;

  // UI & navigation
  view: NavView;
  hyperfocusOpen: boolean;
  cmdkOpen: boolean;
  selectedProjectId: string | null;
  /** 跨页面打开项目时要选中的阶段或交付物 */
  pendingProjectTarget: { kind: 'milestone' | 'deliverable'; id: string } | null;
  /** 从 ⌘K 打开某篇笔记 */
  pendingNoteId: string | null;
  /** 跨页跳转记下的「从哪来」，页头显示「← 回到 …」；只在内存里，侧栏切页时清空 */
  backStack: BackEntry[];
  /** 回到原页后要恢复的滚动位置，新页面挂上后由 App 套用 */
  pendingScroll: number | null;
  /** 逾期整理弹窗 */
  triageOpen: boolean;
  /** 阶段超期处理弹窗 */
  phaseSlip: { projectId: string; milestoneId: string } | null;
  taskDialog: {
    open: boolean;
    taskId: string | null;
    defaultProjectId: string | null;
    defaultMilestoneId: string | null;
    defaultDeliverableId: string | null;
    defaultScheduledDate: string | null;
  };
  toast: string | null;
  sandBurstTick: number;
  /** 只在「点击完成一件事」时 +1：驱动完成彩带（专注到点自动结束不算） */
  celebrateTick: number;
  confirmDialog: ConfirmOptions | null;

  // 计时器镜像（唯一事实源在 Rust / timerService）
  timer: TimerSnapshot;

  // Lifecycle
  hydrate: () => Promise<void>;
  /** 防抖保存（立即返回）；失败时弹出提示 */
  persist: () => Promise<void>;
  /** 立即落盘（导入、重置、窗口隐藏前） */
  flushPersist: (rejectOnError?: boolean) => Promise<void>;
  /** 主窗口：把菜单栏排在队列里的操作套用到内存并立即保存（F9） */
  drainOutbox: () => Promise<void>;
  initTimer: () => Promise<() => void>;
  requestConfirm: (opts: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
  /** 侧栏、⌘K 的「页面」：换一页，清掉返回栈 */
  setView: (view: NavView) => void;
  /** 页面里的链接跳到别的页：先记下当前位置，目标页能「← 回到」 */
  jumpTo: (view: NavView) => void;
  goBack: () => void;
  consumeScroll: () => void;
  setHyperfocusOpen: (open: boolean) => void;
  setCmdkOpen: (open: boolean) => void;
  setSelectedProjectId: (id: string | null) => void;
  openProject: (projectId: string, milestoneId?: string | null) => void;
  openDeliverable: (projectId: string, deliverableId: string) => void;
  consumeProjectTarget: () => void;
  openNote: (noteId: string) => void;
  consumePendingNote: () => void;
  setHomeMode: (mode: 'calm' | 'detail') => void;
  /** 最近一次切换首页形态的时间（不保存）：只有切换时才播放模块入场，进页面 / 启动时直接显示 */
  homeModeSwitchedAt: number;
  openTaskDialog: (opts?: {
    taskId?: string | null;
    defaultProjectId?: string | null;
    defaultMilestoneId?: string | null;
    defaultDeliverableId?: string | null;
    defaultScheduledDate?: string | null;
  }) => void;
  closeTaskDialog: () => void;
  showToast: (msg: string) => void;

  // Task operations
  addTask: (input: NewTaskInput) => Promise<Task>;
  applyPersonalTodoAction: (action: PersonalTodoAction) => Promise<void>;
  /** 补记计划外产出：时长可以不填，不填只记成果，不记专注（R4） */
  logQuickWin: (title: string, projectId?: string | null, minutes?: number | null) => Promise<void>;
  toggleTaskDone: (id: string) => Promise<void>;
  moveTaskBoardStatus: (id: string, boardStatus: TaskBoardStatus) => Promise<void>;
  toggleTaskFocus: (id: string) => Promise<void>;
  deferTask: (id: string, days?: number) => Promise<void>;
  updateTask: (id: string, patch: Partial<Task>) => Promise<void>;
  deleteTask: (id: string) => Promise<boolean>;
  addSubtask: (taskId: string, title: string) => Promise<void>;
  toggleSubtask: (taskId: string, subtaskId: string) => Promise<void>;
  breakdownTaskQuick: (taskId: string) => Promise<void>;

  // Project, Milestone, Deliverable & Context operations
  addProject: (input: {
    title: string;
    description?: string;
    stakeholder?: string;
    tag?: string;
    color?: string;
    startDate?: string;
    deadline?: string | null;
    resumeNote?: string;
    status?: ProjectStatus;
    /** 设置里的阶段模板 id；null / 找不到 = 不预设阶段 */
    templateId?: string | null;
  }) => Promise<Project>;
  /** 新增分类；返回清洗后的名字（已存在也返回它），空输入返回 null */
  addProjectTag: (tag: string) => Promise<string | null>;
  /** 重命名分类：设置里的列表与用到它的项目一起改 */
  renameProjectTag: (from: string, to: string) => Promise<boolean>;
  /** 删除分类：用到它的项目变成未分类 */
  deleteProjectTag: (tag: string) => Promise<boolean>;
  /** 把项目现有的阶段结构存成新模板 */
  saveProjectAsTemplate: (projectId: string, name: string) => Promise<void>;
  updateProject: (id: string, patch: Partial<Project>) => Promise<void>;
  /** 主推开关：最多 MAX_PINNED 个，超出时提示并返回 false */
  togglePinProject: (id: string) => Promise<boolean>;
  setTriageOpen: (open: boolean) => void;
  /** 逾期整理：把一批任务的截止日改到 dueDate（null = 去掉截止日） */
  rescheduleTasks: (ids: string[], dueDate: string | null) => Promise<void>;
  openPhaseSlip: (projectId: string, milestoneId: string) => void;
  closePhaseSlip: () => void;
  /** 阶段延期；cascade 时后续未完成阶段一起顺延；extendDeadline 时项目截止日顺延到最后一个阶段 */
  reschedulePhase: (
    projectId: string,
    milestoneId: string,
    newEnd: string,
    opts: { cascade: boolean; extendDeadline: boolean },
  ) => Promise<void>;
  /** 阶段收尾：标为完成，剩余任务移到 moveTo（null = 留在本阶段） */
  finishPhase: (projectId: string, milestoneId: string, moveTo: string | null) => Promise<void>;
  savePhasePlan: (projectId: string, milestones: Milestone[], deadline: string | null, wrapUp?: { milestoneId: string; moveTo: string | null }) => Promise<number>;
  /** 切换项目状态：阻塞要带原因；已完成先确认，记下完成时间并移到「已归档」 */
  setProjectStatus: (id: string, status: ProjectStatus, reason?: string, patch?: Partial<Project>) => Promise<boolean>;
  /** 拖拽排序：把 activeId 移到 overId 的位置（项目标签、甘特图、首页轨道共用这一顺序） */
  moveProject: (activeId: string, overId: string) => Promise<void>;
  deleteProject: (id: string) => Promise<boolean>;
  addMilestone: (
    projectId: string,
    title: string,
    date: string,
    startDate?: string,
    summary?: string,
  ) => Promise<void>;
  updateMilestone: (
    projectId: string,
    milestoneId: string,
    patch: Partial<Omit<Milestone, 'id'>>,
  ) => Promise<void>;
  toggleMilestone: (projectId: string, milestoneId: string) => Promise<void>;
  deleteMilestone: (projectId: string, milestoneId: string) => Promise<boolean>;

  addDeliverable: (
    projectId: string,
    input: {
      title: string;
      milestoneId?: string | null;
      status?: DeliverableStatus;
      targetDate?: string | null;
      outcomeNote?: string;
      linkUrl?: string;
      localPath?: string;
    },
  ) => Promise<void>;
  updateDeliverable: (
    projectId: string,
    deliverableId: string,
    patch: Partial<Omit<Deliverable, 'id'>>,
  ) => Promise<void>;
  cycleDeliverableStatus: (projectId: string, deliverableId: string) => Promise<void>;
  deleteDeliverable: (projectId: string, deliverableId: string) => Promise<boolean>;

  addProjectLink: (projectId: string, link: Omit<ProjectLink, 'id'>) => Promise<void>;
  removeProjectLink: (projectId: string, linkId: string) => Promise<void>;
  addLocalResource: (projectId: string, res: Omit<LocalResource, 'id'>) => Promise<void>;
  removeLocalResource: (projectId: string, resId: string) => Promise<void>;

  // Focus timer operations
  /** 开始新一轮；若上一轮已开始，会先保存它（绝不静默丢弃） */
  startFocus: (taskId: string | null, mode?: FocusMode, customMinutes?: number) => Promise<void>;
  toggleFocusRunning: () => Promise<void>;
  setFocusRunning: (running: boolean) => Promise<void>;
  /** 仅在空闲时切换模式，不会自动开始计时 */
  setTimerMode: (mode: FocusMode) => Promise<void>;
  setPomodoroMinutes: (minutes: number) => Promise<void>;
  /** 设为专注目标：空闲时只切换目标；进行中会保存当前一轮并为新目标开始计时 */
  setFocusTarget: (taskId: string) => Promise<void>;
  logDistraction: (reason: string) => Promise<void>;
  finishFocusSession: (markTaskDone?: boolean) => Promise<void>;
  resetFocusTimer: () => Promise<void>;

  // Daily Review
  upsertDailyReview: (date: string, patch: Partial<Omit<DailyReview, 'date' | 'updatedAt'>>) => Promise<void>;

  // Notes
  addNote: (template: NoteTemplate, init?: { projectId?: string | null; refs?: NoteRef[]; title?: string; content?: string }) => Promise<NoteItem>;
  updateNote: (id: string, patch: Partial<NoteItem>) => Promise<void>;
  deleteNote: (id: string) => Promise<boolean>;

  // Settings & Data
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  configureAgentAccess: (enabled: boolean, restore?: boolean) => Promise<void>;
  updateStatusBar: (patch: Partial<StatusBarConfig>) => Promise<void>;
  setSoundMode: (mode: SoundMode) => Promise<void>;
  /** 白噪音开关：打开时恢复用户上次选的音色 */
  toggleSound: () => Promise<void>;
  importSnapshot: (data: unknown) => Promise<{ ok: boolean; error?: string }>;
  resetDemoData: () => Promise<boolean>;
  /** 首次启动引导结束：保存主题选择，可选择清空示例数据从空白开始 */
  completeOnboarding: (opts: { startFresh: boolean }) => Promise<void>;
  clearAllData: () => Promise<boolean>;
  syncTrayAndBadge: () => void;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
}

export interface BackEntry {
  view: NavView;
  /** 「← 回到」后面写的名字：页面名，项目页写项目名 */
  label: string;
  /** 回到项目页时选中的项目 */
  projectId: string | null;
  scrollTop: number;
}

const BACK_STACK_LIMIT = 10;

/** 跳到另一页前记下当前位置；同一页里跳（例如项目页打开另一个项目）不记 */
function pushBack(s: Pick<SandglassStore, 'view' | 'backStack' | 'selectedProjectId' | 'projects'>, to: NavView): BackEntry[] {
  if (s.view === to) return s.backStack;
  const project = s.view === 'projects' ? s.projects.find((p) => p.id === s.selectedProjectId) ?? null : null;
  const entry: BackEntry = {
    view: s.view,
    label: project?.title ?? NAV_LABEL[s.view],
    projectId: project?.id ?? null,
    scrollTop: typeof document === 'undefined' ? 0 : document.querySelector('main')?.scrollTop ?? 0,
  };
  return [...s.backStack, entry].slice(-BACK_STACK_LIMIT);
}

let toastTimer: number | undefined;
let confirmResolver: ((ok: boolean) => void) | null = null;

// ---- 防抖持久化 ----
const SAVE_DEBOUNCE_MS = 400;
let saveTimer: number | undefined;
let saveDirty = false;
let saveRevision = 0;
let hydrateGeneration = 0;
let savesInFlight = 0;
let saveChain: Promise<void> = Promise.resolve();
/** 已套用进内存、等这次保存一起从队列删除的操作 id */
const pendingAcks = new Set<string>();
/** 已套用进内存、等快照保存后再向计时器确认的轮次 */
const pendingFocusConfirms = new Set<string>();
let drainChain: Promise<void> = Promise.resolve();

/** 菜单栏补写与整库覆盖共用顺序；一次失败不会阻塞后续操作。 */
function withOutbox<T>(run: () => Promise<T>): Promise<T> {
  const result = drainChain.then(run);
  drainChain = result.then(() => {}, () => {});
  return result;
}

/** 菜单栏窗口不写快照，写操作排进队列，由主窗口补写（F9） */
const isPopoverWriter = () => currentWindowLabel() === 'popover';

/** 本窗口是否有尚未落盘的修改（此时不重新读取，免得旧快照盖掉内存里的修改） */
function hasPendingSave(): boolean {
  return saveDirty || savesInFlight > 0;
}

function extractSnapshot(s: SandglassStore): SandglassSnapshot {
  return {
    projects: s.projects,
    tasks: s.tasks,
    focusSessions: s.focusSessions,
    dailyReviews: s.dailyReviews,
    notes: s.notes,
    settings: s.settings,
  };
}

function defaultFocusTaskId(tasks: Task[], projects: Project[]): string | null {
  return pickFocusTask(tasks, projects)?.id ?? null;
}

export const useSandglassStore = create<SandglassStore>((set, get) => ({
  phase: 'loading',
  error: null,

  projects: [],
  tasks: [],
  focusSessions: [],
  dailyReviews: [],
  notes: [],
  settings: DEFAULT_SETTINGS,
  agentAccess: null,
  agentAccessBusy: desktopBridge.isDesktop(),
  agentBridgeReady: !desktopBridge.isDesktop(),

  view: 'today',
  hyperfocusOpen: false,
  homeModeSwitchedAt: 0,
  cmdkOpen: false,
  selectedProjectId: null,
  pendingProjectTarget: null,
  pendingNoteId: null,
  backStack: [],
  pendingScroll: null,
  triageOpen: false,
  phaseSlip: null,
  taskDialog: {
    open: false,
    taskId: null,
    defaultProjectId: null,
    defaultMilestoneId: null,
    defaultDeliverableId: null,
    defaultScheduledDate: null,
  },
  toast: null,
  sandBurstTick: 0,
  celebrateTick: 0,
  confirmDialog: null,

  timer: IDLE_TIMER,

  hydrate: async () => {
    if (get().phase === 'ready' && hasPendingSave()) return;
    const firstLoad = get().phase !== 'ready';
    const revisionAtStart = saveRevision;
    const generation = ++hydrateGeneration;
    const popover = isPopoverWriter();
    try {
      // 菜单栏读到的是主窗口保存的快照，再套上队列里主窗口还没补写的操作
      const snap = popover
        ? await sandglassRepository.loadWithPendingOps().then(({ snapshot, ops }) => replayWindowOps(snapshot, ops))
        : await sandglassRepository.load();
      if (saveRevision !== revisionAtStart || hydrateGeneration !== generation) return;
      const defaultProjId = snap.projects.find((p) => p.status === 'active')?.id ?? snap.projects[0]?.id ?? null;
      set((state) => ({
        phase: 'ready',
        error: null,
        projects: snap.projects,
        tasks: snap.tasks,
        focusSessions: snap.focusSessions,
        dailyReviews: snap.dailyReviews,
        notes: snap.notes,
        settings: {
          ...snap.settings,
          agentApiEnabled: state.agentAccess?.enabled ?? snap.settings.agentApiEnabled,
        },
        selectedProjectId:
          state.selectedProjectId && snap.projects.some((p) => p.id === state.selectedProjectId)
            ? state.selectedProjectId
            : defaultProjId,
      }));
      get().syncTrayAndBadge();
      if (!popover) {
        await get().drainOutbox();
        await recoverFocus(snap.focusSessions);
        if (firstLoad) await restorePomodoroTarget();
      }
    } catch (err) {
      if (saveRevision !== revisionAtStart || hydrateGeneration !== generation) return;
      set({ phase: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  },

  persist: () => {
    if (isPopoverWriter()) {
      if (import.meta.env.DEV) console.error('菜单栏窗口不写快照：这个写操作要改走 commitOp');
      return Promise.resolve();
    }
    saveRevision += 1;
    saveDirty = true;
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void get().flushPersist(), SAVE_DEBOUNCE_MS);
    return Promise.resolve();
  },

  flushPersist: (rejectOnError = false) => {
    if (isPopoverWriter()) return Promise.resolve();
    if (saveTimer) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (!saveDirty) return rejectOnError ? saveChain : saveChain.catch(() => {});
    saveDirty = false;
    savesInFlight += 1;
    saveChain = saveChain.catch(() => {}).then(async () => {
      const acks = [...pendingAcks];
      const snapshot = extractSnapshot(get());
      const focusIds = [...pendingFocusConfirms].filter((id) => snapshot.focusSessions.some((s) => s.id === id));
      try {
        await sandglassRepository.save(snapshot, acks);
        acks.forEach((id) => pendingAcks.delete(id));
        void desktopBridge.emitStateSync(currentWindowLabel());
        await confirmFocus(focusIds);
      } catch (err) {
        saveDirty = true;
        const failure = new Error(`保存失败：${err instanceof Error ? err.message : String(err)}`);
        get().showToast(failure.message);
        throw failure;
      } finally {
        savesInFlight -= 1;
        get().syncTrayAndBadge();
      }
    });
    return rejectOnError ? saveChain : saveChain.catch(() => {});
  },

  drainOutbox: () => {
    if (isPopoverWriter()) return Promise.resolve();
    return withOutbox(drainPendingOps).catch((err) => {
      get().showToast(err instanceof Error ? err.message : String(err));
    });
  },

  initTimer: async () => {
    const svc = timerService();
    const apply = (t: TimerSnapshot) => {
      if (t.revision >= get().timer.revision) {
        set({ timer: t });
        get().syncTrayAndBadge();
      }
    };
    apply(await svc.get());
    const offChange = await svc.onChange(apply);
    const offComplete = await svc.onComplete(async () => {
      // 只有第一个取走的窗口会拿到记录，避免主窗口与 Popover 重复写入
      const done = await svc.takeCompletion();
      if (done) await recordFocus(done, '本轮专注完成');
    });
    return () => {
      offChange();
      offComplete();
    };
  },

  requestConfirm: (opts) => {
    if (confirmResolver) return Promise.resolve(false);
    set({ confirmDialog: opts });
    return new Promise<boolean>((resolve) => {
      confirmResolver = resolve;
    });
  },

  resolveConfirm: (ok) => {
    confirmResolver?.(ok);
    confirmResolver = null;
    set({ confirmDialog: null });
  },

  setView: (view) => set({ view, pendingProjectTarget: null, pendingNoteId: null, backStack: [], pendingScroll: null }),
  jumpTo: (view) => set((s) => ({ view, pendingProjectTarget: null, pendingNoteId: null, backStack: pushBack(s, view) })),
  goBack: () => {
    const { backStack, selectedProjectId } = get();
    const entry = backStack[backStack.length - 1];
    if (!entry) return;
    set({
      view: entry.view,
      selectedProjectId: entry.projectId ?? selectedProjectId,
      pendingProjectTarget: null,
      pendingNoteId: null,
      backStack: backStack.slice(0, -1),
      pendingScroll: entry.scrollTop,
    });
  },
  consumeScroll: () => set({ pendingScroll: null }),
  setHyperfocusOpen: (open) => set({ hyperfocusOpen: open }),
  setCmdkOpen: (open) => set({ cmdkOpen: open }),
  setSelectedProjectId: (id) => set({ selectedProjectId: id }),
  openProject: (projectId, milestoneId = null) =>
    set((s) => ({
      selectedProjectId: projectId,
      pendingProjectTarget: milestoneId ? { kind: 'milestone', id: milestoneId } : null,
      view: 'projects',
      backStack: pushBack(s, 'projects'),
    })),
  openDeliverable: (projectId, deliverableId) =>
    set((s) => ({
      selectedProjectId: projectId,
      pendingProjectTarget: { kind: 'deliverable', id: deliverableId },
      view: 'projects',
      backStack: pushBack(s, 'projects'),
    })),
  consumeProjectTarget: () => set({ pendingProjectTarget: null }),
  openNote: (noteId) => set((s) => ({ pendingNoteId: noteId, view: 'notes', backStack: pushBack(s, 'notes') })),
  consumePendingNote: () => set({ pendingNoteId: null }),
  setHomeMode: (mode) => {
    if (get().settings.homeMode === mode) return;
    set((s) => ({ settings: { ...s.settings, homeMode: mode }, homeModeSwitchedAt: Date.now() }));
    void get().persist();
  },
  openTaskDialog: (opts) =>
    set({
      taskDialog: {
        open: true,
        taskId: opts?.taskId ?? null,
        defaultProjectId: opts?.defaultProjectId ?? null,
        defaultMilestoneId: opts?.defaultMilestoneId ?? null,
        defaultDeliverableId: opts?.defaultDeliverableId ?? null,
        defaultScheduledDate: opts?.defaultScheduledDate ?? null,
      },
    }),
  closeTaskDialog: () =>
    set({
      taskDialog: {
        open: false,
        taskId: null,
        defaultProjectId: null,
        defaultMilestoneId: null,
        defaultDeliverableId: null,
        defaultScheduledDate: null,
      },
    }),

  showToast: (msg) => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 2600);
  },

  addTask: async (input) => {
    const task = buildTask(input, uid('task'), Date.now());
    set((s) => ({ tasks: [task, ...s.tasks] }));
    await get().persist();
    return task;
  },

  applyPersonalTodoAction: async (action) => {
    if (action.kind === 'add') {
      const title = action.title.trim();
      if (!title) throw new Error('请填写待办标题');
      if (!(await commitOp({ kind: 'todo.add', taskId: uid('task'), title }))) throw new Error('没记上，请重试');
      return;
    }

    const { tasks, projects } = get();
    const task = tasks.find((item) => item.id === action.taskId);
    if (!task?.personalTodoLane || task.projectId) throw new Error('这条记录已不在临时待办中');

    let body: WindowOpBody;
    if (action.kind === 'assign') {
      const project = projects.find((item) => item.id === action.projectId && item.status !== 'done');
      if (!project) throw new Error('请选择可用的项目');
      if (action.milestoneId && !project.milestones.some((stage) => stage.id === action.milestoneId)) {
        throw new Error('所选阶段已变更，请重新选择');
      }
      body = { kind: 'todo.assign', taskId: task.id, projectId: project.id, milestoneId: action.milestoneId, today: todayIso() };
    } else {
      body = { kind: 'task.done', taskId: task.id, done: true };
    }
    if (!(await commitOp(body))) throw new Error('没记上，请重试');
  },

  logQuickWin: async (title, projectId = null, minutes = null) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const committed = await commitOp({
      kind: 'win.log',
      taskId: uid('win'),
      sessionId: uid('fs'),
      title: trimmed,
      projectId,
      minutes: minutes && minutes > 0 ? minutes : null,
      today: todayIso(),
    });
    if (!committed) return;
    set((s) => ({ sandBurstTick: s.sandBurstTick + 1, celebrateTick: s.celebrateTick + 1 }));
    get().showToast(minutes && minutes > 0 ? `已记下计划外产出，补记 ${minutes} 分钟专注` : '已记下计划外产出，计入今日完成');
  },

  toggleTaskDone: async (id) => {
    const target = get().tasks.find((t) => t.id === id);
    if (!target) return;
    // 记目标状态而不是「切换」：菜单栏数据旧时，不会把已完成的任务改回未完成
    const committed = await commitOp({ kind: 'task.done', taskId: id, done: !target.done });
    if (!committed?.newlyDone) return;
    set((s) => ({ sandBurstTick: s.sandBurstTick + 1, celebrateTick: s.celebrateTick + 1 }));
    get().showToast(target.personalTodoLane ? '临时待办已完成' : '已完成，已记录到项目与今日统计');
  },

  moveTaskBoardStatus: async (id, boardStatus) => {
    const target = get().tasks.find((t) => t.id === id);
    if (!target || target.boardStatus === boardStatus) return;
    const { tasks, newlyDone } = applyTaskPatch(get().tasks, id, { boardStatus });
    set((s) => ({ tasks, sandBurstTick: newlyDone ? s.sandBurstTick + 1 : s.sandBurstTick,
      celebrateTick: newlyDone ? s.celebrateTick + 1 : s.celebrateTick }));
    await get().persist();
  },

  toggleTaskFocus: async (id) => {
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === id ? { ...t, isFocus: !t.isFocus, updatedAt: Date.now() } : t,
      ),
    }));
    await get().persist();
  },

  deferTask: async (id, days = 1) => {
    const target = get().tasks.find((t) => t.id === id);
    if (!target) return;
    const nextDue = shiftIso(todayIso(), days);
    await get().updateTask(id, { dueDate: nextDue });
    const nextCount = deferCountAfter(target, nextDue);
    get().showToast(
      nextCount > target.deferCount && nextCount >= 3
        ? `已顺延（累计 ${nextCount} 次，建议拆分子步骤）`
        : `截止日已改到 ${nextDue.slice(5)}`,
    );
  },

  updateTask: async (id, patch) => {
    const { tasks, newlyDone } = applyTaskPatch(get().tasks, id, patch);
    set((s) => ({ tasks, sandBurstTick: newlyDone ? s.sandBurstTick + 1 : s.sandBurstTick,
      celebrateTick: newlyDone ? s.celebrateTick + 1 : s.celebrateTick }));
    await get().persist();
  },

  deleteTask: async (id) => {
    const target = get().tasks.find((t) => t.id === id);
    if (!target) return false;
    const ok = await get().requestConfirm({
      title: `删除任务「${target.title}」？`,
      message: '子步骤会一并删除；已记录的专注时长保留在统计中。',
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return false;
    const { timer } = get();
    if (timer.taskId === id) {
      // 先结算正在计时的这一轮（此时任务还在，记录能带上标题），再解除计时器引用
      if (timerIsActive(timer)) await get().finishFocusSession(false);
      const t = await timerService().configure(null, get().timer.mode, get().timer.targetSeconds).catch(() => null);
      if (t) set({ timer: t });
    }
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
    await get().persist();
    return true;
  },

  addSubtask: async (taskId, title) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              subtasks: [...t.subtasks, { id: uid('sub'), title: trimmed, done: false }],
              updatedAt: Date.now(),
            }
          : t,
      ),
    }));
    await get().persist();
  },

  toggleSubtask: async (taskId, subtaskId) => {
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              subtasks: t.subtasks.map((st) =>
                st.id === subtaskId ? { ...st, done: !st.done } : st,
              ),
              updatedAt: Date.now(),
            }
          : t,
      ),
    }));
    await get().persist();
  },

  breakdownTaskQuick: async (taskId) => {
    const target = get().tasks.find((t) => t.id === taskId);
    if (!target) return;
    const starters = [
      { id: uid('sub'), title: '10 分钟启动：打开相关目录并列出要点', done: false },
      { id: uid('sub'), title: '完成主体实现或最小可验证产出', done: false },
      { id: uid('sub'), title: '核验结果并同步阶段状态', done: false },
    ];
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === taskId
          ? { ...t, subtasks: [...t.subtasks, ...starters], isFocus: true, updatedAt: Date.now() }
          : t,
      ),
    }));
    await get().persist();
    get().showToast('已拆分为 3 个子步骤');
  },

  addProject: async (input) => {
    const now = Date.now();
    const today = todayIso();
    const startDate = input.startDate || today;
    const template = input.templateId ? get().settings.projectTemplates.find((t) => t.id === input.templateId) : undefined;
    const msDefs = template ? phasesFromTemplate(template, startDate) : [];
    const proj: Project = {
      id: uid('proj'),
      title: input.title.trim(),
      description: input.description?.trim() ?? '',
      stakeholder: input.stakeholder?.trim() ?? '',
      tag: cleanTagInput(input.tag),
      color: input.color ?? 'var(--proj-1)',
      status: input.status ?? 'active',
      startDate,
      deadline: input.deadline ?? null,
      resumeNote: input.resumeNote?.trim() ?? '',
      blockedReason: '',
      completedAt: null,
      pinned: false,
      links: [],
      localPaths: [],
      deliverables: [],
      milestones: msDefs.map((m) => ({
        id: uid('ms'),
        title: m.title,
        startDate: m.startDate,
        date: m.date,
        done: false,
        summary: '',
      })),
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({ projects: [proj, ...s.projects], selectedProjectId: proj.id }));
    await get().persist();
    get().showToast(`已创建项目「${proj.title}」`);
    return proj;
  },

  addProjectTag: async (tag) => {
    const next = cleanTagInput(tag);
    if (!next) return null;
    if (get().settings.projectTags.includes(next)) return next;
    set((s) => ({ settings: { ...s.settings, projectTags: [...s.settings.projectTags, next] } }));
    await get().persist();
    return next;
  },

  renameProjectTag: async (from, to) => {
    const next = cleanTagInput(to);
    if (!next || next === from) return false;
    const { settings } = get();
    if (settings.projectTags.includes(next)) {
      get().showToast(`已有分类「${next}」`);
      return false;
    }
    set((s) => ({
      settings: { ...s.settings, projectTags: s.settings.projectTags.map((t) => (t === from ? next : t)) },
      projects: s.projects.map((p) => (p.tag === from ? { ...p, tag: next, updatedAt: Date.now() } : p)),
    }));
    await get().persist();
    return true;
  },

  deleteProjectTag: async (tag) => {
    const used = get().projects.filter((p) => p.tag === tag).length;
    if (used > 0) {
      const ok = await get().requestConfirm({
        title: `删除分类「${tag}」？`,
        message: `有 ${used} 个项目在用它，删除后这些项目会变成「未分类」。`,
        confirmLabel: '删除',
        danger: true,
      });
      if (!ok) return false;
    }
    set((s) => ({
      settings: { ...s.settings, projectTags: s.settings.projectTags.filter((t) => t !== tag) },
      projects: s.projects.map((p) => (p.tag === tag ? { ...p, tag: '', updatedAt: Date.now() } : p)),
    }));
    await get().persist();
    return true;
  },

  saveProjectAsTemplate: async (projectId, name) => {
    const project = get().projects.find((p) => p.id === projectId);
    if (!project) return;
    if (project.milestones.length === 0) {
      get().showToast('这个项目还没有阶段，先加几个阶段再存成模板');
      return;
    }
    const tpl = templateFromProject(project, name, uid('tpl'));
    set((s) => ({ settings: { ...s.settings, projectTemplates: [...s.settings.projectTemplates, tpl] } }));
    await get().persist();
    get().showToast(`已存为模板「${tpl.name}」，新建项目时可以选用`);
  },

  updateProject: async (id, patch) => {
    set((s) => ({
      projects: s.projects.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)),
    }));
    await get().persist();
  },

  togglePinProject: async (id) => {
    const proj = get().projects.find((p) => p.id === id);
    if (!proj) return false;
    if (!proj.pinned) {
      if (proj.status === 'done') return false;
      const pinned = get().projects.filter((p) => p.pinned);
      if (pinned.length >= MAX_PINNED) {
        get().showToast(`主推最多 ${MAX_PINNED} 个，先取消一个（${pinned.map((p) => p.title).join('、')}）`);
        return false;
      }
    }
    set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, pinned: !p.pinned, updatedAt: Date.now() } : p)) }));
    await get().persist();
    return true;
  },

  setTriageOpen: (open) => set({ triageOpen: open }),

  rescheduleTasks: async (ids, dueDate) => {
    if (ids.length === 0) return;
    set((s) => ({ tasks: rescheduleTaskList(s.tasks, ids, dueDate) }));
    await get().persist();
    const what = ids.length > 1 ? `${ids.length} 项` : '';
    get().showToast(dueDate ? `已把${what}截止日改到 ${dueDate.slice(5)}` : `已去掉${what}截止日`);
  },

  openPhaseSlip: (projectId, milestoneId) => set({ phaseSlip: { projectId, milestoneId } }),
  closePhaseSlip: () => set({ phaseSlip: null }),

  reschedulePhase: async (projectId, milestoneId, newEnd, { cascade, extendDeadline }) => {
    const proj = get().projects.find((p) => p.id === projectId);
    if (!proj) return;
    const plan = planPhaseSlip(proj, milestoneId, newEnd, cascade);
    await get().savePhasePlan(projectId, plan.milestones, deadlineAfterSlip(proj.deadline, plan.lastEnd, extendDeadline));
    get().showToast(
      plan.shifted.length > 0
        ? `已延到 ${newEnd.slice(5)}，后面 ${plan.shifted.length} 个阶段一起顺延 ${plan.delta} 天`
        : `阶段截止日改到 ${newEnd.slice(5)}`,
    );
  },

  finishPhase: async (projectId, milestoneId, moveTo) => {
    const proj = get().projects.find((p) => p.id === projectId);
    if (!proj) return;
    const moved = await get().savePhasePlan(projectId, proj.milestones, proj.deadline, { milestoneId, moveTo });
    const target = proj.milestones.find((m) => m.id === moveTo);
    get().showToast(moved > 0 && target ? `阶段已收尾，${moved} 个任务移到了「${phaseName(target.title)}」` : '阶段已标为完成');
  },

  savePhasePlan: async (projectId, milestones, deadline, wrapUp) => {
    const current = get().projects.find((p) => p.id === projectId);
    if (!current) return 0;
    const project = { ...current, milestones, deadline, updatedAt: Date.now() };
    const result = wrapUp ? closePhase(project, get().tasks, wrapUp.milestoneId, wrapUp.moveTo) : null;
    set((s) => ({
      projects: s.projects.map((p) => p.id === projectId ? result?.project ?? project : p),
      tasks: result?.tasks ?? s.tasks,
    }));
    await get().persist();
    return result?.moved ?? 0;
  },

  setProjectStatus: async (id, status, reason, patch = {}) => {
    const proj = get().projects.find((p) => p.id === id);
    if (!proj) return false;
    if (status === 'blocked' && !reason?.trim()) return false;
    if (status === 'done' && proj.status !== 'done') {
      const open = get().tasks.filter((t) => t.projectId === id && !t.done && countsForProgress(t)).length;
      const ok = await get().requestConfirm({
        title: `把「${proj.title}」标为已完成？`,
        message:
          `完成日期记为今天。它会离开首页的项目轨道，收进项目列表的「已归档」，统计与周报里的历史记录都保留。` +
          (open > 0 ? `还有 ${open} 个没勾掉的任务，会原样留在归档项目里。` : '') +
          '之后随时可以在「已归档」里重新启用。' +
          (patch.title ? `项目名称会一并改为「${patch.title}」。` : '') +
          (Object.keys(patch).some((key) => key !== 'title' && key !== 'pinned') ? '本次请求的其他项目字段也会一并保存。' : ''),
        confirmLabel: '标为已完成',
      });
      if (!ok) return false;
    }
    const now = Date.now();
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === id
          ? {
              ...p,
              ...patch,
              status,
              blockedReason: status === 'blocked' ? reason!.trim() : '',
              pinned: status === 'done' ? false : patch.pinned ?? p.pinned,
              completedAt: status === 'done' ? (p.status === 'done' ? p.completedAt : now) : null,
              updatedAt: now,
            }
          : p,
      ),
    }));
    await get().persist();
    if (status === 'done' && proj.status !== 'done') get().showToast(`「${proj.title}」已完成，收进了「已归档」`);
    if (proj.status === 'done' && status !== 'done') get().showToast(`已重新启用「${proj.title}」`);
    return true;
  },

  moveProject: async (activeId, overId) => {
    const list = [...get().projects];
    const from = list.findIndex((p) => p.id === activeId);
    const to = list.findIndex((p) => p.id === overId);
    if (from < 0 || to < 0 || from === to) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    set({ projects: list });
    await get().persist();
  },

  deleteProject: async (id) => {
    const proj = get().projects.find((p) => p.id === id);
    if (!proj) return false;
    const ok = await get().requestConfirm({
      title: `删除项目「${proj.title}」？`,
      message: '阶段、交付物、本地路径与链接会一并删除；关联任务保留为「无项目」状态。此操作无法撤销。',
      confirmLabel: '删除项目',
      danger: true,
    });
    if (!ok) return false;
    set((s) => {
      const remaining = s.projects.filter((p) => p.id !== id);
      const statusBar = s.settings.statusBar;
      return {
        projects: remaining,
        tasks: s.tasks.map((t) =>
          t.projectId === id ? { ...t, projectId: null, milestoneId: null, deliverableId: null } : t,
        ),
        // 笔记保留，但不再挂在已删除的项目上；关联的阶段 / 任务 / 交付物都属于这个项目，一并清掉
        notes: s.notes.map((n) => (n.projectId === id ? { ...n, projectId: null, refs: [] } : n)),
        settings:
          statusBar.pinnedDdlProjectId === id
            ? { ...s.settings, statusBar: { ...statusBar, pinnedDdlProjectId: null } }
            : s.settings,
        selectedProjectId: s.selectedProjectId === id ? (remaining[0]?.id ?? null) : s.selectedProjectId,
      };
    });
    await get().persist();
    return true;
  },

  addMilestone: async (projectId, title, date, startDate, summary = '') => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const msStart = startDate || shiftIso(date, -7);
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              milestones: sortPhases([
                ...p.milestones,
                { id: uid('ms'), title: trimmed, startDate: msStart, date, done: false, summary },
              ]),
              updatedAt: Date.now(),
            }
          : p,
      ),
    }));
    await get().persist();
  },

  updateMilestone: async (projectId, milestoneId, patch) => {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              milestones: sortPhases(p.milestones.map((m) => (m.id === milestoneId ? { ...m, ...patch } : m))),
              updatedAt: Date.now(),
            }
          : p,
      ),
    }));
    await get().persist();
  },

  toggleMilestone: async (projectId, milestoneId) => {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              milestones: p.milestones.map((m) =>
                m.id === milestoneId ? { ...m, done: !m.done } : m,
              ),
              updatedAt: Date.now(),
            }
          : p,
      ),
    }));
    await get().persist();
  },

  deleteMilestone: async (projectId, milestoneId) => {
    const ms = get().projects.find((p) => p.id === projectId)?.milestones.find((m) => m.id === milestoneId);
    if (!ms) return false;
    const ok = await get().requestConfirm({
      title: `删除阶段「${ms.title}」？`,
      message: '阶段总结会一并删除；该阶段下的任务与交付物保留，但不再归属任何阶段。',
      confirmLabel: '删除阶段',
      danger: true,
    });
    if (!ok) return false;
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              milestones: p.milestones.filter((m) => m.id !== milestoneId),
              deliverables: p.deliverables.map((d) =>
                d.milestoneId === milestoneId ? { ...d, milestoneId: null } : d,
              ),
              updatedAt: Date.now(),
            }
          : p,
      ),
      tasks: s.tasks.map((t) => (t.milestoneId === milestoneId ? { ...t, milestoneId: null } : t)),
    }));
    await get().persist();
    return true;
  },

  addDeliverable: async (projectId, input) => {
    const trimmed = input.title.trim();
    if (!trimmed) return;
    const now = Date.now();
    const item: Deliverable = {
      id: uid('del'),
      milestoneId: input.milestoneId ?? null,
      title: trimmed,
      status: input.status ?? 'not_started',
      targetDate: input.targetDate ?? null,
      outcomeNote: input.outcomeNote?.trim() ?? '',
      linkUrl: input.linkUrl?.trim() ?? '',
      localPath: input.localPath?.trim() ?? '',
      updatedAt: now,
    };
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? { ...p, deliverables: [...p.deliverables, item], updatedAt: now }
          : p,
      ),
    }));
    await get().persist();
    get().showToast(`已添加交付物「${trimmed}」`);
  },

  updateDeliverable: async (projectId, deliverableId, patch) => {
    const now = Date.now();
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              deliverables: p.deliverables.map((d) =>
                d.id === deliverableId ? { ...d, ...patch, updatedAt: now } : d,
              ),
              updatedAt: now,
            }
          : p,
      ),
    }));
    await get().persist();
  },

  cycleDeliverableStatus: async (projectId, deliverableId) => {
    const proj = get().projects.find((p) => p.id === projectId);
    const del = proj?.deliverables.find((d) => d.id === deliverableId);
    if (!del) return;
    const nextIdx = (DELIVERABLE_CYCLE.indexOf(del.status) + 1) % DELIVERABLE_CYCLE.length;
    await get().updateDeliverable(projectId, deliverableId, { status: DELIVERABLE_CYCLE[nextIdx] });
  },

  deleteDeliverable: async (projectId, deliverableId) => {
    const del = get().projects.find((p) => p.id === projectId)?.deliverables.find((d) => d.id === deliverableId);
    if (!del) return false;
    const ok = await get().requestConfirm({
      title: `删除交付物「${del.title}」？`,
      message: '验收状态与成果说明会一并删除；关联任务保留。',
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return false;
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              deliverables: p.deliverables.filter((d) => d.id !== deliverableId),
              updatedAt: Date.now(),
            }
          : p,
      ),
      tasks: s.tasks.map((t) =>
        t.deliverableId === deliverableId ? { ...t, deliverableId: null } : t,
      ),
    }));
    await get().persist();
    return true;
  },

  addProjectLink: async (projectId, link) => {
    if (!link.url.trim()) return;
    const item: ProjectLink = {
      id: uid('lnk'),
      label: link.label.trim() || link.url.trim(),
      url: link.url.trim(),
      kind: link.kind,
    };
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId ? { ...p, links: [...p.links, item], updatedAt: Date.now() } : p,
      ),
    }));
    await get().persist();
    get().showToast('已添加外部链接');
  },

  removeProjectLink: async (projectId, linkId) => {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? { ...p, links: p.links.filter((l) => l.id !== linkId), updatedAt: Date.now() }
          : p,
      ),
    }));
    await get().persist();
  },

  addLocalResource: async (projectId, res) => {
    if (!res.path.trim()) return;
    const item: LocalResource = {
      id: uid('lp'),
      label: res.label.trim() || res.path.split('/').pop() || '本地目录',
      path: res.path.trim(),
      kind: res.kind,
    };
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? { ...p, localPaths: [...p.localPaths, item], updatedAt: Date.now() }
          : p,
      ),
    }));
    await get().persist();
    get().showToast('已绑定本地路径');
  },

  removeLocalResource: async (projectId, resId) => {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projectId
          ? { ...p, localPaths: p.localPaths.filter((l) => l.id !== resId), updatedAt: Date.now() }
          : p,
      ),
    }));
    await get().persist();
  },

  startFocus: async (taskId, mode, customMinutes) => {
    const { settings, timer } = get();
    const minutes = customMinutes ?? settings.pomodoroMinutes;
    // 上一轮先要记进待确认文件；记不进去时计时不变，提示后可以再试
    const res = await timerService().start(taskId, mode ?? timer.mode, minutes * 60).catch((err: unknown) => {
      get().showToast(`开始专注失败：${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (!res) return;
    set({ timer: res.state });
    get().syncTrayAndBadge();
    if (res.previous) await recordFocus(res.previous, '已保存上一轮');
  },

  toggleFocusRunning: async () => {
    const { timer, tasks } = get();
    if (!timerIsActive(timer)) {
      await get().startFocus(timer.taskId ?? defaultFocusTaskId(tasks, get().projects), timer.mode);
      return;
    }
    set({ timer: await timerService().toggle() });
    get().syncTrayAndBadge();
  },

  setFocusRunning: async (running) => {
    const next = await timerService().setRunning(running);
    set((s) => next.revision >= s.timer.revision ? { timer: next } : s);
    get().syncTrayAndBadge();
  },

  setPomodoroMinutes: async (minutes) => {
    const clamped = Math.max(5, Math.min(120, Math.round(minutes)));
    set((s) => ({ settings: { ...s.settings, pomodoroMinutes: clamped } }));
    void get().persist();
    // 空闲时立刻同步到计时器，让首页显示的倒计时跟着变
    const { timer } = get();
    if (!timerIsActive(timer) && timer.mode === 'pomodoro') {
      set({ timer: await timerService().configure(timer.taskId, 'pomodoro', clamped * 60) });
    }
  },

  setTimerMode: async (mode) => {
    const { timer, settings } = get();
    if (timer.mode === mode) return;
    if (timerIsActive(timer)) {
      get().showToast('本轮专注进行中，结束后再切换模式');
      return;
    }
    set({ timer: await timerService().configure(timer.taskId, mode, settings.pomodoroMinutes * 60) });
  },

  setFocusTarget: async (taskId) => {
    const { timer, settings } = get();
    if (timer.taskId === taskId) return;
    if (timerIsActive(timer)) {
      await get().startFocus(taskId, timer.mode);
      return;
    }
    set({ timer: await timerService().configure(taskId, timer.mode, settings.pomodoroMinutes * 60) });
    get().syncTrayAndBadge();
  },

  logDistraction: async (reason) => {
    set({ timer: await timerService().logDistraction(reason) });
    get().showToast(`已记录分心：${reason}`);
  },

  finishFocusSession: async (markTaskDone = false) => {
    let done: CompletedFocus | null;
    try {
      done = await timerService().finish();
    } catch (err) {
      get().showToast(`结束这一轮失败：${err instanceof Error ? err.message : String(err)}，计时还在继续，可以再试一次`);
      return;
    }
    const taskId = done?.taskId;
    set({ timer: await timerService().get() });
    const recorded = done ? await recordFocus(done, markTaskDone ? undefined : '已记录本轮专注') : false;
    if (markTaskDone && taskId) {
      const target = get().tasks.find((t) => t.id === taskId);
      if (target && !target.done) {
        const { tasks, newlyDone } = applyTaskPatch(get().tasks, taskId, { done: true });
        set((s) => ({ tasks, sandBurstTick: newlyDone ? s.sandBurstTick + 1 : s.sandBurstTick,
      celebrateTick: newlyDone ? s.celebrateTick + 1 : s.celebrateTick }));
        await get().persist();
        get().showToast(recorded ? `任务已完成，本轮 ${Math.round((done?.elapsedSeconds ?? 0) / 60)} 分钟已计入` : '任务已完成');
      }
    }
    get().syncTrayAndBadge();
  },

  resetFocusTimer: async () => {
    set({ timer: await timerService().reset() });
    get().syncTrayAndBadge();
  },

  upsertDailyReview: async (date, patch) => {
    const now = Date.now();
    set((s) => {
      const existing = s.dailyReviews.find((r) => r.date === date);
      if (existing) {
        return {
          dailyReviews: s.dailyReviews.map((r) =>
            r.date === date ? { ...r, ...patch, updatedAt: now } : r,
          ),
        };
      }
      return {
        dailyReviews: [
          {
            date,
            winNote: patch.winNote ?? '',
            blockerNote: patch.blockerNote ?? '',
            nextStepNote: patch.nextStepNote ?? '',
            mood: patch.mood ?? 4,
            updatedAt: now,
          },
          ...s.dailyReviews,
        ],
      };
    });
    await get().persist();
  },

  addNote: async (template, init = {}) => {
    const projectId = init.projectId ?? null;
    const now = Date.now();
    const templates: Record<NoteTemplate, { title: string; content: string }> = {
      quick: { title: '未命名随手记', content: '' },
      meeting: {
        title: `会议纪要 · ${todayIso()}`,
        content: '## 议题\n- \n\n## 关键结论\n- \n\n## 下一步行动\n- [ ] ',
      },
      experiment: {
        title: `实验记录 · ${todayIso()}`,
        content: '## 实验设置\n- 数据集：\n- 硬件：\n\n## 关键指标\n| 方案 | 指标 | 耗时 |\n| --- | --- | --- |\n| 基线 | | |\n\n## 结论\n',
      },
      literature: {
        title: '新文献摘录',
        content: '### 核心贡献\n- \n\n### 方法与启发\n- \n\n### 局限与思考\n- ',
      },
    };
    const preset = templates[template];
    const note: NoteItem = {
      id: uid('note'),
      title: init.title ?? preset.title,
      content: init.content ?? preset.content,
      projectId,
      template,
      refs: init.refs ?? [],
      literature:
        template === 'literature'
          ? { authors: '', year: new Date().getFullYear(), doi: '', url: '', readingStatus: 'unread' }
          : null,
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({ notes: [note, ...s.notes] }));
    await get().persist();
    return note;
  },

  updateNote: async (id, patch) => {
    set((s) => ({
      notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n)),
    }));
    await get().persist();
  },

  deleteNote: async (id) => {
    const note = get().notes.find((n) => n.id === id);
    if (!note) return false;
    const ok = await get().requestConfirm({
      title: `删除笔记「${note.title || '未命名'}」？`,
      message: '此操作无法撤销。',
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return false;
    set((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
    await get().persist();
    return true;
  },

  updateSettings: async (patch) => {
    set((s) => ({ settings: { ...s.settings, ...patch } }));
    await get().persist();
  },

  configureAgentAccess: async (enabled, restore = false) => {
    if (get().agentAccessBusy && !restore) return;
    if (enabled && !get().agentBridgeReady) {
      const current = get().agentAccess;
      set({ agentAccess: {
        enabled: current?.enabled ?? get().settings.agentApiEnabled,
        info: null,
        error: '主窗口未能监听 Agent 请求，请重新打开流沙',
      } });
      return;
    }
    set({ agentAccessBusy: true });
    try {
      const agentAccess = await desktopBridge.setAgentAccess(enabled, restore);
      const changed = get().settings.agentApiEnabled !== agentAccess.enabled;
      set((s) => ({ agentAccess, settings: { ...s.settings, agentApiEnabled: agentAccess.enabled } }));
      if (changed) await get().persist();
    } catch (err) {
      const current = get().agentAccess;
      set({ agentAccess: {
        enabled: current?.enabled ?? false,
        info: current?.info ?? null,
        error: err instanceof Error ? err.message : String(err),
      } });
    } finally {
      set({ agentAccessBusy: false });
    }
  },

  updateStatusBar: async (patch) => {
    set((s) => ({
      settings: {
        ...s.settings,
        statusBar: { ...s.settings.statusBar, ...patch },
      },
    }));
    await get().persist();
  },

  // 实际播放由主窗口根据「计时中 + soundMode」统一驱动（见 App.tsx），这里只改设置
  setSoundMode: async (mode) => {
    await commitOp({ kind: 'sound', mode });
  },

  toggleSound: async () => {
    const { soundMode, preferredSound } = get().settings;
    await get().setSoundMode(soundMode === 'off' ? preferredSound : 'off');
  },

  importSnapshot: async (data) => {
    if (!data || typeof data !== 'object') {
      return { ok: false, error: '文件内容不是合法的 JSON 对象' };
    }
    const raw = data as Partial<SandglassSnapshot>;
    if (!Array.isArray(raw.projects) || !Array.isArray(raw.tasks)) {
      return { ok: false, error: '缺少 projects 或 tasks 字段' };
    }
    // 覆盖前先给当前数据存一份，恢复错了还能找回；存不下就不导入
    const { backupError, saveError } = await overwriteWithBackup('import', () => {
      const normalized = normalizeSnapshot({
        projects: raw.projects,
        tasks: raw.tasks,
        focusSessions: Array.isArray(raw.focusSessions) ? raw.focusSessions : [],
        dailyReviews: Array.isArray(raw.dailyReviews) ? raw.dailyReviews : [],
        notes: Array.isArray(raw.notes) ? raw.notes : [],
        settings: { ...(raw.settings ?? {}), onboarded: true, agentApiEnabled: get().settings.agentApiEnabled },
      });
      set({ ...normalized, selectedProjectId: normalized.projects[0]?.id ?? null });
    });
    const error = backupError ?? saveError;
    return error ? { ok: false, error } : { ok: true };
  },

  resetDemoData: async () => {
    const ok = await get().requestConfirm({
      title: '用演示数据替换当前全部数据？',
      message: backupService.available()
        ? '现有项目、任务、专注记录、笔记与复盘都会被覆盖。替换前会自动存一份备份，可在「设置 › 自动备份」找回。'
        : '现有项目、任务、专注记录、笔记与复盘都会被覆盖。建议先在上方「导出备份」。',
      confirmLabel: '替换为演示数据',
      danger: true,
    });
    if (!ok) return false;
    const { backupError, saveError } = await overwriteWithBackup('reset', () => {
      const seed = createSeedSnapshot();
      // 只替换数据，保留用户自己的主题、状态栏与专注设置
      set({
        ...seed,
        settings: { ...get().settings, statusBar: { ...get().settings.statusBar, pinnedDdlProjectId: null } },
        selectedProjectId: seed.projects[0]?.id ?? null,
      });
    });
    if (backupError) {
      get().showToast(`没有换成演示数据：${backupError}`);
      return false;
    }
    get().showToast(saveError ? `已换成演示数据，但${saveError}` : '已重置为多项目演示数据');
    return !saveError;
  },

  completeOnboarding: async ({ startFresh }) => {
    set((s) => ({
      settings: {
        ...s.settings,
        onboarded: true,
        statusBar: startFresh ? { ...s.settings.statusBar, pinnedDdlProjectId: null } : s.settings.statusBar,
      },
      ...(startFresh
        ? { projects: [], tasks: [], focusSessions: [], dailyReviews: [], notes: [], selectedProjectId: null }
        : {}),
    }));
    const saveError = await saveNow();
    if (saveError) get().showToast(saveError);
    get().syncTrayAndBadge();
  },

  clearAllData: async () => {
    const ok = await get().requestConfirm({
      title: '清空全部本地数据？',
      message: backupService.available()
        ? '所有项目、任务、专注记录、笔记与复盘将被删除，设置保留。清空前会自动存一份备份，可在「设置 › 自动备份」找回。'
        : '所有项目、任务、专注记录、笔记与复盘将被永久删除，设置保留。此操作无法撤销。',
      confirmLabel: '清空',
      danger: true,
    });
    if (!ok) return false;
    const { backupError, saveError } = await overwriteWithBackup('clear', () => {
      set({
        projects: [],
        tasks: [],
        focusSessions: [],
        dailyReviews: [],
        notes: [],
        selectedProjectId: null,
      });
    });
    if (backupError) {
      get().showToast(`没有清空：${backupError}`);
      return false;
    }
    get().showToast(saveError ? `已清空，但${saveError}` : '已清空本地数据');
    return !saveError;
  },

  syncTrayAndBadge: () => {
    const { settings, timer, tasks, projects, focusSessions } = get();
    const todayStats = computeTodayStats(tasks, projects, focusSessions, settings.dailyGoalHours, new Date(), timer);
    void timerService()
      .setTrayContext(buildStatusBarContext(settings, timer, todayStats, projects, tasks))
      .catch(() => {});
    // 和侧栏首页角标同一口径：今天要做 + 没做完的临时待办（已归档项目不算）
    void desktopBridge.setBadgeCount(todayTodoCount(tasks, projects, todayIso()));
  },
}));

/**
 * 菜单栏也会调用的写操作走这里（F9）：主窗口直接套用，照常防抖保存；
 * 菜单栏先把操作追加进队列，再在本地套用，然后通知主窗口补写。追加失败时提示，界面不变，返回 null。
 */
async function commitOp(body: WindowOpBody): Promise<{ newlyDone: boolean } | null> {
  const store = useSandglassStore;
  const op: WindowOp = { ...body, id: uid('op'), at: Date.now() };
  const popover = isPopoverWriter();
  if (popover) {
    try {
      await sandglassRepository.appendOp(op);
    } catch (err) {
      store.getState().showToast(`没记上：${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    // 让进行中的读取作废，免得读到的旧数据盖掉刚套用的操作
    saveRevision += 1;
  }
  const { tasks, focusSessions, settings, newlyDone } = applyWindowOp(store.getState(), op);
  if (!popover && op.kind === 'focus.record') pendingFocusConfirms.add(op.sessionId);
  store.setState({ tasks, focusSessions, settings });
  if (popover) void desktopBridge.emitStateSync('popover');
  else await store.getState().persist();
  return { newlyDone };
}

async function drainPendingOps(): Promise<void> {
  const store = useSandglassStore;
  if (store.getState().phase !== 'ready') return;
  let ops: WindowOp[];
  try {
    ops = await sandglassRepository.readOps();
  } catch (err) {
    throw new Error(`读取菜单栏的操作失败：${err instanceof Error ? err.message : String(err)}`);
  }
  if (ops.length === 0) return;
  // 上次保存失败时，内存已含这些操作；只重试保存，避免撤销后续修改。
  const fresh = ops.filter((op) => !pendingAcks.has(op.id));
  if (fresh.length) {
    const { projects, tasks, focusSessions, settings } = store.getState();
    const next = replayWindowOps({ projects, tasks, focusSessions, settings }, fresh);
    store.setState({ tasks: next.tasks, focusSessions: next.focusSessions, settings: next.settings });
    for (const op of fresh) {
      pendingAcks.add(op.id);
      if (op.kind === 'focus.record') pendingFocusConfirms.add(op.sessionId);
    }
  }
  await store.getState().persist();
  await store.getState().flushPersist(true);
}

/** 读队列划定备份边界。之后新增的操作，在覆盖完成后才补写到新快照。 */
function overwriteWithBackup(reason: SafetyReason, replace: () => void) {
  return withOutbox(async () => {
    try {
      await drainPendingOps();
      const snapshot = extractSnapshot(useSandglassStore.getState());
      await backupService.safety(reason, snapshot);
      // 主窗口的编辑不走菜单栏队列。备份写盘期间有编辑时，保留它并取消覆盖。
      const current = useSandglassStore.getState();
      const fields = Object.keys(snapshot) as (keyof SandglassSnapshot)[];
      if (fields.some((key) => current[key] !== snapshot[key])) {
        return { backupError: '备份期间数据有更新，已保留最新改动，请重试。' };
      }
    } catch (err) {
      return { backupError: `没能先备份当前数据（${err instanceof Error ? err.message : String(err)}），已取消覆盖` };
    }
    replace();
    return { saveError: await saveNow() };
  });
}

/** 覆盖性操作的最后一步立即保存（R3）：失败时返回说明，调用方不再提示成功 */
async function saveNow(): Promise<string | null> {
  const { persist, flushPersist } = useSandglassStore.getState();
  try {
    await persist();
    await flushPersist(true);
    return null;
  } catch (err) {
    return `${err instanceof Error ? err.message : String(err)}，改动还在当前窗口，没有存进数据库`;
  }
}

/** 收到其他窗口的同步（F9）：主窗口补写菜单栏排队的操作；菜单栏重新读取 */
export function onWindowSync(source: WindowLabel | null): void {
  if (source === currentWindowLabel()) return;
  const { drainOutbox, hydrate } = useSandglassStore.getState();
  void (isPopoverWriter() ? hydrate() : drainOutbox());
}

/**
 * 把一轮结束的专注写入记录。不足 1 分钟不计入（避免 0 秒结束写出虚假的 1 分钟）。
 * 返回是否计入（菜单栏追加失败时另有提示）。
 */
async function recordFocus(done: CompletedFocus, verb?: string): Promise<boolean> {
  const store = useSandglassStore;
  if (done.elapsedSeconds < 60) {
    if (verb) store.getState().showToast('本轮不足 1 分钟，未计入统计');
    await confirmFocus([done.id]);
    return false;
  }
  // 桌面端已有待确认文件，首次加载结束后再补记，避免用空状态覆盖尚未读完的快照。
  if (store.getState().phase !== 'ready' && !isPopoverWriter() && desktopBridge.isDesktop()) return false;
  const committed = await commitOp({ kind: 'focus.record', sessionId: done.id, focus: done });
  if (!committed) return false;
  const minutes = Math.round(done.elapsedSeconds / 60);
  store.setState((s) => ({ sandBurstTick: s.sandBurstTick + 1 }));
  if (verb) store.getState().showToast(`${verb} ${minutes} 分钟`);
  if (isPopoverWriter()) await confirmFocus([done.id]);
  return true;
}

async function confirmFocus(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await timerService().confirm(ids);
    ids.forEach((id) => pendingFocusConfirms.delete(id));
  } catch (err) {
    useSandglassStore.getState().showToast(`确认专注记录失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function restorePomodoroTarget(): Promise<void> {
  const store = useSandglassStore;
  const svc = timerService();
  try {
    const timer = await svc.get();
    const targetSeconds = store.getState().settings.pomodoroMinutes * 60;
    if (timerIsActive(timer) || timer.mode !== 'pomodoro' || timer.targetSeconds === targetSeconds) return;
    const next = await svc.configure(timer.taskId, 'pomodoro', targetSeconds);
    store.setState((s) => next.revision >= s.timer.revision ? { timer: next } : s);
  } catch (err) {
    console.warn('启动时同步番茄钟时长失败', err);
  }
}

async function recoverFocus(saved: FocusSession[]): Promise<void> {
  const store = useSandglassStore;
  let rounds: CompletedFocus[];
  try {
    rounds = await timerService().unconfirmed();
  } catch (err) {
    store.getState().showToast(`读取待确认的专注记录失败：${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (rounds.length === 0) return;
  // 只有读到的快照能证明已落盘；读取待确认文件期间，内存里也可能刚刚结束一轮。
  const savedIds = new Set(saved.map((s) => s.id));
  await confirmFocus(rounds.filter((r) => savedIds.has(r.id)).map((r) => r.id));
  let restored = 0;
  for (const round of rounds) {
    if (savedIds.has(round.id) || store.getState().focusSessions.some((s) => s.id === round.id)) continue;
    if (await recordFocus(round)) restored += 1;
  }
  if (restored) store.getState().showToast(`补上了 ${restored} 轮上次没存进去的专注`);
}
