import type { SandglassSnapshot } from './types';
import { context, response, type Context } from './assistant/context';
import { noteCatalogAnswer } from './assistant/notes';
import { historyAnswer } from './assistant/history';
import { calendarAnswer, duration, suggest } from './assistant/planning';
import { diagnose, endDay, inventory, phases, startDay } from './assistant/status';

export type AssistantSource = {
  kind: 'project' | 'phase' | 'task' | 'note' | 'deliverable' | 'review' | 'session';
  id: string;
  label: string;
  projectId?: string;
  line?: number;
  focus?: boolean;
  minutes?: number;
  action?: string;
  reason?: string;
  timing?: string;
  steps?: string[];
  detail?: string;
};

export type AssistantQuery = {
  question: string;
  projectIds?: string[];
  taskId?: string;
  phaseId?: string;
  noteIds?: string[];
  previous?: AssistantSource[];
  constraints?: string[];
  now?: Date;
};

export type AssistantAnswer = { text: string; sources: AssistantSource[]; list?: { heading: string; footer: string }; constraints?: string[] };

export function answerLocally(data: SandglassSnapshot, q: AssistantQuery): AssistantAnswer {
  const c = context(data, q);
  if ('text' in c) return c;
  const all = !q.projectIds && !c.task && !c.phase && c.projects.length === data.projects.length;
  const answer = noteCatalogAnswer(data, {
    projects: all ? [] : c.projects.map(p => p.id), overview: all, notes: q.noteIds ?? [],
    taskId: c.task?.id, phaseId: c.phase?.id,
  }, c.question) ?? answerQuestion(c);
  const restrictions = c.constraints.filter(rule => !rule.startsWith('可用 '));
  if (restrictions.length) {
    const detail = '本轮限制为' + restrictions.join('、') + '。';
    answer.text += '\n' + detail;
    if (answer.list) answer.list.footer = [answer.list.footer, detail].filter(Boolean).join('\n');
  }
  return { ...answer, constraints: c.constraints };
}

function answerQuestion(c: Context): AssistantAnswer {
  const q = c.question;
  if (/^(取消限制|清空限制|解除限制|取消约束)$/.test(q)) return response('已清空本轮限制。');
  if (/收工|今天.*(?:做了|完成了|干了|推进了|进展|收获|复盘)|今日(?:总结|复盘)/.test(q)) return endDay(c);
  if ((c.task || c.phase || c.projects.length === 1) && /(?:为什么|为何).*(?:不能|无法|开始|等待|阻塞|受阻|卡住)/.test(q)) return diagnose(c);
  if (/^查|^找|^搜|搜索|检索|查找|为什么|为何|原因|历史|笔记|复盘|上次.*(?:返工|记录|决定|没)/.test(q) ||
    (c.target && ['note', 'review', 'session'].includes(c.target.kind))) return historyAnswer(c);
  if (/阶段.*(?:空|负荷|轻|没排|未排|闲)|(?:空闲|哪些|未拆|没排).*阶段/.test(q)) return phases(c);
  if (/\d{1,2}:\d{2}\s*[-~—–到至]|哪天有空|日历|(?:这周|明天|周[一二三四五六日天]).*(?:有空|空档|空闲|可用时段|能插|排下)/.test(q)) return calendarAnswer(c);
  const minutes = duration(q);
  if (minutes !== undefined) {
    c.constraints = c.constraints.filter(rule => !rule.startsWith('可用 '));
    if (Number.isInteger(minutes) && minutes > 0 && minutes <= 1440) c.constraints.push(`可用 ${minutes} 分钟`);
    return suggest(c, minutes);
  }
  if (/空档|有空|空闲|可用时段|已排日程/.test(q)) return calendarAnswer(c);
  if (/开工|早安|早上好|重点关注|今天.*(?:先做|做什么|关注|重点|优先)/.test(q)) return startDay(c);
  if (/怎么排|怎么做|如何排|怎么安排|怎么规划|建议|进度|接着|上次停|下一步|截止|什么时候|调整|拆解|卡在哪/.test(q) ||
    c.target || c.task || c.phase) return diagnose(c);
  if (/项目|盘点|还有哪些|未启动|没启动|归档|规划中|进行中|推进中|受阻|阻塞/.test(q)) return inventory(c);
  if (/能做|做什么|做点什么|做哪|先做|空出/.test(q)) return suggest(c, 30);
  if (/修改|删除|写入|创建|新增|添加|安排|应用|撤销|提醒/.test(q)) return response('当前只提供查询和建议，没有修改记录或设置提醒。');
  if (q && q.length <= 32 && !/你好|您好|谢谢|你是谁|能干什么/.test(q)) return historyAnswer(c);
  return response('可以问我有哪些项目、哪些阶段比较空、30 分钟能做什么，或用关键词查找已授权记录。');
}
