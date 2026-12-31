import { Insight, type Analysis } from './Insight';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronDown, Clock3, Copy, FileText, Flag, FolderClosed, NotebookPen, Package, Paperclip, Play, Search, SquareCheckBig, Undo2 } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { timerIsActive } from '../../platform/timerService';
import { locate, prepareTurn } from '../../assistant/answer';
import { emptyText, entries, exists, visit, type Entry, type RecordSource } from '../../assistant/evidence';
import type { Turn } from '../../assistant/topics';
import type { AssistantSource } from '../../domain/assistant';
import { duration } from '../../domain/assistant/planning';
import { useAssistant } from '../../assistant/state';
import { MarkdownText } from '../MarkdownText';

const icons = { project: FolderClosed, phase: Flag, task: SquareCheckBig, note: FileText, deliverable: Package, review: NotebookPen, session: Clock3 };
type Props = {
  restore?: () => void; analysis?: Analysis; split?: (s: AssistantSource) => void; shorten?: () => void; superseded?: boolean;
  turn: Turn; prior?: Turn; follow?: (s: AssistantSource) => void; walk?: (turn: Turn, i: number, list?: Entry[]) => void;
};

/** 一颗点一分钟，超过一小时按比例合并 */
function TimeDots({ minutes, steps }: { minutes: number; steps?: string[] }) {
  const edge = Math.max(1, Math.round(minutes / 5));
  const parts = minutes < 5 ? [minutes] : [edge, minutes - edge * 2, edge];
  const labels = steps && steps.length >= 2 ? [steps[0], steps[1], '记录结果'] : ['准备材料', steps?.[0] || '推进任务', '记录结果'];
  const unit = Math.ceil(minutes / 60);
  return <div className="as-dots" aria-label={minutes + ' 分钟分配'}>
    <div aria-hidden>{parts.flatMap((n, i) => Array.from({ length: Math.max(1, Math.round(n / unit)) }, (_, j) => <i key={i + '-' + j} data-part={parts.length === 1 ? 1 : i}/>))}</div>
    <p>{parts.map((n, i) => <span key={i} title={labels[i]}><i data-part={parts.length === 1 ? 1 : i}/><b>{parts.length === 1 ? '专注' : labels[i]}</b><small>{n} 分钟</small></span>)}</p>
  </div>;
}
function CopyReply({ turn }: { turn: Turn }) {
  const copy = async () => {
    const { showToast } = useSandglassStore.getState();
    try { await navigator.clipboard.writeText(turn.text); showToast('已复制回复'); }
    catch { showToast('无法写入剪贴板，请选中文字复制'); }
  };
  return <button className="as-icon as-copy" title="复制回复" aria-label="复制回复" onClick={() => void copy()}><Copy size={14}/></button>;
}

function useFocus(turn: Turn, prior: Turn | undefined, s?: RecordSource) {
  return async () => {
    const data = useSandglassStore.getState();
    if (!s || timerIsActive(data.timer)) return;
    const fresh = prepareTurn(data, turn.scope, turn.question, prior);
    const option = fresh.sources.find(row => row.kind === 'task' && row.id === s.id && row.focus);
    if (!option || option.minutes !== s.minutes) {
      data.showToast('任务状态有变化，请重新提问'); return;
    }
    await data.startFocus(s.id, 'pomodoro', option.minutes, data.timer.revision);
    if (timerIsActive(useSandglassStore.getState().timer)) useAssistant.getState().hide(true);
  };
}

/** 可以直接开工的一项 */
function Suggestion({ turn, prior, source: s, shorten, split, restore }: Props & { source: AssistantSource }) {
  const available = useSandglassStore(data => !!locate(data, s));
  const busy = useSandglassStore(data => timerIsActive(data.timer));
  const focus = useFocus(turn, prior, s);
  if (!available) return <p className="as-text">「{s.label}」已移除，可以重新提问</p>;
  return <div className="as-suggestion">
    <button className="as-subject" title="打开任务" onClick={() => { if (visit(s)) useAssistant.getState().hide(true); }}>{s.action || s.label}<ArrowUpRight size={14} /></button>
    <p>{s.timing}{s.action ? '从「' + s.label + '」开始。' : ''}{s.reason || s.detail}</p>
    <TimeDots minutes={s.minutes!} steps={s.steps} />
    <div className="as-response-actions">
      {!busy && <button className="as-primary" onClick={() => void focus()} aria-label={'专注 ' + s.minutes + ' 分钟'}>开始专注 {s.minutes} 分钟</button>}
      {restore && <button className="as-action" onClick={restore}><Undo2 size={14}/>改回 {prior?.sources[0]?.minutes} 分钟</button>}
      {!restore && s.minutes! > 15 && shorten && <button className="as-action" onClick={shorten}>只剩 15 分钟</button>}
      {split && <button className="as-action" onClick={() => split(s)}>拆成步骤</button>}
    </div>
  </div>;
}

function Evidence({ turn, prior, entry, index, follow, superseded, walk }: Props & { entry: Entry; index: number }) {
  const s = entry.source;
  const available = useSandglassStore(data => !!s && !entry.cleared && exists(data, s));
  const busy = useSandglassStore(data => timerIsActive(data.timer));
  const focus = useFocus(turn, prior, s);
  if (!s) return <li className="as-evidence" data-zero><Search size={13}/><span className="as-found"><b>{entry.look}</b><small>{emptyText[entry.status ?? 'empty']}</small></span></li>;
  const Icon = icons[s.kind as AssistantSource['kind']];
  const note = entry.cleared ? '' : available ? s.detail : '已移除';
  return <li className="as-evidence">
    <button className="as-source" disabled={!available} title={entry.look ?? s.detail}
      onClick={() => { if (walk) walk(turn, index); else if (visit(s)) useAssistant.getState().hide(true); }}>
      <em>{entry.number}</em><Icon size={13}/><span className="as-found"><b>{s.label}</b>{note && <small>{note}</small>}</span>
    </button>
    {follow && available && (s.kind === 'project' || s.kind === 'phase') &&
      <button className="as-action" onClick={() => follow(s as AssistantSource)} title={'只看' + s.label}>追问</button>}
    {!superseded && s.focus && s.kind === 'task' && available && !busy &&
      <button className="as-action" onClick={() => void focus()}><Play size={12} />{s.minutes ? '专注 ' + s.minutes + ' 分钟' : '开始专注'}</button>}
  </li>;
}

export function Exchange({ question, streaming, children }: { question: string; streaming?: boolean; children: ReactNode }) {
  return <article className={streaming ? 'as-turn as-stream' : 'as-turn'}>
    <div className="as-msg-user"><div className="as-bubble-user">{question}</div></div>
    <div className="as-msg-assistant">{children}</div>
  </article>;
}

export const Reply = memo(function Reply({ restore, analysis, turn, prior, follow, shorten, split, superseded, walk }: Props) {
  const [limit, more] = useState(6);
  const [first] = turn.sources;
  const timed = !!duration(turn.question) && first?.focus && first.minutes;
  const list = useMemo(() => entries(turn), [turn]);
  const checked = !!turn.steps?.length;
  const cite = useMemo(() => checked ? { numbers: new Set(turn.citations?.map(c => c.number)),
    open: walk && ((n: number) => walk(turn, list.findIndex(e => e.number === n))) } : undefined, [checked, turn, list, walk]);
  const rows = list.length > 0 && <ol className="as-notes" aria-label="依据">
    {list.slice(0, limit).map((entry, i) => timed && !i ? null : <Evidence key={i} turn={turn} prior={prior} entry={entry} index={i} follow={follow}
      superseded={superseded} walk={walk}/>)}
    {list.length > limit && <li><button className="as-action" onClick={() => more(n => n + 10)}>再看 {Math.min(10, list.length - limit)} 条</button></li>}
  </ol>;
  const actions = turn.sources.some(s => s.focus);
  // 限时推荐只有一张专注卡片，不需要逐处看。
  const start = useSandglassStore(data => walk && !timed ? list.findIndex(e => e.source && !e.cleared && exists(data, e.source)) : -1);
  const tour = start >= 0 && <button className="as-action as-walk" title="折成底部一行，在原页面标出这些记录" onClick={() => walk!(turn, start)}>在工作台{list.length > 1 && '逐处'}看</button>;
  // 查证过的依据直接列出。随问题附上的资料只是参考，收在一行里。
  const basis = checked ? rows : (list.length > (timed ? 1 : 0) || turn.local && turn.scope.projects.length > 0) && <details className="as-basis">
    <summary>{timed ? '其他可做的 ' + (list.length - 1) + ' 项' : list.length ? '参考了 ' + list.length + ' 条记录' : '本机参考'}<ChevronDown size={13}/></summary>
    {turn.local && !list.length ? <p className="as-text">{turn.local}</p> : rows}
  </details>;
  // 历史只留问题与参考标记，查证步骤随回答一起清掉，没有可复制的内容。
  const unsaved = !!turn.attachedMaterial && !turn.steps;
  const text = unsaved ? <p className="as-text as-unsaved">{turn.text}</p> : turn.model && <div className="as-markdown"><MarkdownText file text={turn.text} cite={cite}/></div>;
  return <Exchange question={turn.question}>
    {turn.report ? <>
      <Insight query={turn.report} scope={turn.scope} analysis={analysis} walk={walk && ((i, list) => walk(turn, i, list))}/>
      {turn.model && <div className="as-analysis-output">{text}
        <details className="as-basis"><summary>{turn.model} · 分析时的汇总<ChevronDown size={13}/></summary><p>{turn.analysisSummary}</p></details>
      </div>}
    </> : timed && superseded ? <details className="as-basis">
      <summary>之前的 {first.minutes} 分钟安排<ChevronDown size={13}/></summary>
      {text}<p>{first.label}</p><p>{first.detail}</p>
      <TimeDots minutes={first.minutes!} steps={first.steps}/>
    </details> : <>
      {text}
      {timed ? <Suggestion turn={turn} prior={prior} source={first} shorten={shorten} restore={restore} split={split}/> :
        !turn.model && (turn.list ? <><p className="as-lead">{turn.list.heading}</p>{rows}<p className="as-foot">{turn.list.footer}</p></> :
          <><div className="as-text">{turn.text}</div>{actions && rows}</>)}
      {!checked && (turn.model || timed || !turn.list && !actions) ? basis && <div className="as-refs">{basis}{tour}</div> : <>{checked && basis}{tour}</>}
    </>}
    {turn.attachedMaterial && <p className="as-material"><Paperclip size={13}/><span className="min-w-0 break-words">本轮曾参考本地资料《{turn.attachedMaterial.label}》（用完已清除，未保存正文）</span></p>}
    <div className="as-byline">
      <span className="truncate">{turn.model || (turn.report ? '本机统计' : '本机规则')}</span>
      <time title={new Date(turn.time).toLocaleString('zh-CN')}>{new Date(turn.time).toTimeString().slice(0, 5)}</time>
      {!unsaved && (!turn.report || turn.model) && <CopyReply turn={turn}/>}
    </div>
  </Exchange>;
});
