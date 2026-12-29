import type { AssistantSource } from '../domain/assistant';
import { brief, source, taskLabels } from '../domain/assistant/context';
import { queryNotes } from '../domain/assistant/notes';
import { resolveScope, type Scope } from '../domain/assistant/scope';
import { currentDeliverables, deliveryConfirmations } from '../domain/delivery';
import { focusFacts } from '../domain/focusFacts';
import { DELIVERABLE_STATUS_LABEL, type Deliverable, type DeliverableStatus, type SandglassSnapshot, type TaskBoardStatus } from '../domain/types';
import { page, projectFacts, queryTasks } from '../domain/workFacts';
import { daysFromToday, shiftIso, todayIso } from '../utils/date';
import type { ToolCall } from '../platform/assistantModel';

const id = { type: 'string', maxLength: 128 };
const date = { type: 'string', format: 'date' };
const offset = { type: 'integer', minimum: 0 };
const list = { projectId: id, offset };
const range = { from: date, to: date };
const choice = (...values: string[]) => ({ type: 'string', enum: values });
type Field = { type: string; enum?: string[]; format?: string; maxLength?: number };

function tool(name: string, description: string, fields: Record<string, Field>, required: string[] = []) {
  return { name, description, parameters: { type: 'object', properties: fields, required, additionalProperties: false } };
}

// 内置助理只有这些本机事实查询，不转发外部 MCP 方法，也不接受模型指定授权范围。
const tools = [
  tool('projects', '项目状态、期限、当前阶段和风险，含归档项目。', list),
  tool('tasks', '查任务，review 为待核验。按日期查时同时指定日期含义、from 和 to。', {
    ...list, taskId: id, phaseId: id, board: choice(...Object.keys(taskLabels)),
    dateField: choice('scheduled', 'due', 'completed'), ...range,
  }),
  tool('deliverables', '交付物当前状态和目标日期，review 为待验收。', {
    ...list, phaseId: id, status: choice(...Object.keys(DELIVERABLE_STATUS_LABEL)),
  }),
  tool('confirmations', '按确认日期查历史交付记录，当前状态另查。', { ...list, ...range, deliverableId: id }),
  tool('focus', '已记录的专注秒数，最多 31 天。ended 整轮归结束日，elapsed 按实际时段拆分。', {
    projectId: id, ...range, basis: choice('ended', 'elapsed'),
  }, ['from', 'to', 'basis']),
  tool('notes', '只查已授权笔记的限长片段与行号，可按交付物或关键词查证。', {
    ...list, noteId: id, deliverableId: id, query: id,
  }),
];

export function availableTools(data: SandglassSnapshot, scope: Scope) {
  const view = resolveScope(data, scope);
  return tools.filter(({ name }) => {
    if (name === 'notes') return view.notes.length || scope.linkedNotes && scope.projects.length && view.projects.length;
    if (name === 'tasks' || name === 'focus') return view.mode === 'all' || view.projects.length || view.tasks.length;
    return view.mode === 'all' || view.projects.length;
  });
}

// 参数皆为标量，先按同一份声明校验，再按字段名排序识别同参重复。
export function prepareRead(call: ToolCall, data: SandglassSnapshot, scope: Scope, now: Date) {
  const available = availableTools(data, scope);
  const schema = available.find(t => t.name === call.name)?.parameters;
  const args = call.arguments;
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return;
  if (schema.required.some(key => !Object.hasOwn(args, key))) return;
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) return;
    const field = schema.properties[key];
    if (field.type === 'integer') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return;
    } else {
      if (typeof value !== 'string' || !value.trim() || value.length > (field.maxLength ?? 128)) return;
      if (field.enum && !field.enum.includes(value)) return;
      if (field.format === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || shiftIso(value, 0) !== value)) return;
    }
  }
  const { from, to, dateField } = args;
  if (!!from !== !!to || (from && to && from > to) || (call.name === 'tasks' && !!from !== !!dateField)) return;
  if (call.name === 'focus' && daysFromToday(to as string, from as string) >= 31) return;
  const key = call.name + JSON.stringify(args, Object.keys(args).sort());
  return { key, read: () => readFacts(data, scope, call, now) };
}

export type Evidence = { output: object; sources: AssistantSource[] };

function readFacts(data: SandglassSnapshot, scope: Scope, call: ToolCall, now: Date): Evidence {
  const { projectId, phaseId, taskId, board, dateField, status, from, to, basis, noteId, query, deliverableId, offset } =
    call.arguments as { projectId?: string; phaseId?: string; taskId?: string; board?: TaskBoardStatus;
      dateField?: 'scheduled' | 'due' | 'completed'; status?: DeliverableStatus; from: string; to: string;
      basis: 'elapsed' | 'ended'; noteId?: string; query?: string; deliverableId?: string; offset?: number };
  const projectIds = projectId ? [projectId] : undefined;
  const view = resolveScope(data, scope, projectIds);
  const options = { limit: 8, offset };
  const sources: AssistantSource[] = [];
  if (view.mode === 'none' || projectId && !view.projects.length) return { output: { status: 'unauthorized' }, sources };
  const today = todayIso(now);
  switch (call.name) {
    case 'projects': {
      const rows = page(projectFacts(view, now, true), options);
      const items = rows.items.map(({ project: p, work, atRisk, current }) => {
        sources.push(source('project', p, p.id));
        return { id: p.id, title: brief(p.title), status: p.status, deadline: p.deadline, atRisk,
          done: work.done, total: work.total, phaseId: current?.id, phase: current && brief(current.title) };
      });
      return { output: { items, meta: rows.meta }, sources };
    }
    case 'tasks': {
      const rows = queryTasks(view, { projectIds, phaseId, taskId, boards: board && [board], includeArchived: true,
        date: dateField && { field: dateField, from, to } }, today, options);
      const items = rows.items.map(t => {
        sources.push(source('task', t, t.projectId, taskLabels[t.board]));
        return { id: t.id, projectId: t.projectId, phaseId: t.phaseId, title: brief(t.title), status: taskLabels[t.board],
          waiting: t.waiting, scheduledDate: t.scheduledDate, scheduledEndDate: t.scheduledEndDate, dueDate: t.dueDate,
          completedAt: t.completedAt, deliverableId: t.deliverable?.id };
      });
      return { output: { items, meta: rows.meta }, sources };
    }
    case 'deliverables':
    case 'confirmations': {
      type Row = { card: Deliverable; projectId: string; confirmation?: { id: string; version: number; date: string } };
      const rows = view.projects.flatMap<Row>(p => {
        if (call.name === 'deliverables') return currentDeliverables(p, { phaseId, statuses: status && [status] })
          .map(card => ({ card, projectId: p.id }));
        return deliveryConfirmations(p, now, { confirmedFrom: from, confirmedTo: to })
          .filter(({ card }) => !deliverableId || card.id === deliverableId)
          .map(({ card, record, version, date }) => ({ card, projectId: p.id, confirmation: { id: record.id, version, date } }));
      });
      const { items, meta } = page(rows, options);
      const results = items.map(({ card, projectId, confirmation }) => {
        const currentStatus = DELIVERABLE_STATUS_LABEL[card.status];
        sources.push(source('deliverable', card, projectId, confirmation?.date ?? currentStatus));
        return { projectId, id: card.id, title: brief(card.title), currentStatus, targetDate: card.targetDate,
          confirmation };
      });
      return { output: { items: results, meta }, sources };
    }
    case 'focus': {
      const dates = Array.from({ length: daysFromToday(to, from) + 1 }, (_, i) => shiftIso(from, i));
      const { sessionIds, byProject, ...facts } = focusFacts(view.focusSessions, dates, basis);
      for (const id of sessionIds.slice(0, 8)) sources.push({ kind: 'session', id, label: '专注记录' });
      return { output: { ...facts, sessions: sessionIds.length, projects: page(byProject, options) }, sources };
    }
    case 'notes': {
      const rows = queryNotes(data, scope, { projectIds, query, noteId,
        ref: deliverableId ? { kind: 'deliverable', id: deliverableId } : undefined }, { offset });
      if (rows.status !== 'ok') return { output: rows, sources };
      const items = rows.items.map(n => {
        const owner = data.notes.find(note => note.id === n.id)?.projectId;
        sources.push({ ...source('note', n, owner, '第 ' + n.line + ' 行'), line: n.line });
        return { ...n, refs: n.refs.slice(0, 5) };
      });
      return { output: { ...rows, items }, sources };
    }
    default: throw new Error('未知的只读查询');
  }
}
