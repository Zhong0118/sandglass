import { Insight, type Analysis } from './Insight';
import { memo, useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronDown, Clock3, Copy, Play, FolderClosed, FileText, ListChecks, Undo2 } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { timerIsActive } from '../../platform/timerService';
import { locate, prepareTurn } from '../../assistant/answer';
import { isoDateOfTs } from '../../utils/date';
import type { Turn } from '../../assistant/topics';
import type { AssistantSource } from '../../domain/assistant';
import { duration } from '../../domain/assistant/planning';
import { useAssistant } from '../../assistant/state';
import { MarkdownText } from '../MarkdownText';

type Props = { restore?: () => void; analysis?: Analysis; split?: (s: AssistantSource) => void; shorten?: () => void; superseded?: boolean; turn: Turn; prior?: Turn; follow?: (s: AssistantSource) => void };
function TimeStrip({ minutes, steps }: { minutes: number; steps?: string[] }) {
  const edge = Math.max(1, Math.round(minutes / 5));
  const parts = minutes < 5 ? [minutes] : [edge, minutes - edge * 2, edge];
  const labels = steps && steps.length >= 2 ? [steps[0], steps[1], '记录结果'] : ['准备材料', steps?.[0] || '推进任务', '记录结果'];
  return <div className="as-strip" aria-label={minutes + ' 分钟分配'}>
    {parts.map((n, i) => <span key={i} style={{ flexGrow: n }} aria-hidden>
      {Array.from({ length: Math.max(1, Math.round(n / Math.ceil(minutes / 30))) }, (_, j) => <i key={j}/>)}
    </span>)}
    <div>{parts.map((n, i) => <span key={i} title={labels[i]}><b>{parts.length === 1 ? '专注' : labels[i]}</b> <small>{n} 分钟</small></span>)}</div>
  </div>;
}
function CopyReply({ turn }: { turn: Turn }) {
  const copy = async () => {
    const { showToast } = useSandglassStore.getState();
    try { await navigator.clipboard.writeText(turn.text); showToast('已复制回复'); }
    catch { showToast('无法写入剪贴板，请选中文字复制'); }
  };
  return <button className="as-icon as-copy" title="复制回复" aria-label="复制回复" onClick={() => void copy()}><Copy size={15}/></button>;
}

function Evidence({ turn, prior, source: s, index, follow, featured, shorten, split, restore, superseded }: Props & { featured?: boolean; source: AssistantSource; index: number }) {
  const available = useSandglassStore(data => !!locate(data, s));
  const busy = useSandglassStore(data => timerIsActive(data.timer));
  function visit() {
    const data = useSandglassStore.getState();
    if (!locate(data, s)) return;
    useAssistant.getState().hide(true);
    switch (s.kind) {
      case 'project': data.openProject(s.id); break;
      case 'phase': data.openProject(s.projectId!, s.id, 'milestones'); break;
      case 'task': data.openRecord('task', s.id); break;
      case 'note': data.openNote(s.id); break;
      case 'deliverable': data.openDeliverable(s.projectId!, s.id); break;
      case 'review':
      case 'session':
        data.setReviewTab('day');
        data.openReview('day', s.kind === 'review' ? s.id : isoDateOfTs(data.focusSessions.find(v => v.id === s.id)!.endedAt));
        data.jumpTo('telemetry');
        break;
    }
  }
  async function focus() {
    const data = useSandglassStore.getState();
    if (timerIsActive(data.timer)) return;
    const fresh = prepareTurn(data, turn.scope, turn.question, prior);
    const option = fresh.sources.find(row => row.kind === 'task' && row.id === s.id && row.focus);
    if (!option || option.minutes !== s.minutes) {
      data.showToast('任务状态有变化，请重新提问'); return;
    }
    await data.startFocus(s.id, 'pomodoro', option.minutes, data.timer.revision);
    if (timerIsActive(useSandglassStore.getState().timer)) useAssistant.getState().hide(true);
  }
  if (featured && available && s.minutes) {
    return <div className="as-suggestion">
      {turn.model && <div className="as-origin">本机可执行的安排</div>}
      <button className="as-subject" onClick={visit}>{s.action || s.label}<ArrowUpRight size={15} /></button>
      <p>{s.timing}{s.action ? '从「' + s.label + '」开始。' : ''}{s.reason || s.detail}</p>
      <TimeStrip minutes={s.minutes} steps={s.steps} />
      <div className="as-response-actions">
        {!busy && <button className="as-primary" onClick={() => void focus()} aria-label={'专注 ' + s.minutes + ' 分钟'}>
          <Play fill="currentColor" size={13} />开始专注 · {s.minutes} 分钟
        </button>}
        {split && <button className="as-action" onClick={() => split(s)}>拆成步骤</button>}
        {restore && <button className="as-action" onClick={restore}><Undo2 size={14}/>改回 {prior?.sources[0]?.minutes} 分钟</button>}
        {!restore && s.minutes > 15 && shorten && <button className="as-action" onClick={shorten}><Clock3 size={14} />只剩 15 分钟</button>}
        <CopyReply turn={turn}/>
      </div>
    </div>;
  }
  return <div className="as-evidence">
    <button className="flex min-w-0 flex-1 items-baseline gap-2 text-left" onClick={visit} title={s.detail} disabled={!available}>
      <span className="shrink-0 whitespace-nowrap text-[var(--ink-muted)]">{index + 1}.</span>
      <span className="min-w-0">
        <span className="font-medium text-[var(--ink-primary)]">{s.label} {available ? <ArrowUpRight className="inline-block" size={12} /> : '已移除'}</span>
        {(turn.list || s.line) && s.detail && <span className="mt-0.5 block text-xs text-[var(--ink-muted)]">{s.detail}</span>}
      </span>
    </button>
    {follow && available && (s.kind === 'project' || s.kind === 'phase') &&
      <button className="as-action" onClick={() => follow(s)} title={'只看' + s.label}>追问</button>}
    {!superseded && s.focus && s.kind === 'task' && available && !busy &&
      <button className="as-action" onClick={() => void focus()}><Play size={12} />{s.minutes ? '专注 ' + s.minutes + ' 分钟' : '开始专注'}</button>}
  </div>;
}

export const Reply = memo(function Reply({ restore, analysis, turn, prior, follow, shorten, split, superseded }: Props) {
  const [limit, more] = useState(5);
  const [first] = turn.sources;
  const timed = !!duration(turn.question) && first?.focus && first.minutes;
  const rows = <>{turn.sources.slice(0, limit).map((s, i) =>
    <Evidence superseded={superseded} turn={turn} prior={prior} key={i} source={s} index={i} follow={follow} />)}
    {turn.sources.length > limit && <button className="sg-link mt-1" onClick={() => more(n => n + 10)}>
      再看 {Math.min(10, turn.sources.length - limit)} 项
    </button>}
  </>;
  const actions = turn.sources.some(s => s.focus);
  const hasDetails = turn.sources.length > 0 || turn.local && turn.scope.projects.length > 0;
  const intro = turn.steps?.length ? <details className="as-basis">
    <summary>查证依据 · {turn.steps.length} 处<ChevronDown size={13}/></summary>
    {turn.steps.map(step => <div key={step.index} className="as-basis-rows">
      <div className="as-origin">{step.summary}
        {step.status !== 'ok' && ' · ' + { empty: '没有记录', unauthorized: '这部分没有开放', unavailable: '数据还没加载' }[step.status]}
      </div>
      {step.sources.map(s => s.cleared ?
        <button key={s.number} disabled>{s.number}. {s.label}</button> :
        <Evidence turn={turn} prior={prior} key={s.number} source={s} index={s.number - 1} follow={follow}/>)}
    </div>)}
  </details> : hasDetails && <details className="as-basis">
    <summary>
      <span className="as-source-icons" aria-hidden>
        {turn.sources.some(s => s.projectId || s.kind === 'project') ? <FolderClosed size={20}/> : <BookOpen size={20}/>}
        {actions ? <ListChecks size={20}/> : <FileText size={20}/>}
      </span>
      {turn.model ? (turn.sources.length ? '相关记录 · ' + turn.sources.length + ' 条' : '本机参考') : '参考了 ' + turn.sources.length + ' 条记录'}<ChevronDown size={13}/>
    </summary>
    <div className="as-basis-rows">
      {turn.local && !turn.sources.length && <p className="as-text">{turn.local}</p>}
      {timed ? turn.sources.map((s, i) => <Evidence key={i} turn={turn} prior={prior} index={i} source={s}
        superseded={i === 0 || superseded}/>) : rows}
    </div>
  </details>;
  return <article className="as-turn">
    <div className="as-question">{turn.question}</div>
    {turn.report ? <>
      <Insight query={turn.report} scope={turn.scope} analysis={analysis}/>
      {turn.model && <div className="as-markdown as-analysis-output">
        <details className="as-origin"><summary>{turn.model} · 分析时的汇总</summary>{turn.analysisSummary}</details>
        <MarkdownText file text={turn.text}/>
      </div>}
    </> : <>
      {!(timed && superseded) && (turn.model || timed || !turn.list && !actions) && intro}
      {turn.model && !(timed && superseded) && <div className="as-markdown"><MarkdownText file text={turn.text}/></div>}
      {timed && superseded ? <details className="as-previous">
        <summary><ChevronDown size={14}/>之前的 {first.minutes} 分钟安排</summary>
        {turn.model && intro}
        {turn.model && <div className="as-markdown"><MarkdownText file text={turn.text}/></div>}
        <p>{first.label}</p><p>{first.detail}</p>
        <TimeStrip minutes={first.minutes!} steps={first.steps}/>
      </details> : timed ? <Evidence featured turn={turn} prior={prior} source={first} index={0}
        shorten={shorten} restore={restore} split={split}/> : !turn.model && (turn.list ? <>
          <p className="as-lead">{turn.list.heading}</p>
          <div className="my-2">{rows}</div>
          <p className="as-foot">{turn.list.footer}</p>
        </> : <><div className="as-text">{turn.text}</div>{actions && rows}</>)}
      {!timed && <div className="as-byline">
        <span className="truncate">{turn.model || '本机规则'}</span>
        <time title={new Date(turn.time).toLocaleString('zh-CN')}>{new Date(turn.time).toTimeString().slice(0, 5)}</time>
        <CopyReply turn={turn}/>
      </div>}
    </>}
  </article>;
});
