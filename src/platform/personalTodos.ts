import { emitTo, listen } from '@tauri-apps/api/event';
import type { PersonalTodoAction } from '../domain/types';
import { uid, useSandglassStore } from '../store/useSandglassStore';

const REQUEST = 'sandglass:personal-todo-request';
const REPLY = 'sandglass:personal-todo-reply';

/** 主窗口写入整份快照，小窗只发操作并读回保存结果。 */
export function listenPersonalTodoActions() {
  return listen<{ id: string; action: PersonalTodoAction }>(REQUEST, async ({ payload }) => {
    const store = useSandglassStore.getState();
    let error: string | undefined;
    try {
      await store.applyPersonalTodoAction(payload.action);
      await store.flushPersist(true);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    await emitTo('todo', REPLY, { id: payload.id, error }).catch(() => {});
  });
}

export async function savePersonalTodoAction(action: PersonalTodoAction): Promise<void> {
  const id = uid('todo-request');
  let reply: (error?: string) => void = () => {};
  const result = new Promise<string | undefined>((resolve) => { reply = resolve; });
  const off = await listen<{ id: string; error?: string }>(REPLY, ({ payload }) => {
    if (payload.id === id) reply(payload.error);
  });
  const timeout = window.setTimeout(() => reply('工作台暂未响应，请检查待办后再试'), 8_000);
  try {
    await emitTo('main', REQUEST, { id, action });
    const error = await result;
    if (error) throw new Error(error);
  } finally {
    window.clearTimeout(timeout);
    off();
  }
}
