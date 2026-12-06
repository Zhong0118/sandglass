import { pickFocusTask } from '../domain/projectStatus';
import { switchWorkProject } from './projectHandoff';
import type { CompletedFocus, Project, Task, TimerSnapshot } from '../domain/types';
import { timerIsActive, timerService } from '../platform/timerService';
import type { FocusActions, GetStore, SetStore } from './types';
import type { Persistence } from './persistence';

/** 运行中和结束反馈中的计时器都可能带着上一轮的 ID。界面与快捷键共用下一次开始的目标。 */
export function focusTarget(tasks: Task[], projects: Project[], timer: TimerSnapshot, feedback: CompletedFocus | null) {
  if (timerIsActive(timer)) return tasks.find(t => t.id === timer.taskId) ?? null;
  if (feedback && !feedback.taskId) return null;
  const previousId = feedback ? feedback.taskId : timer.taskId;
  const previous = tasks.find(t => t.id === previousId);
  // 明确手选的等待任务，以及刚结束但尚未完成的任务，都可以接着计时。
  if (previous && (timer.targetSelected || (!previous.done && !projects.some(p => p.id === previous.projectId && p.status === 'done')))) {
    return pickFocusTask(tasks, projects, previous.id, !!feedback || timer.targetSelected);
  }
  return pickFocusTask(tasks, projects);
}

export function createFocusActions(set: SetStore, get: GetStore, recordFocus: Persistence['recordFocus']): FocusActions {
  // 主窗口和菜单栏都从计时器的同一次状态变更识别项目切换。
  function applyTimer(timer: TimerSnapshot, watchSwitch = true) {
    const s = get();
    if (timer.revision < s.timer.revision) return;
    const changed = timer.taskId !== s.timer.taskId;
    const started = timer.startedAt !== null && timer.startedAt !== s.timer.startedAt;
    let work = {};
    if (watchSwitch && (changed || started) && (timerIsActive(timer) || timer.targetSelected)) {
      const prev = s.tasks.find(t => t.id === s.timer.taskId);
      const from = (timerIsActive(s.timer) || s.timer.targetSelected || s.focusFeedback) ? prev?.projectId : s.lastWorkProjectId;
      const next = s.tasks.find(t => t.id === timer.taskId);
      work = switchWorkProject(s, from ?? null, next?.projectId ?? null);
    }
    const configured = timer.mode !== s.timer.mode || timer.targetSeconds !== s.timer.targetSeconds;
    set({ ...work, timer, focusFeedback: changed || started || configured || timer.targetSelected ? null : s.focusFeedback });
  }

  function showFeedback(round: CompletedFocus) {
    const { timer, focusFeedback } = get();
    if (timerIsActive(timer) || timer.targetSelected || timer.taskId !== round.taskId) return;
    if (!focusFeedback || round.endedAt >= focusFeedback.endedAt) set({ focusFeedback: round });
  }

  return {
    initTimer: async () => {
      const svc = timerService();
      const apply = (t: TimerSnapshot) => {
        applyTimer(t);
        get().syncTrayAndBadge();
      };
      const offChange = await svc.onChange(apply);
      let offComplete: (() => void) | undefined;
      const unsubscribe = () => { offChange(); offComplete?.(); };
      try {
        offComplete = await svc.onComplete(async round => {
          // 到点与状态通知可能先后到达。计时镜像读取失败也要领取本轮记录。
          applyTimer(await svc.get().catch(() => get().timer), false);
          showFeedback(round);
          const done = await svc.takeCompletion(); // 两个窗口只有一个会领到
          if (done) await recordFocus(done, '本轮专注完成');
        });
        applyTimer(await svc.get(), false);
        get().syncTrayAndBadge();
        return unsubscribe;
      } catch (err) {
        unsubscribe();
        throw err;
      }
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
      applyTimer(res.state);
      get().syncTrayAndBadge();
      if (res.previous) await recordFocus(res.previous, '已保存上一轮');
    },

    toggleFocusRunning: async (displayedTaskId) => {
      const timer = await timerService().get();
      if (!timerIsActive(timer)) {
        const { tasks, projects, focusFeedback } = get();
        const taskId = displayedTaskId === undefined ? focusTarget(tasks, projects, timer, focusFeedback)?.id ?? null : displayedTaskId;
        await get().startFocus(taskId, timer.mode);
        return;
      }
      applyTimer(await timerService().toggle());
      get().syncTrayAndBadge();
    },

    setFocusRunning: async (running) => {
      const next = await timerService().setRunning(running);
      applyTimer(next);
      get().syncTrayAndBadge();
    },

    setPomodoroMinutes: async (minutes) => {
      const clamped = Math.max(5, Math.min(120, Math.round(minutes)));
      set((s) => ({ settings: { ...s.settings, pomodoroMinutes: clamped } }));
      void get().persist();
      // 空闲时立刻同步到计时器，让首页显示的倒计时跟着变
      const { timer } = get();
      if (!timerIsActive(timer) && timer.mode === 'pomodoro') {
        applyTimer(await timerService().configure(undefined, 'pomodoro', clamped * 60));
      }
    },

    setTimerMode: async (mode) => {
      const { timer, settings } = get();
      if (timer.mode === mode) return;
      if (timerIsActive(timer)) {
        get().showToast('本轮专注进行中，结束后再切换模式');
        return;
      }
      set({ timer: await timerService().configure(undefined, mode, settings.pomodoroMinutes * 60), focusFeedback: null });
    },

    setFocusTarget: async (taskId) => {
      const { timer, settings } = get();
      if (timer.taskId === taskId && (timerIsActive(timer) || timer.targetSelected)) return;
      if (timerIsActive(timer)) {
        await get().startFocus(taskId, timer.mode);
        return;
      }
      applyTimer(await timerService().configure(taskId, timer.mode, settings.pomodoroMinutes * 60));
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
      applyTimer(await timerService().get());
      if (done) {
        showFeedback(done);
        await recordFocus(done, '已记录本轮专注');
        if (markTaskDone && done.taskId) await get().completeFocusedTask(done.taskId);
      }
      get().syncTrayAndBadge();
    },

    completeFocusedTask: async (taskId) => {
      if (get().tasks.some(t => t.id === taskId && !t.done)) await get().toggleTaskDone(taskId);
    },

    resetFocusTimer: async () => {
      set({ timer: await timerService().reset(), focusFeedback: null });
      get().syncTrayAndBadge();
    },
  };
}
