import { blockedWaitTargets, currentWaitFields, orphanWaiters, patchWaiters, releasedMessage } from '../domain/waiting';
import { arrangeEndOfDay, deferCountAfter, rescheduleTaskList } from '../domain/reschedule';
import { applyTaskPatch, buildTask, uid } from '../domain/taskPatch';
import type { WindowOpBody } from '../domain/windowOps';
import { timerIsActive, timerService } from '../platform/timerService';
import { shiftIso, todayIso } from '../utils/date';
import type { TaskActions, GetStore, SetStore } from './types';
import type { Persistence } from './persistence';

export function createTaskActions(set: SetStore, get: GetStore, commitOp: Persistence['commitOp']): TaskActions {
  return {
    addTask: async (input) => {
      const fields = currentWaitFields(input.waitingOn, get().tasks, get().projects);
      const task = buildTask({ ...input, ...fields }, uid('task'), Date.now());
      // 追加到末尾：任务板各列从上往下就是录入顺序
      set((s) => ({ tasks: [...s.tasks, task] }));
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
        body = { kind: 'task.done', taskId: task.id, done: true, nextTaskId: uid('task') };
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
      const committed = await commitOp({ kind: 'task.done', taskId: id, done: !target.done, nextTaskId: uid('task') });
      if (!committed?.newlyDone) return;
      set((s) => ({ sandBurstTick: s.sandBurstTick + 1, celebrateTick: s.celebrateTick + 1 }));
      get().showToast(releasedMessage(target.title, '已完成', committed.released) ?? (target.personalTodoLane ? '临时待办已完成' : '已完成，已记录到项目与今日统计'));
    },

    moveTaskBoardStatus: async (id, boardStatus) => {
      const target = get().tasks.find((t) => t.id === id);
      if (!target || target.boardStatus === boardStatus) return;
      await get().updateTask(id, { boardStatus });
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
      if (patch.waitingOn?.kind === 'task' && blockedWaitTargets(get().tasks, id).has(patch.waitingOn.id)) {
        throw new Error('这项任务也在等当前任务，不能循环等待');
      }
      const { tasks, newlyDone, released } = applyTaskPatch(get().tasks, id, { ...patch, ...currentWaitFields(patch.waitingOn, get().tasks, get().projects) });
      set((s) => ({ tasks, sandBurstTick: newlyDone ? s.sandBurstTick + 1 : s.sandBurstTick,
        celebrateTick: newlyDone ? s.celebrateTick + 1 : s.celebrateTick }));
      if (released.length) get().showToast(releasedMessage(tasks.find(t => t.id === id)!.title, '已完成', released)!);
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
      set((s) => {
        const deleted = s.tasks.find(t => t.id === id);
        return { tasks: patchWaiters(s.tasks.filter(t => t.id !== id), orphanWaiters('task', id, s.tasks, deleted?.projectId ?? undefined)) };
      });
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

    setTriageOpen: (open) => set({ triageOpen: open }),

    arrangeEndDay: async (ids, action) => {
      const selected = new Set(ids);
      set((s) => ({ tasks: arrangeEndOfDay(s.tasks, selected, todayIso(), action) }));
      await get().persist();
    },

    rescheduleTasks: async (ids, dueDate) => {
      if (ids.length === 0) return;
      set((s) => ({ tasks: rescheduleTaskList(s.tasks, ids, dueDate) }));
      await get().persist();
      const what = ids.length > 1 ? `${ids.length} 项` : '';
      get().showToast(dueDate ? `已把${what}截止日改到 ${dueDate.slice(5)}` : `已去掉${what}截止日`);
    },
  };
}
