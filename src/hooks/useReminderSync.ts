import { useEffect, useState } from 'react';
import { buildReminderPlan } from '../domain/reminders';
import { loadFiredReminders, reminderService } from '../platform/reminderService';
import { useSandglassStore } from '../store/useSandglassStore';

/**
 * 主窗口专用：数据、提醒设置或日期变化时重算待发提醒并交给 Rust。
 * 弹窗窗口不调用（避免两个窗口互相覆盖）。
 */
export function useReminderSync(active: boolean, today: string) {
  const projects = useSandglassStore((s) => s.projects);
  const dailyReviews = useSandglassStore((s) => s.dailyReviews);
  const dueItems = useSandglassStore((s) => s.dueItems);
  const notificationsEnabled = useSandglassStore((s) => s.settings.notificationsEnabled);
  const reviewReminderEnabled = useSandglassStore((s) => s.settings.reviewReminderEnabled);
  const reviewReminderTime = useSandglassStore((s) => s.settings.reviewReminderTime);
  const deliverableReminderEnabled = useSandglassStore((s) => s.settings.deliverableReminderEnabled);
  const deliverableReminderTime = useSandglassStore((s) => s.settings.deliverableReminderTime);
  const [firedTick, setFiredTick] = useState(0);

  useEffect(() => {
    if (!active) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void reminderService.onFired(() => setFiredTick((n) => n + 1)).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    // 连续编辑时只同步最后一次
    const handle = window.setTimeout(() => {
      const settings = {
        notificationsEnabled,
        reviewReminderEnabled,
        reviewReminderTime,
        deliverableReminderEnabled,
        deliverableReminderTime,
      };
      const plan = buildReminderPlan({ projects, dailyReviews, dueItems, settings }, Date.now(), loadFiredReminders());
      void reminderService.sync(notificationsEnabled, plan).catch(() => {});
    }, 600);
    return () => window.clearTimeout(handle);
  }, [
    active,
    today,
    firedTick,
    projects,
    dailyReviews,
    dueItems,
    notificationsEnabled,
    reviewReminderEnabled,
    reviewReminderTime,
    deliverableReminderEnabled,
    deliverableReminderTime,
  ]);
}
