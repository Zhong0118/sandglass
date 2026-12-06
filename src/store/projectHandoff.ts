import { focusRoundProjectId } from '../domain/focusRound';
import { captureResumeLinks, type ResumeFocus } from '../domain/resume';
import type { FocusSession, TimerSnapshot } from '../domain/types';
import { timerIsActive } from '../platform/timerService';
import { isoDateOfTs, todayIso } from '../utils/date';
import type { GetStore, ResumePrompt, SandglassStore, SetStore } from './types';

export const EMPTY_WORK_CONTEXT = {
  focusFeedback: null, workAfterFocus: null, lastWorkProjectId: null, lastWorkDeliverableId: null, resumePrompt: null, endDay: null,
};

function workAfterFocus(s: SandglassStore, projectId: string | null) {
  if (!s.focusFeedback) return null;
  const roundId = s.focusFeedback.id;
  const previous = s.workAfterFocus;
  if (previous?.roundId === roundId && previous.projectId === projectId) return previous;
  return { roundId, projectId };
}

function roundFocus(s: SandglassStore, round: Pick<TimerSnapshot, 'taskId' | 'taskAtStart'>): ResumeFocus {
  return { taskId: round.taskId, projectId: focusRoundProjectId(round, s.tasks) };
}

export function focusForHandoff(s: SandglassStore): ResumeFocus | null {
  if (timerIsActive(s.timer) || s.timer.targetSelected) return roundFocus(s, s.timer);
  if (s.focusFeedback) return roundFocus(s, s.focusFeedback);
  const recent = latestFocusSession(s.focusSessions);
  if (recent) return recent.taskId === s.timer.taskId ? recent : null;
  return roundFocus(s, s.timer); // 旧计时器可能只保留了所选任务。
}

function promptFor(s: SandglassStore, projectId: string | null, focus: ResumeFocus | null, reason: ResumePrompt['reason']): ResumePrompt | null {
  const project = s.projects.find(p => p.id === projectId && p.status !== 'done');
  if (!project) return null;
  const viewed = s.lastWorkProjectId === projectId ? s.lastWorkDeliverableId : null;
  return { projectId: project.id, reason, draft: '', ...captureResumeLinks(project, s, focus, viewed) };
}

export function switchWorkProject(s: SandglassStore, from: string | null, to: string | null): Partial<SandglassStore> {
  const next = { lastWorkProjectId: to, lastWorkDeliverableId: s.lastWorkProjectId === to ? s.lastWorkDeliverableId : null };
  // 先切工作台、再把计时切到同一项目，属于同一次离开。
  if (!from || !to || from === to || s.lastWorkProjectId === to || s.resumePrompt?.draft.trim() || s.endDay) return next;
  return { ...next, resumePrompt: promptFor(s, from, focusForHandoff(s), 'switch') };
}

export function enterProject(s: SandglassStore, projectId: string | null, userSwitch = true): Partial<SandglassStore> {
  const timerProject = timerIsActive(s.timer) || s.timer.targetSelected ? focusRoundProjectId(s.timer, s.tasks) : null;
  const previous = s.view === 'projects' ? s.selectedProjectId : s.lastWorkProjectId ?? timerProject;
  return {
    ...switchWorkProject(s, userSwitch ? previous : null, projectId),
    selectedProjectId: projectId,
    workAfterFocus: userSwitch ? workAfterFocus(s, projectId) : s.workAfterFocus,
  };
}

function latestFocusSession(sessions: FocusSession[], date?: string) {
  let recent = null;
  for (const session of sessions) {
    if (session.source || (date && isoDateOfTs(session.endedAt) !== date)) continue;
    if (!recent || session.endedAt > recent.endedAt) recent = session;
  }
  return recent;
}

export function leavingFocusProject(s: SandglassStore): string | null {
  if (timerIsActive(s.timer) || s.timer.targetSelected) return focusRoundProjectId(s.timer, s.tasks);
  if (s.focusFeedback) {
    if (s.workAfterFocus?.roundId === s.focusFeedback.id) return s.workAfterFocus.projectId;
    return focusRoundProjectId(s.focusFeedback, s.tasks);
  }
  if (s.lastWorkProjectId || !s.timer.taskId) return s.lastWorkProjectId;
  // 另一窗口手动结束后，这里可能只有共享计时器留下的任务 ID 和已入库的轮次。
  const recent = latestFocusSession(s.focusSessions);
  return recent?.taskId === s.timer.taskId ? recent.projectId : null;
}

function endDayPrompt(s: SandglassStore): ResumePrompt | null {
  if (timerIsActive(s.timer) || s.timer.targetSelected) {
    const focus = roundFocus(s, s.timer);
    return promptFor(s, focus.projectId, focus, 'end-day');
  }
  const today = todayIso();
  const focus = s.focusFeedback && isoDateOfTs(s.focusFeedback.endedAt) === today
    ? roundFocus(s, s.focusFeedback) : latestFocusSession(s.focusSessions, today);
  return promptFor(s, s.lastWorkProjectId ?? focus?.projectId ?? null, focus, 'end-day');
}

type ResumeActions = Pick<SandglassStore, 'beginEndDay' | 'closeEndDay' | 'editResumeDraft' | 'resolveResumePrompt' | 'rememberWork'>;

export function createResumeActions(set: SetStore, get: GetStore): ResumeActions {
  return {
    rememberWork: (lastWorkProjectId, deliverableId) => {
      const s = get();
      const afterFocus = workAfterFocus(s, lastWorkProjectId);
      const lastWorkDeliverableId = deliverableId === undefined && s.lastWorkProjectId === lastWorkProjectId
        ? s.lastWorkDeliverableId : deliverableId ?? null;
      if (s.lastWorkProjectId !== lastWorkProjectId || s.lastWorkDeliverableId !== lastWorkDeliverableId || s.workAfterFocus !== afterFocus) {
        set({ lastWorkProjectId, lastWorkDeliverableId, workAfterFocus: afterFocus });
      }
    },
    beginEndDay: () => set(s => {
      if (s.endDay) return s;
      const current = endDayPrompt(s);
      const draft = s.resumePrompt;
      if (draft?.draft.trim()) {
        // 先处理原项目的草稿；本次收工的关联仍取点「收工」时的现场。
        const afterDraft = current?.projectId === draft.projectId ? null : current;
        return { endDay: { afterDraft }, resumePrompt: { ...draft, reason: 'end-day' } };
      }
      return { endDay: { afterDraft: null }, resumePrompt: current };
    }),
    closeEndDay: () => set({ endDay: null }),
    editResumeDraft: draft => set(s => ({ resumePrompt: s.resumePrompt && { ...s.resumePrompt, draft } })),
    resolveResumePrompt: save => {
      const s = get();
      if (!s.resumePrompt) return;
      const { projectId, draft, resumeTaskId, resumeNoteId, resumeDeliverableId } = s.resumePrompt;
      const resumeNote = draft.trim();
      if (save && !resumeNote) return;
      if (save && s.projects.some(p => p.id === projectId && p.status !== 'done')) {
        void s.updateProject(projectId, { resumeNote, resumeTaskId, resumeNoteId, resumeDeliverableId });
      }
      set({ resumePrompt: s.endDay?.afterDraft ?? null, endDay: s.endDay && { afterDraft: null } });
    },
  };
}
