import { noteText } from './notes';
import { matchNote } from '../noteFacts';
import { isoDateOfTs } from '../../utils/date';
import { projectTimeline } from '../activity';
import { deliveryVersions } from '../delivery';
import type { AssistantSource } from '../assistant';
import { answerList, clean, response, source, waitReason, waiting, type Context } from './context';

function keyword(c: Context) {
  const quote = /[「“"『]([^」”"』]+)[」”"』]/.exec(c.question);
  if (quote) return quote[1].trim();
  let q = c.question;
  for (const p of c.projects) if (q.length > p.title.length) q = q.replace(p.title, '');
  return q.replace(/第\s*(?:\d+|[一二两三四五六七八九十])\s*(?:个|项|条|件)/g, '')
    .replace(/请|帮我|查一下|查找|搜一下|搜索|检索|找找|找一下|看看|回顾|为什么|为何|怎么回事|之前|上次|当时|这次|最后|原因|相关|历史|记录|复盘|笔记|这个项目|这个任务|这个阶段|哪里|提到过?|有没有|说了什么|怎么说|怎么写|是什么|里的?|关于|是否|一下|[，。？！,?!：:\s]/g, '')
    .replace(/^[查搜找的]|[的呢吗]$/g, '');
}

// 仅对可回跳的当前对象取短片段，历史事件不展开材料、旧引用标题、关联方或变更参数。
export function historyAnswer(c: Context) {
  const term = keyword(c).toLowerCase();
  const hits: { ref: AssistantSource; score: number; date: string; snippet: string }[] = [];
  const target = c.target;
  const reason = /为什么|原因|为何/.test(c.question);
  const notesOnly = /笔记/.test(c.question);
  const reviewOnly = /复盘/.test(c.question);
  function add(ref: AssistantSource, body: string, date: string, direct = false) {
    if (notesOnly && ref.kind !== 'note' || reviewOnly && ref.kind !== 'review') return;
    if (target && ['note', 'review', 'session'].includes(target.kind) && (target.kind !== ref.kind || target.id !== ref.id)) return;
    if (!term && !direct && !notesOnly && !reviewOnly && !target && !reason && !/历史|上次|记录/.test(c.question)) return;
    const note = ref.kind === 'note';
    const hit = matchNote(ref.label, note ? noteText(body) : clean(body), term, note ? 120 : 88);
    if (!hit || (!hit.inText && !hit.inTitle)) return;
    const score = (direct ? 4 : 0) + (hit.inTitle ? 2 : 0) + Number(hit.inText);
    hits.push({ ref: note ? { ...ref, line: hit.line } : ref, score, date, snippet: hit.snippet });
  }

  const task = c.task;
  const phase = c.phase?.id ?? task?.milestoneId;
  const deliveryId = target?.kind === 'deliverable' ? target.id : task?.deliverableId;
  for (const n of c.notes) {
    const direct = n.refs.some(r => r.kind === 'task' ? r.id === task?.id :
      r.kind === 'milestone' ? r.id === phase : r.id === deliveryId);
    add(source('note', { id: n.id, title: noteText(n.title) }, n.projectId), n.content, isoDateOfTs(n.updatedAt), direct);
  }
  for (const r of c.dailyReviews) {
    add(source('review', { id: r.date, title: r.date + ' 复盘' }),
      [r.winNote, r.blockerNote, r.nextStepNote].filter(Boolean).join('。'), r.date);
  }
  for (const t of c.tasks) {
    if (task && task !== t || phase && t.milestoneId !== phase) continue;
    const info = [t.notes, !t.done && waiting(t) && '等待' + waitReason(t, c)].filter(Boolean).join('。');
    add(source('task', t, t.projectId), info, isoDateOfTs(t.updatedAt), t === task);
  }
  for (const p of c.projects) {
    if (!phase && !task) add(source('project', p, p.id),
      [p.description, p.resumeNote, p.status === 'blocked' && p.blockedReason].filter(Boolean).join('。'), isoDateOfTs(p.updatedAt));
    for (const m of p.milestones) {
      if (phase && phase !== m.id) continue;
      add(source('phase', m, p.id), [m.summary, m.goal].filter(Boolean).join('。'), '', phase === m.id);
    }
    const timeline = projectTimeline(p, c.activity ?? []);
    for (const d of p.deliverables) {
      if (deliveryId ? d.id !== deliveryId : phase && phase !== d.milestoneId) continue;
      const ref = source('deliverable', d, p.id);
      const direct = d.id === deliveryId || d.milestoneId === phase;
      for (const e of timeline) {
        if (e.object !== 'delivery' || e.objectId !== d.id || !e.note || e.action === 'remove') continue;
        add(ref, (e.action === 'reject' ? '返工 ' : '') + e.note, e.date, direct);
      }
      add(ref, (d.status === 'rework' ? '返工 ' : '') + d.outcomeNote, isoDateOfTs(d.updatedAt), direct);
      for (const { record, version, date } of deliveryVersions(d, c.now)) {
        add(ref, `第 ${version} 版「${record.title}」${record.note}`, date ?? '', direct);
      }
    }
  }
  if (target?.kind === 'session') {
    const s = c.focusSessions.find(s => s.id === target.id)!;
    add(source('session', { id: s.id, title: '专注' }, s.projectId), `记录 ${s.durationMinutes} 分钟`, isoDateOfTs(s.endedAt), true);
  }
  hits.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  const picked: AssistantSource[] = [];
  for (const { ref, snippet, date } of hits) {
    if (picked.some(r => r.id === ref.id && r.kind === ref.kind && r.projectId === ref.projectId)) continue;
    const current = ref.kind === 'deliverable' && c.projects.find(p => p.id === ref.projectId)?.deliverables.find(d => d.id === ref.id);
    const detail = [date, ref.line && '第 ' + ref.line + ' 行', snippet && '「' + snippet + '」', current && current.status === 'rework' && '当前需返工'].filter(Boolean).join(' · ');
    picked.push({ ...ref, detail });
    if (picked.length === 5) break;
  }
  if (!picked.length) return response('当前授权记录里没有找到匹配依据。可以换个关键词，或明确选择相关笔记。');
  return answerList(reason ? '以下是关联记录，具体原因仍需核对原文。' : '找到以下记录。', picked);
}
