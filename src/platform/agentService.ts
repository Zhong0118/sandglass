/**
 * 本地 Agent 接口（MCP）的应用内一端。
 *
 * Rust 在 127.0.0.1 上开一个带令牌的小接口，收到请求后发 `agent-request` 事件给主窗口；
 * 这里按方法名读快照或调用 store，再把结果用 `agent_respond` 交回 Rust。
 * 写操作只能走这里：应用把整份数据放在内存里，外部直接改数据库会被下一次保存覆盖。
 */
import { invoke } from '@tauri-apps/api/core';
import {
  AGENT_READ_METHODS,
  AGENT_WRITE_METHODS,
  AgentInputError,
  parseAddTask,
  parseCompleteTask,
  parseLogUnplanned,
  parseWriteReview,
  runAgentRead,
} from '../domain/agentApi';
import type { SandglassSnapshot } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { isTauriRuntime } from '../data/repository';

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

export async function handleAgentRequest(method: string, args: Record<string, unknown>): Promise<unknown> {
  const store = useSandglassStore.getState();
  const snap = snapshot();
  if ((AGENT_READ_METHODS as readonly string[]).includes(method)) return runAgentRead(snap, method, args);
  if (!(AGENT_WRITE_METHODS as readonly string[]).includes(method)) throw new AgentInputError(`未知的操作：${method}`);

  switch (method) {
    case 'add_task': {
      const input = parseAddTask(snap, args);
      const task = await store.addTask(input);
      store.showToast(`本地 Agent 新建了任务「${task.title}」`);
      return { id: task.id, title: task.title, projectId: task.projectId, phaseId: task.milestoneId };
    }
    case 'complete_task': {
      const t = parseCompleteTask(snap, args);
      if (t.done) return { id: t.id, title: t.title, alreadyDone: true };
      await store.toggleTaskDone(t.id);
      return { id: t.id, title: t.title, done: true };
    }
    case 'log_unplanned': {
      const { title, projectId, minutes } = parseLogUnplanned(snap, args);
      await store.logQuickWin(title, projectId, minutes);
      return { title, projectId, minutes };
    }
    case 'write_review': {
      const { date, patch } = parseWriteReview(args);
      await store.upsertDailyReview(date, patch);
      store.showToast(`本地 Agent 更新了 ${date} 的复盘`);
      return { date, ...patch };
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
