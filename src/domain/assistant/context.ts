import type { AssistantAnswer, AssistantQuery, AssistantSource } from '../assistant';
import { TASK_BOARD_LABEL, type Milestone, type Project, type SandglassSnapshot, type Task } from '../types';
import { todayIso } from '../../utils/date';
import { phaseName } from '../phase';
import { planTaskIndex } from '../timePlan';
import { waitTarget } from '../waiting';
export { isWaiting as waiting } from '../workFacts';

export type Context = Pick<SandglassSnapshot, 'projects' | 'tasks' | 'notes' | 'dailyReviews' | 'focusSessions' | 'activity'> & {
  now: Date;
  today: string;
  question: string;
  partial: boolean;
  calendar: Task[];
  phase?: Milestone;
  task?: Task;
  target?: AssistantSource;
  constraints: string[];
};

// 仅摘录允许的文字字段。路径可能贴在标题或任意一行文字里，包括带空格的文件名。
export function clean(value: string) {
  return value.replace(/(?:file:|https?:|sandglass:|[a-z]:[\\/]|\\|(?<!\d)\/(?=\S)|\/(?![\d\s])|%2f|%5c)[^\n。；，]*/gi, '…')
    .replace(/\s+/g, ' ').trim();
}

// 「官网改版」中包含「官网」。同一段文字只匹配最长的项目名。
export function namedProjects(projects: Project[], question: string) {
  const matches = projects.filter(p => p.title && question.includes(p.title));
  return matches.filter(p => !matches.some(other => other.title !== p.title && other.title.includes(p.title) &&
    !question.replaceAll(other.title, '').includes(p.title)));
}
export const brief = (value: string, size = 60) => {
  const safe = clean(value);
  return safe.length > size ? safe.slice(0, size) + '…' : safe;
};
export const source = (kind: AssistantSource['kind'], item: { id: string; title: string }, projectId?: string | null,
  detail?: string): AssistantSource => ({
  kind, id: item.id, label: brief(item.title) || '未命名', projectId: projectId ?? undefined, detail,
});
export const response = (text: string, sources: AssistantSource[] = []): AssistantAnswer => ({ text, sources });
export function answerList(heading: string, sources: AssistantSource[], footer = ''): AssistantAnswer {
  const lines = sources.map((s, i) => (i + 1) + '. ' + s.label + (s.detail ? ' · ' + s.detail : ''));
  return { text: [heading, ...lines, footer].filter(Boolean).join('\n'), sources, list: { heading, footer } };
}
export const estimated = (t: Task) => t.estimateSource === 'manual' && Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0;
// 任务核验和交付物验收分别表述，底层状态码仍为 review。
export const taskLabels = { ...TASK_BOARD_LABEL, review: '待核验' };
export function waitReason(t: Task, c: Context) {
  // waitingFor 可能是其他项目的关联标题快照。有关联时只解析当前获准的目标。
  if (t.waitingOn) return brief(waitTarget(t.waitingOn, c.tasks, c.projects)?.title || '前置事项');
  return brief(t.waitingFor || '回复');
}

function restrictions(q: AssistantQuery, projects: Project[]) {
  const text = /取消限制|清空限制|解除限制|取消约束/.test(q.question) ? '' : [...q.constraints ?? [], q.question].join('，');
  // 不把上一轮的原话直接送回，尤其是授权已移除的项目名。
  const rules: string[] = text.match(/(?:截止日?期?|上线日期|日期)(?:不动|别动|不变)|(?:不要|别|不)改(?:截止日?期?|日期)|只(?:加|做|排)[一二两三四五六七八九十\d]+项|(?:不要|不)加班|周[一二三四五六日天]前(?:上线|交付|完成)|只看有估时的任务/g) ?? [];
  for (const p of projects) {
    if (!p.title) continue;
    if (text.includes(p.title + '别动') || text.includes(p.title + '不动')) rules.push('别动' + brief(p.title));
    for (const prefix of ['只看', '跳过', '别动', '不要动']) {
      if (text.includes(prefix + p.title)) rules.push(prefix + brief(p.title));
    }
  }
  const budget = q.constraints?.find(s => /^可用 \d{1,4} 分钟$/.test(s));
  if (text && budget) rules.push(budget);
  return [...new Set(rules)];
}

export function context(data: SandglassSnapshot, q: AssistantQuery): Context | AssistantAnswer {
  const now = q.now ?? new Date();
  const question = q.question.normalize('NFKC').trim();
  const allowed = q.projectIds === undefined ? undefined : new Set(q.projectIds);
  const authorized = data.projects.filter(p => !allowed || allowed.has(p.id));
  const byProject = new Map(authorized.map(p => [p.id, p]));
  const visible = (pid: string | null) => pid === null ? !allowed : byProject.has(pid);
  const calendar = data.tasks.filter(t => visible(t.projectId) && !t.personalTodoLane && byProject.get(t.projectId ?? '')?.status !== 'done');
  const tasks = data.tasks.filter(t => !t.personalTodoLane &&
    (visible(t.projectId) || (t.projectId === null && t.id === q.taskId)));
  const unique = planTaskIndex(tasks);
  // 单独引用笔记时，仅授予笔记本身，不能借笔记跳到所属项目。
  const notesOnly = allowed?.size === 0 && !q.taskId && !q.phaseId;
  const notes = q.noteIds?.length ? data.notes.filter(n => q.noteIds!.includes(n.id) && (notesOnly || !n.projectId || visible(n.projectId))) : [];
  const constraints = restrictions(q, authorized);
  const unavailable = () => ({ ...response('这项记录已不可用或不在当前授权范围内，请重新选择。'), constraints });
  const ambiguous = () => ({ ...response('请指明是哪个项目或阶段，或选择上次回答中的一项。'), constraints });
  let projects = authorized.filter(p => !['跳过', '别动', '不要动'].some(prefix => constraints.includes(prefix + brief(p.title))));
  const only = constraints.filter(r => r.startsWith('只看') && r !== '只看有估时的任务');
  if (only.length) projects = projects.filter(p => only.includes('只看' + brief(p.title)));

  // 序号针对当时的顺序。先取原 ID，再核对所选项目、权限与记录，绝不使用旧标签和摘要。
  const prior = q.previous ?? [];
  const ordinal = /第\s*(\d+|[一二两三四五六七八九十])\s*(?:个|项|条|阶段|件)/.exec(question);
  const position = ordinal ? Number(ordinal[1]) || '零一二三四五六七八九十'.indexOf(ordinal[1].replace('两', '二')) : 0;
  const history = /搜索|查找|^查|笔记|历史|为什么|原因|上次|复盘|记录/.test(question);
  const named = projects.filter(p => p.title && question.includes(p.title) && !question.includes('只看' + p.title));
  const alias = !history && /怎么排|如何排|怎么做|怎么安排|进度|怎么规划/.test(question)
    ? /(?:^|说说|看看|一下|，|,)([^，,。？?]{2,12}?)(?:项目)?(?:怎么|如何|进度)/.exec(question)?.[1] : undefined;
  const matches = named.length ? named : alias && !/这个|那个|当前|这个项目/.test(alias)
    ? projects.filter(p => p.title.startsWith(alias)) : [];
  if (matches.length > 1) return ambiguous();
  if (alias && !matches.length && !ordinal && !q.phaseId && !q.taskId &&
    !/项目|今天|现在|这个|那个|当前|阶段|刚才|接下来|一下|你|我|建议|^再|^它/.test(alias)) return unavailable();
  const sameProject = prior[0]?.projectId && prior.every(s => s.projectId === prior[0].projectId);
  const refer = /这个|上一个|刚才|那[项个]|这[项个]|^它|^再来|^接着|^怎么排|^怎么做/.test(question) ||
    (sameProject && /^那.*阶段/.test(question));
  let target = ordinal ? prior[position - 1] : undefined;
  if (ordinal && !target) return unavailable();
  if (!target && !matches.length && refer && prior.length && !q.phaseId && !q.taskId) {
    if (prior.length === 1) target = prior[0];
    else if (sameProject && prior[0].projectId && !/这[个项](任务|阶段)|这项/.test(question)) {
      const p = byProject.get(prior[0].projectId);
      if (!p) return unavailable();
      target = source('project', p, p.id);
    } else return ambiguous();
  }
  const taskId = q.taskId ?? (target?.kind === 'task' ? target.id : undefined);
  const task = taskId ? unique.get(taskId) : undefined;
  if (taskId && !task) return unavailable();
  const pid = notesOnly && target?.kind === 'note' ? undefined :
    matches[0]?.id ?? task?.projectId ?? target?.projectId ?? (target?.kind === 'project' ? target.id : undefined);
  if (pid) projects = projects.filter(p => p.id === pid);
  if ((pid && projects.length !== 1) || (task && task.projectId !== (pid ?? null)) ||
    (target?.projectId && target.projectId !== pid && !(notesOnly && target.kind === 'note'))) return unavailable();
  let phaseId = q.phaseId ?? (target?.kind === 'phase' ? target.id : undefined);
  if (!phaseId && !history && question.includes('阶段')) {
    const phases = projects.flatMap(p => p.milestones.filter(m => {
      const title = phaseName(m.title);
      return title && (question.includes(title + '阶段') || question.includes('阶段「' + title + '」'));
    }).map(m => ({ p, m })));
    if (phases.length > 1) return ambiguous();
    if (phases.length) {
      projects = [phases[0].p];
      phaseId = phases[0].m.id;
    }
  }
  if (phaseId) projects = projects.filter(p => p.milestones.some(m => m.id === phaseId));
  if (phaseId && projects.length > 1) return ambiguous();
  const phase = phaseId ? projects[0]?.milestones.find(m => m.id === phaseId) : undefined;
  if (phaseId && (!phase || (task && task.milestoneId !== phase.id))) return unavailable();

  const ids = new Set(projects.map(p => p.id));
  const global = !allowed && !pid && !phase && !task && !only.length && projects.length === authorized.length;
  const included = (id: string | null) => id === null ? global || task?.projectId === null : ids.has(id);
  const selectedNotes = notesOnly ? notes : notes.filter(n => n.projectId ? ids.has(n.projectId) : !pid && !phase && !task);
  const focusSessions = data.focusSessions.filter(s => included(s.projectId) && s.endedAt <= +now && s.durationMinutes > 0 &&
    (!s.taskId || !unique.has(s.taskId) || unique.get(s.taskId)?.projectId === s.projectId));
  if (target) {
    if (target.kind === 'project' && target.id !== pid ||
        target.kind === 'task' && target.id !== task?.id ||
        target.kind === 'phase' && target.id !== phase?.id ||
        target.kind === 'note' && !selectedNotes.some(n => n.id === target.id) ||
        target.kind === 'deliverable' && !projects.some(p => p.deliverables.some(d => d.id === target.id)) ||
        target.kind === 'review' && (!global || !data.dailyReviews.some(r => r.date === target.id)) ||
        target.kind === 'session' && !focusSessions.some(s => s.id === target.id)) return unavailable();
  }
  return { now, today: todayIso(now), question, projects, calendar, partial: !!allowed, constraints, phase, task: task ?? undefined, target,
    tasks: tasks.filter(t => included(t.projectId)), notes: selectedNotes, focusSessions,
    dailyReviews: global ? data.dailyReviews : [], activity: data.activity?.filter(e => !!e.projectId && ids.has(e.projectId) && e.at <= +now) };
}
