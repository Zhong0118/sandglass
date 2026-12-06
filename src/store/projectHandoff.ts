import { captureResumeLinks } from '../domain/resume';
import { timerIsActive } from '../platform/timerService';
import { isoDateOfTs, todayIso } from '../utils/date';
import type { GetStore, ResumePrompt, SandglassStore, SetStore } from './types';

export const EMPTY_WORK_CONTEXT = {
  focusFeedback: null, lastWorkProjectId: null, lastWorkDeliverableId: null, resumePrompt: null, endDay: null,
};

function promptFor(s: SandglassStore, projectId: string | null, taskId: string | null, reason: ResumePrompt['reason']): ResumePrompt | null {
  const project = s.projects.find(p => p.id === projectId && p.status !== 'done');
  if (!project) return null;
  const viewed = s.lastWorkProjectId === projectId ? s.lastWorkDeliverableId : null;
  return { projectId: project.id, reason, draft: '', ...captureResumeLinks(project, s, taskId, viewed) };
}

export function switchWorkProject(s: SandglassStore, from: string | null, to: string | null, taskId = s.timer.taskId): Partial<SandglassStore> {
  const next = { lastWorkProjectId: to, lastWorkDeliverableId: s.lastWorkProjectId === to ? s.lastWorkDeliverableId : null };
  // 先切工作台、再把计时切到同一项目，属于同一次离开。
  if (!from || !to || from === to || s.lastWorkProjectId === to || s.resumePrompt?.draft.trim() || s.endDay) return next;
  return { ...next, resumePrompt: promptFor(s, from, taskId, 'switch') };
}

export function enterProject(s: SandglassStore, projectId: string | null, userSwitch = true): Partial<SandglassStore> {
  const timerProject = timerIsActive(s.timer) || s.timer.targetSelected ? s.tasks.find(t => t.id === s.timer.taskId)?.projectId : null;
  const previous = s.view === 'projects' ? s.selectedProjectId : s.lastWorkProjectId ?? timerProject ?? null;
  return { ...switchWorkProject(s, userSwitch ? previous : null, projectId), selectedProjectId: projectId };
}

function endDayPrompt(s: SandglassStore): ResumePrompt | null {
  if (timerIsActive(s.timer) || s.timer.targetSelected) {
    const task = s.tasks.find(t => t.id === s.timer.taskId);
    return promptFor(s, task?.projectId ?? null, s.timer.taskId, 'end-day');
  }
  const today = todayIso();
  let recent = null;
  for (const session of s.focusSessions) {
    if (!session.source && isoDateOfTs(session.endedAt) === today && (!recent || session.endedAt > recent.endedAt)) recent = session;
  }
  const feedback = s.focusFeedback && isoDateOfTs(s.focusFeedback.endedAt) === today ? s.focusFeedback : null;
  const taskId = feedback ? feedback.taskId : recent?.taskId ?? null;
  const projectId = s.lastWorkProjectId ?? (feedback ? s.tasks.find(t => t.id === taskId)?.projectId : recent?.projectId);
  return promptFor(s, projectId ?? null, taskId, 'end-day');
}

type ResumeActions = Pick<SandglassStore, 'beginEndDay' | 'closeEndDay' | 'editResumeDraft' | 'resolveResumePrompt' | 'rememberWork'>;

export function createResumeActions(set: SetStore, get: GetStore): ResumeActions {
  return {
    rememberWork: (lastWorkProjectId, deliverableId) => {
      const s = get();
      const lastWorkDeliverableId = deliverableId === undefined && s.lastWorkProjectId === lastWorkProjectId
        ? s.lastWorkDeliverableId : deliverableId ?? null;
      if (s.lastWorkProjectId !== lastWorkProjectId || s.lastWorkDeliverableId !== lastWorkDeliverableId) {
        set({ lastWorkProjectId, lastWorkDeliverableId });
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
