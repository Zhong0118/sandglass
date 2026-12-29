import { useSandglassStore } from '../store/useSandglassStore';
import { isoDateOfTs } from '../utils/date';
import type { AssistantSource } from '../domain/assistant';
import type { SandglassSnapshot } from '../domain/types';
import type { ScheduleRequest } from '../domain/schedule';
import { setSessionState } from '../hooks/useSessionState';
import type { MarkKey } from './marks';
import type { ReadStep } from './readTools';
import { locate } from './answer';
import type { Turn } from './topics';

/** 一条依据对应一处原文。查过但没有结果的步骤也占一条，不编号。 */
export type RecordSource = Omit<AssistantSource, 'kind'> & { kind: AssistantSource['kind'] | 'due' };
export type Entry = { number?: number; source?: RecordSource; cleared?: boolean; look?: string; status?: ReadStep['status'] };

export function entries(turn: Pick<Turn, 'steps' | 'sources'>): Entry[] {
  if (!turn.steps?.length) return turn.sources.map((source, i) => ({ number: i + 1, source }));
  return turn.steps.flatMap<Entry>(({ sources, summary: look, status }) =>
    sources.length ? sources.map(s => ({ number: s.number, source: s, cleared: s.cleared, look })) : [{ look, status }]);
}
export const emptyText = { ok: '没有记录', empty: '没有记录', unauthorized: '这部分没有开放', unavailable: '数据还没加载' };

/** 正文里这条依据说明了什么：取编号前面的半句，去掉 Markdown 记号。编号写在句首时取后面。 */
export function claimOf(turn: Turn, number?: number) {
  const cited = turn.citations?.find(c => c.number === number);
  if (!cited) return '';
  const clean = (part: string) => part.replace(/\[\d+\]/g, '').replace(/^\s*(?:[-*+>]|#{1,6}|\d+[.)])\s+/, '').replace(/[*_`|]/g, '').replace(/^[\s，、,]+|[\s，、,]+$/g, '');
  // 编号有时写在句号后面。
  const before = turn.text.slice(0, cited.start).replace(/[。！？!?\s]+$/, '');
  const from = Math.max(...['。', '！', '？', '；', '\n', ']'].map(mark => before.lastIndexOf(mark))) + 1;
  return clean(before.slice(from)) || clean(turn.text.slice(cited.end).split(/[。！？；\n[]/, 1)[0]);
}

export function exists(data: SandglassSnapshot, s: RecordSource) {
  return s.kind === 'due' ? data.dueItems.some(d => d.id === s.id) : !!locate(data, s as AssistantSource);
}

/** 打开原记录，返回页面上要标的那一行。专注记录在复盘里按天汇总，标在当天。 */
export function visit(s: RecordSource): MarkKey | undefined {
  const data = useSandglassStore.getState();
  if (!exists(data, s)) return;
  switch (s.kind) {
    case 'due': data.openRecord('due', s.id); break;
    case 'project': data.openProject(s.id); break;
    case 'phase': data.openProject(s.projectId!, s.id, 'milestones'); break;
    case 'task': data.openRecord('task', s.id); break;
    case 'note': data.openNote(s.id); break;
    case 'deliverable': data.openDeliverable(s.projectId!, s.id); break;
    case 'review':
    case 'session': {
      const date = s.kind === 'review' ? s.id : isoDateOfTs(data.focusSessions.find(v => v.id === s.id)!.endedAt);
      data.setReviewTab('day');
      data.openReview('day', date);
      data.jumpTo('telemetry');
      return s.kind === 'review' ? `review:${date}` : `focus:${date}`;
    }
  }
  return `${s.kind}:${s.id}`;
}

/** 打开草案所在的页面，整项目改期时看全部阶段。正在看时间轴就留在时间轴 */
export function openSchedule({ target }: ScheduleRequest, to?: 'project' | 'gantt') {
  const s = useSandglassStore.getState();
  if (to === 'gantt' || !to && s.view === 'calendar') {
    if (s.view === 'calendar') return;
    setSessionState('calendar.viewMode', 'gantt');
    s.jumpTo('calendar');
  } else if (target.taskId) s.openRecord('task', target.taskId);
  else {
    s.openProject(target.projectId);
    useSandglassStore.setState({ pendingProjectTarget: { kind: 'tab', tab: 'milestones', phase: target.milestoneId ?? 'all' } });
  }
}
