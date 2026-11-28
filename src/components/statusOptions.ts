import {
  DELIVERABLE_STATUS_LABEL,
  PROJECT_STATUS_LABEL,
  type DeliverableStatus,
  type ProjectStatus,
} from '../domain/types';
import type { SelectOption } from './Select';

/** 交付物状态的配色：未启动中性、推进中强调色、待验收黄、已交付绿、需返工红 */
export const DELIVERABLE_TONE: Record<DeliverableStatus, { bg: string; fg: string }> = {
  not_started: { bg: 'var(--badge-bg)', fg: 'var(--ink-muted)' },
  in_progress: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' },
  review: { bg: 'var(--warning-soft)', fg: 'var(--warning)' },
  delivered: { bg: 'var(--success-soft)', fg: 'var(--success)' },
  rework: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
};

export const DELIVERABLE_OPTIONS: SelectOption<DeliverableStatus>[] = (
  Object.keys(DELIVERABLE_STATUS_LABEL) as DeliverableStatus[]
).map((s) => ({ value: s, label: DELIVERABLE_STATUS_LABEL[s], dot: DELIVERABLE_TONE[s].fg, tone: DELIVERABLE_TONE[s] }));

/** 项目状态的配色：规划中中性、推进中强调色、阻塞红、已完成绿 */
export const PROJECT_STATUS_TONE: Record<ProjectStatus, { bg: string; fg: string }> = {
  planned: { bg: 'var(--badge-bg)', fg: 'var(--ink-secondary)' },
  active: { bg: 'var(--accent-soft)', fg: 'var(--accent-ink)' },
  blocked: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
  done: { bg: 'var(--success-soft)', fg: 'var(--success)' },
};

export const PROJECT_STATUS_ORDER: ProjectStatus[] = ['planned', 'active', 'blocked', 'done'];

export const PROJECT_STATUS_OPTIONS: SelectOption<ProjectStatus>[] = PROJECT_STATUS_ORDER.map((s) => ({
  value: s,
  label: PROJECT_STATUS_LABEL[s],
  dot: PROJECT_STATUS_TONE[s].fg,
  tone: PROJECT_STATUS_TONE[s],
}));
