import type { PersonalTodoLane, Task, TaskBoardStatus } from './types';
import { patchWaiters, releaseWaiters } from './waiting';
import { deferCountAfter } from './reschedule';
import { shiftIso, shiftMonthIso, todayIso } from '../utils/date';

export const uid = (prefix = 'id'): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `${prefix}-${crypto.randomUUID().slice(0, 8)}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export interface NewTaskInput {
  title: string;
  notes?: string;
  projectId?: string | null;
  personalTodoLane?: PersonalTodoLane;
  milestoneId?: string | null;
  deliverableId?: string | null;
  boardStatus?: TaskBoardStatus;
  isFocus?: boolean;
  waitingOn?: Task['waitingOn'];
  waitingFor?: string | null;
  followUpDate?: string | null;
  dueDate?: string | null;
  scheduledDate?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  estimatedMinutes?: number;
  priority?: Task['priority'];
  recurrence?: Task['recurrence'];
  subtasks?: Task['subtasks'];
}

export function buildTask(input: NewTaskInput, id: string, now: number): Task {
  const boardStatus: TaskBoardStatus = input.boardStatus ?? (input.isFocus ? 'doing' : 'todo');
  const done = boardStatus === 'done';
  const waitingFor = input.waitingFor?.trim() || null;
  return {
    id,
    title: input.title.trim(),
    notes: input.notes?.trim() ?? '',
    projectId: input.projectId ?? null,
    ...(input.personalTodoLane && !input.projectId ? { personalTodoLane: input.personalTodoLane } : {}),
    milestoneId: input.milestoneId ?? null,
    deliverableId: input.deliverableId ?? null,
    boardStatus,
    done,
    // 默认不进入「今日焦点」、不设截止日，避免今日 x/y 的分母随所有新任务膨胀
    isFocus: input.isFocus ?? false,
    waitingOn: input.waitingOn ?? null,
    waitingFor,
    followUpDate: waitingFor ? input.followUpDate || null : null,
    priority: input.priority ?? 'medium',
    dueDate: input.dueDate !== undefined ? input.dueDate : null,
    scheduledDate: input.scheduledDate ?? null,
    scheduledStart: input.scheduledStart ?? null,
    scheduledEnd: input.scheduledEnd ?? null,
    estimatedMinutes: input.estimatedMinutes ?? 30,
    actualMinutes: 0,
    deferCount: 0,
    subtasks: input.subtasks ?? [],
    recurrence: input.recurrence ?? 'none',
    isQuickWin: false,
    completedAt: done ? now : null,
    createdAt: now,
    updatedAt: now,
  };
}

function step(baseIso: string, rule: Task['recurrence']): string | null {
  if (rule === 'daily') return shiftIso(baseIso, 1);
  if (rule === 'weekly') return shiftIso(baseIso, 7);
  if (rule === 'monthly') return shiftMonthIso(baseIso, 1);
  return null;
}

/** 下一次重复日期：从原截止日按规则推进，直到落在今天之后（逾期很久的任务不会生成一串过去日期） */
export function nextRecurrenceDate(baseIso: string, rule: Task['recurrence'], today = todayIso()): string | null {
  let next = step(baseIso, rule);
  let guard = 0;
  while (next && next <= today && guard < 400) {
    next = step(next, rule);
    guard += 1;
  }
  return next;
}

/**
 * 任务状态变更的唯一入口：统一处理 done / boardStatus / completedAt，
 * 并在重复任务每一期第一次完成时生成下一期（重开再完成不再生成）。勾选、拖拽、弹窗、专注结束都走这里。
 */
export function applyTaskPatch(
  tasks: Task[],
  id: string,
  patch: Partial<Task>,
  now = Date.now(),
  nextTaskId?: string,
): { tasks: Task[]; newlyDone: boolean; released: Task[] } {
  const target = tasks.find((t) => t.id === id);
  if (!target) return { tasks, newlyDone: false, released: [] };
  const merged: Task = { ...target, ...patch, updatedAt: now };
  if (merged.projectId && merged.personalTodoLane) merged.personalTodoLane = null;
  if (patch.dueDate !== undefined) merged.deferCount = deferCountAfter(target, patch.dueDate);
  if (patch.boardStatus !== undefined) {
    merged.done = patch.boardStatus === 'done';
  } else if (patch.done !== undefined) {
    merged.boardStatus = patch.done ? 'done' : target.boardStatus === 'done' ? 'doing' : target.boardStatus;
  }
  if (patch.waitingFor !== undefined) merged.waitingFor = patch.waitingFor?.trim() || null;
  if (!merged.waitingFor) {
    merged.followUpDate = null;
    merged.waitingOn = null;
  }
  merged.completedAt = merged.done ? target.completedAt ?? now : null;
  const newlyDone = merged.done && !target.done;

  const spawned: Task[] = [];
  if (newlyDone && merged.recurrence !== 'none' && !target.spawnedNext) {
    const today = todayIso(new Date(now));
    const nextDue = nextRecurrenceDate(merged.dueDate ?? today, merged.recurrence, today);
    if (nextDue) {
      // 排期日和截止日一样往后推，但不晚于下一期截止日；没有排期的保持没有
      const rolled = merged.scheduledDate ? nextRecurrenceDate(merged.scheduledDate, merged.recurrence, today) : null;
      merged.spawnedNext = true;
      spawned.push({
        ...merged,
        id: nextTaskId ?? uid('task'),
        boardStatus: 'todo',
        done: false,
        isFocus: false,
        waitingOn: null,
        waitingFor: null,
        followUpDate: null,
        spawnedNext: false,
        completedAt: null,
        dueDate: nextDue,
        scheduledDate: rolled && rolled > nextDue ? nextDue : rolled,
        actualMinutes: 0,
        deferCount: 0,
        subtasks: merged.subtasks.map((st) => ({ ...st, done: false })),
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  // 重新打开任务：若等待目标已完成，解除关联（计时器不会再触发释放事件）
  if (!merged.done && target.done && merged.waitingOn?.kind === 'task') {
    const waitedTask = tasks.find(t => t.id === merged.waitingOn!.id);
    if (waitedTask?.done) merged.waitingOn = null;
  }

  // 草稿保存时目标可能已在其他窗口完成，拦截任务类型；交付物需调用方在 store 层过滤
  if (merged.waitingOn?.kind === 'task' && patch.waitingOn != null) {
    const waitedTask = tasks.find(t => t.id === merged.waitingOn!.id);
    if (waitedTask?.done) merged.waitingOn = null;
  }

  let updated = [...spawned, ...tasks.map(t => t.id === id ? merged : t)];
  // 项目变更时，等待者的 waitingOn.projectId 仍指向旧项目，需同时用旧 projectId 释放
  const released = newlyDone
    ? [
        ...releaseWaiters('task', id, updated, merged.projectId ?? undefined),
        ...(target.projectId && merged.projectId !== target.projectId
          ? releaseWaiters('task', id, updated, target.projectId)
          : []),
      ]
    : [];
  updated = patchWaiters(updated, released, now);
  if (merged.projectId !== target.projectId || merged.title !== target.title) {
    updated = updated.map(t => t.waitingOn?.kind === 'task' && t.waitingOn.id === id
      ? { ...t, waitingFor: merged.title, waitingOn: merged.projectId ? { ...t.waitingOn, projectId: merged.projectId } : null, updatedAt: now } : t);
  }
  return {
    tasks: updated, released, newlyDone,
  };
}
