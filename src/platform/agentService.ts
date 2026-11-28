/**
 * 本地 Agent 接口（MCP）的应用内一端。
 *
 * Rust 在 127.0.0.1 上开一个带令牌的小接口，收到请求后发 `agent-request` 事件给主窗口；
 * 这里按方法名读快照或调用 store，再把结果用 `agent_respond` 交回 Rust。
 * 写操作只能走这里：应用把整份数据放在内存里，外部直接改数据库会被下一次保存覆盖。
 * 需要用户确认的操作（删除任务、项目标完成）只弹出确认框、立即返回，不等用户点——Rust 那头 15 秒就超时。
 */
import { invoke } from '@tauri-apps/api/core';
import { AgentInputError, runAgentRead } from '../domain/agentApi';
import { AGENT_READ_METHODS, AGENT_WRITE_METHODS } from '../domain/agentTools';
import {
  parseAddDeliverable,
  parseAddPhase,
  parseAddSubtasks,
  parseAddTask,
  parseCompleteTask,
  parseCreateProject,
  parseDeleteTask,
  parseFocus,
  parseLogUnplanned,
  parseUpdateDeliverable,
  parseUpdatePhase,
  parseUpdateProject,
  parseUpdateTask,
  parseWriteNote,
  parseWriteReview,
} from '../domain/agentWrite';
import { phaseName } from '../domain/phase';
import type { SandglassSnapshot } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { isTauriRuntime } from '../data/repository';
import { desktopBridge } from './desktop';
import { timerIsActive } from './timerService';

export interface AgentInfo {
  port: number;
  configPath: string;
}

function snapshot(): SandglassSnapshot {
  const s = useSandglassStore.getState();
  return {
    projects: s.projects,
    tasks: s.tasks,
    focusSessions: s.focusSessions,
    dailyReviews: s.dailyReviews,
    notes: s.notes,
    settings: s.settings,
  };
}

const store = () => useSandglassStore.getState();
const say = (msg: string) => store().showToast(`本地 Agent ${msg}`);

/** 需要用户点确认的操作：把主窗口带到前面，弹出确认，不等结果 */
function askUser(run: () => Promise<boolean>) {
  void desktopBridge.showMainWindow().catch(() => {});
  void run();
}

function phaseResult(projectId: string, milestoneId: string) {
  const p = store().projects.find((x) => x.id === projectId)!;
  const m = p.milestones.find((x) => x.id === milestoneId)!;
  return { id: m.id, title: phaseName(m.title), start: m.startDate, end: m.date, done: m.done, projectDeadline: p.deadline };
}

export async function handleAgentRequest(method: string, args: Record<string, unknown>): Promise<unknown> {
  const snap = snapshot();
  if (AGENT_READ_METHODS.includes(method)) return runAgentRead(snap, method, args, new Date(), { timer: store().timer });
  if (!AGENT_WRITE_METHODS.includes(method)) throw new AgentInputError(`未知的操作：${method}`);

  switch (method) {
    /* ---------- 任务 ---------- */
    case 'add_task': {
      const task = await store().addTask(parseAddTask(snap, args));
      say(`新建了任务「${task.title}」`);
      return { id: task.id, title: task.title, projectId: task.projectId, phaseId: task.milestoneId };
    }
    case 'update_task': {
      const { task, patch } = parseUpdateTask(snap, args);
      await store().updateTask(task.id, patch);
      say(`调整了任务「${task.title}」`);
      const t = store().tasks.find((x) => x.id === task.id)!;
      return { id: t.id, title: t.title, dueDate: t.dueDate, scheduledDate: t.scheduledDate, priority: t.priority, board: t.boardStatus, phaseId: t.milestoneId, deferCount: t.deferCount };
    }
    case 'complete_task': {
      const t = parseCompleteTask(snap, args);
      if (t.done) return { id: t.id, title: t.title, alreadyDone: true };
      await store().toggleTaskDone(t.id);
      return { id: t.id, title: t.title, done: true };
    }
    case 'delete_task': {
      const t = parseDeleteTask(snap, args);
      askUser(() => store().deleteTask(t.id));
      return { id: t.id, title: t.title, pending: true, message: '已在流沙里弹出确认框，用户点「删除」后才会删除。' };
    }
    case 'add_subtasks': {
      const { task, steps, skipped } = parseAddSubtasks(snap, args);
      for (const title of steps) await store().addSubtask(task.id, title);
      if (steps.length) say(`给「${task.title}」加了 ${steps.length} 个子步骤`);
      return { id: task.id, title: task.title, added: steps, skippedDuplicates: skipped };
    }
    case 'log_unplanned': {
      const { title, projectId, minutes } = parseLogUnplanned(snap, args);
      await store().logQuickWin(title, projectId, minutes);
      return { title, projectId, minutes };
    }
    case 'write_review': {
      const { date, patch } = parseWriteReview(args);
      await store().upsertDailyReview(date, patch);
      say(`更新了 ${date} 的复盘`);
      return { date, ...patch };
    }

    /* ---------- 项目 ---------- */
    case 'create_project': {
      const input = parseCreateProject(snap, args);
      const p = await store().addProject(input);
      say(`新建了项目「${p.title}」`);
      return { id: p.id, title: p.title, phases: p.milestones.map((m) => ({ id: m.id, title: phaseName(m.title), start: m.startDate, end: m.date })) };
    }
    case 'update_project': {
      const { project, patch, status, reason, pinned } = parseUpdateProject(snap, args);
      let pending: string | undefined;
      if (status === 'done') {
        askUser(() => store().setProjectStatus(project.id, 'done'));
        pending = '已在流沙里弹出确认框，用户点了才会标为已完成并归档。';
      } else if (status) {
        await store().setProjectStatus(project.id, status, reason);
      }
      if (Object.keys(patch).length) await store().updateProject(project.id, patch);
      if (pinned !== undefined && !(await store().togglePinProject(project.id)))
        throw new AgentInputError('主推最多 3 个，先取消一个再设（其余改动已保存）');
      say(`更新了项目「${project.title}」`);
      const p = store().projects.find((x) => x.id === project.id)!;
      return { id: p.id, title: p.title, status: p.status, blockedReason: p.blockedReason || undefined, pinned: p.pinned, deadline: p.deadline, resumeNote: p.resumeNote || undefined, pending };
    }

    /* ---------- 阶段 ---------- */
    case 'add_phase': {
      const { project, title, start, end, summary } = parseAddPhase(snap, args);
      const before = new Set(project.milestones.map((m) => m.id));
      await store().addMilestone(project.id, title, end, start, summary);
      const added = store().projects.find((x) => x.id === project.id)!.milestones.find((m) => !before.has(m.id))!;
      say(`给「${project.title}」加了阶段「${title}」`);
      return phaseResult(project.id, added.id);
    }
    case 'update_phase': {
      const { project, phase, patch, end, shiftLater, extendDeadline, done, moveTo } = parseUpdatePhase(snap, args);
      if (Object.keys(patch).length) await store().updateMilestone(project.id, phase.id, patch);
      if (end) await store().reschedulePhase(project.id, phase.id, end, { cascade: shiftLater, extendDeadline });
      let moved = 0;
      if (done === true) {
        moved = store().tasks.filter((t) => t.projectId === project.id && t.milestoneId === phase.id && !t.done).length;
        await store().finishPhase(project.id, phase.id, moveTo);
        if (!moveTo) moved = 0;
      } else if (done === false) {
        await store().updateMilestone(project.id, phase.id, { done: false });
      }
      say(`调整了阶段「${phaseName(phase.title)}」`);
      const after = store().projects.find((x) => x.id === project.id)!;
      return {
        ...phaseResult(project.id, phase.id),
        movedTasks: done === true ? moved : undefined,
        phases: after.milestones.map((m) => ({ id: m.id, title: phaseName(m.title), start: m.startDate, end: m.date, done: m.done })),
      };
    }

    /* ---------- 交付物 ---------- */
    case 'add_deliverable': {
      const { project, input } = parseAddDeliverable(snap, args);
      const before = new Set(project.deliverables.map((d) => d.id));
      await store().addDeliverable(project.id, input);
      const d = store().projects.find((x) => x.id === project.id)!.deliverables.find((x) => !before.has(x.id))!;
      say(`给「${project.title}」加了交付物「${d.title}」`);
      return { id: d.id, title: d.title, status: d.status, targetDate: d.targetDate, phaseId: d.milestoneId };
    }
    case 'update_deliverable': {
      const { project, deliverable, patch } = parseUpdateDeliverable(snap, args);
      await store().updateDeliverable(project.id, deliverable.id, patch);
      say(`更新了交付物「${deliverable.title}」`);
      const d = store().projects.find((x) => x.id === project.id)!.deliverables.find((x) => x.id === deliverable.id)!;
      return { id: d.id, title: d.title, status: d.status, targetDate: d.targetDate, phaseId: d.milestoneId, outcomeNote: d.outcomeNote || undefined };
    }

    /* ---------- 笔记 ---------- */
    case 'write_note': {
      const w = parseWriteNote(snap, args);
      if (w.kind === 'append') {
        const content = w.content ? `${w.note.content.replace(/\s+$/, '')}${w.note.content.trim() ? '\n\n' : ''}${w.content}` : w.note.content;
        await store().updateNote(w.note.id, { content, ...(w.title ? { title: w.title } : {}) });
        say(`往笔记「${w.title ?? w.note.title}」里写了内容`);
        return { id: w.note.id, title: w.title ?? w.note.title, appended: !!w.content };
      }
      const note = await store().addNote(w.template, { projectId: w.projectId, refs: w.refs, title: w.title });
      await store().updateNote(note.id, { content: w.content });
      say(`新建了笔记「${w.title}」`);
      return { id: note.id, title: w.title, projectId: w.projectId };
    }

    /* ---------- 专注 ---------- */
    case 'focus': {
      const f = parseFocus(snap, args);
      const timer = store().timer;
      if (f.action === 'start') {
        await store().startFocus(f.taskId, f.minutes ? 'pomodoro' : undefined, f.minutes);
      } else if (f.action === 'pause' || f.action === 'resume') {
        if (!timerIsActive(timer)) throw new AgentInputError('现在没有在计时');
        if ((f.action === 'pause') === timer.running) await store().toggleFocusRunning();
      } else {
        if (!timerIsActive(timer)) throw new AgentInputError('现在没有在计时');
        await store().finishFocusSession(f.markDone);
      }
      const t = store().timer;
      return { action: f.action, state: t.running ? 'running' : timerIsActive(t) ? 'paused' : 'idle', taskId: t.taskId };
    }
  }
  return null;
}

/** 主窗口启动后挂上监听；返回取消函数 */
export async function attachAgentBridge(): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<{ id: number; body: string }>('agent-request', async (event) => {
    const { id, body } = event.payload;
    let reply: { ok: boolean; data?: unknown; error?: string };
    try {
      const req = JSON.parse(body) as { method?: unknown; args?: unknown };
      if (typeof req.method !== 'string') throw new AgentInputError('缺少 method');
      const args = req.args && typeof req.args === 'object' ? (req.args as Record<string, unknown>) : {};
      reply = { ok: true, data: await handleAgentRequest(req.method, args) };
    } catch (err) {
      reply = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    await invoke('agent_respond', { id, body: JSON.stringify(reply) }).catch(() => {});
  });
  return () => unlisten();
}

/** 打开 / 关闭接口；打开时返回端口与连接信息文件的位置 */
export async function setAgentApi(enabled: boolean): Promise<AgentInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AgentInfo | null>('agent_api_set', { enabled });
}

export interface AgentClientInfo {
  id: 'claude-code' | 'codex' | 'opencode' | 'gemini' | 'claude-desktop' | 'cursor';
  name: string;
  installed: boolean;
  configPath: string;
  registered: boolean;
  stale: boolean;
  localOnly: string[];
}
export interface AgentEnv {
  node: { path: string | null; version: string | null; ok: boolean };
  bridgePath: string;
  clients: AgentClientInfo[];
}
export interface AgentSelfTest {
  ok: boolean;
  toolCount: number;
  todoCount: number | null;
  millis: number;
  error: string | null;
}

/** 检测本机：Node、装了哪些助手、有没有接入流沙（只读它们的配置） */
export async function checkAgentEnv(): Promise<AgentEnv | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AgentEnv>('agent_env_check');
}

/** 真的启动一次 MCP 桥，走一遍 initialize → tools/list → get_today */
export async function selfTestAgent(node: string): Promise<AgentSelfTest | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AgentSelfTest>('agent_selftest', { node });
}
