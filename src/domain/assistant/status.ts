import { isoDateOfTs, shiftIso } from '../../utils/date';
import { projectTimeline } from '../activity';
import { computeAttention, pauseLabel } from '../attention';
import { calendarDate, taskSlot } from '../calendar';
import { projectFacts, taskFactsFor } from '../workFacts';
import { focusFacts } from '../focusFacts';
import { phaseTaskCounts } from '../telemetry';
import { projectWork } from '../workProgress';
import type { AssistantSource } from '../assistant';
import { DELIVERABLE_STATUS_LABEL, type Milestone, type Project, type Task } from '../types';
import { answerList, brief, estimated, response, source, taskLabels, waiting, waitReason, type Context } from './context';
import { calendarScope, choices, gaps } from './planning';

const status = { active: '推进中', planned: '规划中', blocked: '阻塞', done: '已归档' };
function state(p: Project, c: Context) {
  if (p.attentionPause) return '暂缓，' + pauseLabel(p.attentionPause, c.today);
  return status[p.status] + (p.status === 'blocked' && p.blockedReason ? '，' + brief(p.blockedReason) : '');
}

export function inventory(c: Context) {
  const filter = /没启动|未启动|规划中/.test(c.question) ? 'planned' : /归档/.test(c.question) ? 'done' :
    /阻塞|受阻/.test(c.question) ? 'blocked' : /推进中/.test(c.question) ? 'active' : null;
  const projects = c.projects.filter(p => !filter || p.status === filter);
  const health = projectFacts({ ...c, projects }, c.now, true);
  const sources = health.map(({ project: p, work, atRisk, current }) => {
    const detail = [state(p, c), current && '阶段「' + brief(current.title) + '」',
      `完成 ${work.done}/${work.total} 项`, p.deadline && p.deadline + ' 截止', atRisk && '临近或已过截止',
      work.review && `${work.review} 项待验收`, work.rework && `${work.rework} 项返工`,
      work.waiting + work.blocked && `${work.waiting + work.blocked} 项等待`].filter(Boolean).join('，');
    return source('project', p, p.id, detail);
  });
  const groups = Object.entries(status).filter(([key]) => projects.some(p => p.status === key))
    .map(([key, name]) => name + ' ' + projects.filter(p => p.status === key).length);
  return answerList(`${c.partial ? '授权范围内' : '本机'}共 ${projects.length} 个项目` + (groups.length ? '，' + groups.join('、') : '') + '。', sources);
}

function phaseDetail(p: Project, m: Milestone, c: Context) {
  const tasks = c.tasks.filter(t => t.projectId === p.id && t.milestoneId === m.id);
  const pending = tasks.filter(t => !t.done);
  const progress = phaseTaskCounts(tasks, m.id);
  const regular = progress.total - progress.done;
  const known = pending.filter(estimated);
  const minutes = known.reduce((n, t) => n + t.estimatedMinutes, 0);
  const waitingCount = pending.filter(waiting).length;
  const cards = p.deliverables.filter(d => d.milestoneId === m.id);
  const open = cards.filter(d => d.status !== 'delivered');
  const period = shiftIso(c.today, 6);
  const days = new Map<string, { start: number; end: number }[]>();
  for (const t of pending) {
    const d = calendarDate(t), slot = taskSlot(t);
    if (!d || !slot || d < c.today || d > period) continue;
    if (!days.has(d)) days.set(d, []);
    days.get(d)!.push(slot);
  }
  const booked = [...days.values()].reduce((sum, slots) =>
    sum + 1440 - gaps(slots.sort((a, b) => a.start - b.start), 0, 1440).reduce((n, s) => n + s.end - s.start, 0), 0);
  const missing = pending.length - known.length;
  const unscheduled = pending.filter(t => !t.scheduledDate).length;
  const review = open.filter(d => d.status === 'review').length;
  const rework = open.filter(d => d.status === 'rework').length;
  return [m.startDate + ' 至 ' + m.date, (p.attentionPause || p.status === 'blocked') && state(p, c),
    m.done && '已收尾', !m.done && !tasks.length && '未拆任务',
    !m.done && !pending.length && !open.length && (tasks.length || cards.length) && '待收尾',
    progress.total && `已完成 ${progress.done}/${progress.total} 项任务`,
    !tasks.length && !cards.length && '无交付物', open.length && `${open.length} 项未交付`,
    review && `${review} 项待验收`, rework && `${rework} 项返工`,
    regular && `未完成 ${regular} 项`, pending.length > regular && `周期 ${pending.length - regular} 项`,
    waitingCount && `等待 ${waitingCount} 项`, known.length && `明确估时 ${minutes} 分钟`, missing && `缺估时 ${missing} 项`,
    !missing && minutes && minutes <= 45 && !waitingCount && !open.length && !p.attentionPause && p.status === 'active' && '已知任务量较轻',
    pending.length && `七天内已排 ${booked} 分钟`, unscheduled && `未排期 ${unscheduled} 项`,
    m.goal && '目标「' + brief(m.goal) + '」', m.summary && '结论「' + brief(m.summary) + '」'].filter(Boolean).join('，');
}

export function phases(c: Context) {
  const end = shiftIso(c.today, 6);
  const sources = c.projects.flatMap(p => p.status === 'done' ? [] : p.milestones
    .filter(m => !m.done && m.date >= c.today && m.startDate <= end && (!c.phase || c.phase === m))
    .map(m => ({ ...source('phase', m, p.id, phaseDetail(p, m, c)), label: brief(p.title) + ' · ' + brief(m.title) })));
  return answerList(`${c.today} 至 ${end}，${c.projects.length} 个项目中有 ${sources.length} 个阶段仍在推进或即将开始。`,
    sources, '阶段工作量与个人空档分开看。各项目共用日程，估时和已排时间不相加。' + calendarScope(c));
}

export function diagnose(c: Context) {
  if (c.task) return taskDetail(c.task, c);
  if (c.projects.length !== 1) return response('请指明要看哪个项目，可以说项目名或上一次的序号。');
  const p = c.projects[0];
  const phase = c.phase ?? p.milestones.find(m => !m.done);
  const selected = c.target?.kind === 'deliverable' ? c.target.id : undefined;
  const work = projectWork(p, c.tasks, c.projects);
  const lines = [`${brief(p.title)} · ${state(p, c)}，${p.deadline ? p.deadline + ' 截止' : '未设截止日'}。已完成 ${work.done}/${work.total} 项。`];
  const sources = [source('project', p, p.id)];
  if (phase) {
    lines.push(`${brief(phase.title)} · ${phaseDetail(p, phase, c)}。`);
    sources.push(source('phase', phase, p.id));
  } else if (p.description) lines.push('目标「' + brief(p.description) + '」。');
  const cards = p.deliverables.filter(d => selected ? d.id === selected : d.status !== 'delivered' && (!c.phase || d.milestoneId === c.phase.id));
  for (const d of cards.slice(0, 3)) {
    const check = d.criteria.find(row => !row.checkedOn);
    lines.push([brief(d.title), DELIVERABLE_STATUS_LABEL[d.status], d.targetDate && d.targetDate + ' 到期',
      check && '待核对「' + brief(check.title) + '」', !d.criteria.length && '未写验收条件', d.outcomeNote && brief(d.outcomeNote)].filter(Boolean).join('，') + '。');
    sources.push(source('deliverable', d, p.id));
  }
  const wait = c.tasks.find(t => !t.done && waiting(t) && (!c.phase || t.milestoneId === c.phase.id));
  if (wait) {
    lines.push(`「${brief(wait.title)}」在等${waitReason(wait, c)}，先留到条件满足。`);
    sources.push(source('task', wait, p.id));
  }
  const next = choices(c).items[0];
  if (next) {
    lines.push(`可以先做「${next.label}」，${next.detail}。`);
    sources.unshift(next);
  } else if (p.status === 'active' && !p.attentionPause && !wait && !phase?.done) {
    if (cards.length) lines.push('建议先核对交付要求，再按截止日倒推，给验收留出时间。');
    else if (!c.tasks.some(t => !t.done && (!phase || t.milestoneId === phase.id)))
      lines.push('先明确本阶段要交什么，再拆出第一项可检查的任务。');
    else lines.push('当前没有可直接开始的任务，先核对排期。');
  }
  if (!c.phase?.done && p.status !== 'done') {
    lines.push('保留原日期时，时间不足就先缩小交付范围。仅提供建议，未修改计划。', calendarScope(c));
  }
  return response(lines.join('\n'), sources);
}

function taskDetail(t: Task, c: Context) {
  const next = choices(c).items[0];
  const p = c.projects.find(p => t.projectId === p.id);
  const fact = taskFactsFor(c, c.today)(t);
  const detail = [taskLabels[fact.board], !t.done && fact.waiting && '等待' + waitReason(t, c), p && state(p, c),
    fact.fromStep && '从「' + brief(fact.fromStep.title) + '」的子步骤转出',
    fact.deliverable && '支撑「' + brief(fact.deliverable.title) + '」',
    fact.scheduledDate && '已排 ' + fact.scheduledDate + (fact.scheduledEndDate ? ' 至 ' + fact.scheduledEndDate : ''),
    fact.dueDate && fact.dueDate + ' 截止',
    next?.detail || (estimated(t) ? `预估 ${t.estimatedMinutes} 分钟` : '未估时')].filter(Boolean).join('，');
  return response(brief(t.title) + '，' + detail + '。', [next ?? source('task', t, t.projectId, detail)]);
}

export function startDay(c: Context) {
  const health = projectFacts(c, c.now, true);
  const attention = computeAttention(health, c.tasks, c.today, 3);
  const { items, tip } = choices(c, 30);
  const picks: AssistantSource[] = [];
  function add(s: AssistantSource) {
    if (picks.length < 3 && !picks.some(a => a.projectId === s.projectId)) picks.push(s);
  }
  if (items.length) add(items[0]);
  for (const { health: h, reasons } of attention) {
    const p = h.project;
    const r = reasons[0];
    if (p.attentionPause && r.kind !== 'revisit') continue;
    const why = r.kind === 'stale' ? `已有 ${h.daysSinceActivity} 天没有新的任务、项目或专注记录` :
      r.kind === 'blocked' ? state(p, c) + '，可先放下' : brief(r.head + r.tail);
    const d = p.deliverables.find(d => d.id === r.deliverableId);
    const m = p.milestones.find(m => m.id === r.milestoneId);
    const task = c.tasks.find(t => t.id === r.taskId && t.projectId === p.id);
    add(task ? source('task', task, p.id, why) : source(d ? 'deliverable' : m ? 'phase' : 'project', d ?? m ?? p, p.id, why));
  }
  items.forEach(add);
  for (const t of c.tasks) {
    if (picks.length >= 3) break;
    if (t.done || !waiting(t) || (c.task && c.task !== t) || (c.phase && c.phase.id !== t.milestoneId)) continue;
    const p = c.projects.find(p => p.id === t.projectId);
    if (p?.status !== 'active' || p.attentionPause) continue;
    const when = t.followUpDate ? t.followUpDate + ' 跟进' : '等条件满足再继续';
    add(source('task', t, p.id, '等待' + waitReason(t, c) + '，' + when));
  }
  const rows = picks.map(s => {
    const p = c.projects.find(p => p.id === s.projectId);
    return p && s.kind !== 'task' && s.kind !== 'project' ? { ...s, label: brief(p.title) + ' · ' + s.label } : s;
  });
  return answerList(`${c.today} · 有 ${health.filter(h => h.project.status === 'active').length} 个推进中的项目。${tip}`,
    rows, (rows.length ? '' : '暂时没有需要优先关注的事项。') + calendarScope(c));
}

export function endDay(c: Context) {
  const onDay = (ts: number | null) => ts !== null && ts <= +c.now && isoDateOfTs(ts) === c.today;
  const tasks = c.tasks.filter(t => (!c.phase || t.milestoneId === c.phase.id) && (!c.task || t === c.task));
  const done = tasks.filter(t => t.done && onDay(t.completedAt));
  const sessions = c.focusSessions.filter(s => onDay(s.endedAt) && (!(c.task || c.phase) || tasks.some(t => t.id === s.taskId)));
  const sources: AssistantSource[] = [];
  const lines: string[] = [];
  if (done.length) {
    lines.push(`完成 ${done.length} 项，${done.map(t => brief(t.title)).join('、')}。`);
    sources.push(...done.map(t => source('task', t, t.projectId)));
  }
  if (sessions.length) {
    const facts = focusFacts(sessions, [c.today], 'ended');
    const manual = facts.manualSeconds / 60;
    lines.push(`专注 ${sessions.length} 次，共 ${facts.totalSeconds / 60} 分钟` +
      (manual ? `，含补记 ${manual} 分钟。` : '。'));
    sources.push(...sessions.map(s => source('session', { id: s.id, title: `专注 ${s.durationMinutes} 分钟` }, s.projectId)));
  }
  for (const p of c.projects) {
    const events = projectTimeline(p, c.activity ?? []).filter(e => e.date === c.today && e.at <= +c.now);
    for (const m of p.milestones) {
      if (c.task || !m.done || (c.phase && c.phase !== m)) continue;
      if (!events.some(e => e.object === 'phase' && e.objectId === m.id && e.action === 'finish')) continue;
      lines.push(`阶段「${brief(m.title)}」今天收尾。`);
      sources.push(source('phase', m, p.id));
    }
    for (const d of p.deliverables) {
      if (c.task && c.task.deliverableId !== d.id || c.phase && d.milestoneId !== c.phase.id) continue;
      const changes = events.filter(e => e.object === 'delivery' && e.objectId === d.id);
      if (!changes.length) continue;
      const versions = changes.filter(e => e.recordId).length;
      lines.push(`交付「${brief(d.title)}」${versions ? '新增 ' + versions + ' 个版本，' : '有变更，'}当前${DELIVERABLE_STATUS_LABEL[d.status]}。`);
      sources.push(source('deliverable', d, p.id));
    }
  }
  for (const n of c.notes) {
    if (!onDay(n.updatedAt) || c.task && !n.refs.some(r => r.kind === 'task' && c.task?.id === r.id) ||
      c.phase && !n.refs.some(r => r.kind === 'milestone' && c.phase?.id === r.id)) continue;
    lines.push(`更新了笔记「${brief(n.title)}」。`);
    sources.push(source('note', n, n.projectId));
  }
  if (!lines.length) lines.push('今天暂无可核实的完成、专注、交付或已选笔记更新记录。');
  const wait = tasks.find(t => !t.done && waiting(t));
  if (wait) {
    lines.push(`「${brief(wait.title)}」还在等${waitReason(wait, c)}。`);
    sources.push(source('task', wait, wait.projectId));
  }
  const next = choices(c, 30, shiftIso(c.today, 1), 0).items[0];
  if (next) {
    lines.push(`明天第一步可以从「${next.label}」开始，${next.detail ? next.detail + '，' : ''}开工前再核对日程。`);
    sources.push(next);
  }
  return response([c.today + ' 收工', ...lines].join('\n'), sources);
}
