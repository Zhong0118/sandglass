import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';
import type { Reminder } from '../domain/reminders';

const FIRED_KEY = 'sandglass.reminders.fired';
/** 已发记录只留最近这么多条（id 带日期，够覆盖几周） */
const FIRED_KEEP = 60;

/** 已经发过的提醒 id（跨重启记住，避免同一天重复补发） */
export function loadFiredReminders(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function rememberFired(id: string) {
  const list = [...loadFiredReminders()].filter((x) => x !== id);
  list.push(id);
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(list.slice(-FIRED_KEEP)));
  } catch {
    // 存不下就算了：最坏是同一天补发一次
  }
}

export const reminderService = {
  /** 整体替换 Rust 侧的待发列表；浏览器预览模式下不做任何事 */
  async sync(enabled: boolean, items: Reminder[]): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('reminders_set', { enabled, items });
  },

  /** Rust 发出一条提醒后记下来；返回取消监听 */
  async onFired(cb: (id: string) => void): Promise<() => void> {
    if (!isTauriRuntime()) return () => {};
    const { listen } = await import('@tauri-apps/api/event');
    return listen<string>('sandglass:reminder-fired', (e) => {
      rememberFired(e.payload);
      cb(e.payload);
    });
  },
};
