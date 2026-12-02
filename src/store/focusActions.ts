import { pickFocusTask } from '../domain/projectStatus';
import { applyTaskPatch } from '../domain/taskPatch';
import type { CompletedFocus, Project, Task, TimerSnapshot } from '../domain/types';
import { timerIsActive, timerService } from '../platform/timerService';
import type { FocusActions, GetStore, SetStore } from './types';
import type { Persistence } from './persistence';

function defaultFocusTaskId(tasks: Task[], projects: Project[]): string | null {
  return pickFocusTask(tasks, projects)?.id ?? null;
}

export function createFocusActions(set: SetStore, get: GetStore, recordFocus: Persistence['recordFocus']): FocusActions {
  return {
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
  };
}
