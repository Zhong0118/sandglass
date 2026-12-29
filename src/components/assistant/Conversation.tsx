import { insightQuery } from '../../assistant/insights';
import { MarkdownText } from '../MarkdownText';
import { duration } from '../../domain/assistant/planning';
import type { AssistantSource } from '../../domain/assistant';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, CalendarClock, ChartNoAxesColumn, Clock3, Folders, ListChecks } from 'lucide-react';
import { useAssistant, type Scope } from '../../assistant/state';
import { localReport, modelPrompt, prepareTurn, sameScope } from '../../assistant/answer';
import { resolveScope, scopeMode } from '../../domain/assistant/scope';
import { endNoteSearch, extendTopic, listTopics, saveTopic, removeTopic, type Topic, type Turn, type HistoryFilter } from '../../assistant/topics';
import { useSandglassStore } from '../../store/useSandglassStore';
import { useDialogCancel, useDialogEscape } from '../../hooks/useDialogKeyboard';
import { runModel } from '../../platform/assistantModel';
import { readPrompt, runReadOnlyTurn, type ReadAnswer } from '../../assistant/toolLoop';
import type { ReadStep } from '../../assistant/readTools';
import { Frame } from './Frame';
import { History } from './History';
import { Reply } from './Reply';
import { Planning } from './Planning';
import { planIntent, type PlanKind } from '../../assistant/plan';
import { Composer } from './Composer';
import './assistant.css';

type Launch = NonNullable<ReturnType<typeof useAssistant.getState>['launch']>;
type Draft = { text: string; scope: Scope };
const initial: HistoryFilter = { query: '', tab: 'recent', project: '' };

export default function Conversation({ launch, visible, quiet, paused }: {
  launch: Launch; visible: boolean; quiet: boolean; paused: boolean;
}) {
  const { prefs, hide } = useAssistant();
  const [model, choose] = useState(false);
  const [topic, select] = useState<Topic>();
  const [topics, list] = useState<Topic[]>([]);
  const [planState, setPlanState] = useState<'idle' | 'thinking' | 'pending' | 'done'>('idle');
  const [planning, plan] = useState<PlanKind>();
  const [suggested, suggest] = useState<AssistantSource>();
  const split = useCallback((source: AssistantSource) => { suggest(source); plan('steps'); }, []);
  function leavePlan() { setPlanState('idle'); plan(undefined); suggest(undefined); }
  const [history, showHistory] = useState(!!launch.history);
  const [filter, setFilter] = useState(initial);
  const [quick, setQuick] = useState(!launch.history);
  const [draft, edit] = useState<Draft>({ scope: launch.scope, text: launch.text ?? '' });
  const [thread, setThread] = useState<Turn[]>([]);
  const [alternate, setAlternate] = useState('');
  const config = alternate ? { ...prefs.config, model: alternate } : prefs.config;
  const previousModelTurn = thread.at(-1);
  const [progress, setProgress] = useState<ReadStep[]>([]);
  const [stream, display] = useState<string>();
  const streamed = useDeferredValue(stream);
  const [failure, fail] = useState('');
  const [storage, warn] = useState('');
  const [hit, highlight] = useState(-1);
  const [done, cheer] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const anchor = useRef(-1);
  const reading = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const [focusRequest, requestFocus] = useState(0);
  const drafts = useRef(new Map<string, Draft>());
  const positions = useRef(new Map<string, number>());
  const restore = useRef<number | undefined>(undefined);
  const job = useRef<AbortController | null>(null);
  const previous = useRef(launch);
  const active = useRef(true);
  const last = topic?.turns.at(-1);
  const busy = stream !== undefined;
  const small = !planning && quick && (!history || !!topic);
  const { scope, text } = draft;
  const contextTurn = previousModelTurn && sameScope(previousModelTurn.scope, scope) ? previousModelTurn : undefined;
  // 从全局本机统计切到模型时，输入框会默认勾上项目概览。分析本身仍然只发汇总。
  const canAnalyze = last?.report && !last.model && sameScope({ ...last.scope, overview: last.scope.overview ?? (scope.overview || undefined) }, scope);
  function switchEngine(useModel: boolean, id?: string) {
    if (scope.linkedNotes) cite({ ...scope, linkedNotes: false });
    if (id) setAlternate(id);
    choose(useModel);
    setThread([]);
    if (useModel && scope.overview === undefined && scopeMode(scope) === 'all') {
      edit(d => ({ ...d, scope: { ...d.scope, overview: true } }));
    }
  }
  const get = useSandglassStore.getState;
  const cancel = useDialogCancel(visible, () => hide());
  useDialogEscape(visible, () => {
    if (busy) stop();
    else if (planning) leavePlan();
    else if (history) showHistory(false);
    else cancel();
  });

  // 只在用户主动打开、返回或新建对话时聚焦。
  useLayoutEffect(() => {
    if (visible && !history && !planning) input.current?.focus({ preventScroll: true });
  }, [visible, history, planning, focusRequest]);
  function interrupt() {
    job.current?.abort();
    job.current = null;
    display(undefined);
    setProgress([]);
  }
  const cite = useCallback((refs: Scope) => {
    if (job.current) {
      interrupt();
      fail('引用范围已变更，原请求已停止');
    }
    setThread([]);
    select(t => t && endNoteSearch(t));
    edit(d => ({ ...d, scope: refs }));
  }, []);
  // 工作台可在对话期间编辑。记录被删、移出范围或取消关联时，同步作废在途请求和旧上下文。
  useLayoutEffect(() => {
    if (scopeMode(scope) === 'none') return;
    return useSandglassStore.subscribe((next, before) => {
      if (next.projects === before.projects && next.tasks === before.tasks && next.notes === before.notes) return;
      const current = resolveScope(next, scope);
      const prior = resolveScope(before, scope);
      const ids = new Set(current.projects.map(p => p.id));
      const notes = new Set(current.notes);
      if ((!prior.stale && current.stale) || prior.projects.some(p => !ids.has(p.id)) || prior.notes.some(n => !notes.has(n))) {
        cite({ ...scope, linkedNotes: false });
      }
    });
  }, [scope, cite]);
  function stop() {
    interrupt();
    requestFocus(n => n + 1);
    fail('已停止，问题还在');
  }
  function reset() {
    leavePlan();
    setAlternate('');
    interrupt();
    setThread([]);
    requestFocus(n => n + 1);
    fail('');
    highlight(-1);
    restore.current = undefined;
    cheer(false);
  }
  function remember() {
    if (topic && !quick) {
      drafts.current.set(topic.id, draft);
      if (scroll.current) positions.current.set(topic.id, scroll.current.scrollTop);
    }
  }
  function fresh(next: Launch) {
    remember();
    reset();
    select(undefined);
    setQuick(!next.history);
    edit({ scope: next.scope, text: next.text ?? '' });
    showHistory(!!next.history);
  }
  useLayoutEffect(() => {
    if (previous.current === launch) return;
    previous.current = launch;
    if (launch.history) { reset(); showHistory(true); }
    else fresh(launch);
    // 唯有显式唤起才切换现场。切换页面、编辑项目、键入草稿均不重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch]);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; job.current?.abort(); job.current = null; };
  }, []);
  useEffect(() => {
    setThread([]);
    if (job.current) {
      interrupt();
      fail('配置已更改，原请求已停止');
    }
    edit(d => d.scope.linkedNotes ? { ...d, scope: { ...d.scope, linkedNotes: false } } : d);
    select(t => t && endNoteSearch(t));
    setAlternate('');
    if (prefs.mode !== 'model' || !prefs.config.model) choose(false);
  }, [prefs.mode, prefs.config]);
  useEffect(() => {
    if (!history || !visible) return;
    let stale = false;
    void listTopics().then(rows => { if (!stale) list(rows); })
      .catch(() => { if (!stale) warn('暂时无法读取对话记录'); });
    return () => { stale = true; };
  }, [history, visible]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || history || planning) return;
    // 展开长回复后即使已经读到底，返回时也不再执行首次回答的顶端定位。
    if (!visible) {
      restore.current = reading.current;
      return;
    }
    if (restore.current !== undefined) {
      el.scrollTop = restore.current;
      reading.current = el.scrollTop;
      if (!busy) stick.current = false;
      restore.current = undefined;
      return;
    }
    if (!stick.current && hit < 0) return;
    const match = hit >= 0 ? el.querySelectorAll('article')[hit] : undefined;
    if (match) match.scrollIntoView?.({ block: 'center' });
    else {
      // 长回答最多把本轮问题推到顶端。上翻阅读后不再跟随模型输出。
      const start = el.querySelector(busy ? '.as-stream' : ':scope > :last-child .as-turn');
      const followReply = () => {
        if (!stick.current) return;
        if (start && start.clientHeight > el.clientHeight - 20) {
          el.scrollTop += start.getBoundingClientRect().top - el.getBoundingClientRect().top - 14;
        } else el.scrollTop = el.scrollHeight;
        reading.current = anchor.current = el.scrollTop;
      };
      followReply();
      // 屏幕时间在本机异步读取，图表和分析会比首行晚到。
      if (!busy && start && last?.report && typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(followReply);
        observer.observe(start);
        return () => observer.disconnect();
      }
    }
  }, [last, history, planning, visible, hit, busy, streamed]);

  async function save(current: Topic) {
    const t = endNoteSearch(current);
    try {
      await saveTopic(t);
      list(old => [...old.filter(v => v.id !== t.id), t]);
      warn('');
    } catch { warn('保存失败，这段对话暂时只在窗口内可见'); }
  }
  function openTopic(t: Topic, index: number) {
    remember();
    reset();
    stick.current = true;
    highlight(index);
    setQuick(false);
    select(endNoteSearch(t));
    restore.current = index < 0 ? positions.current.get(t.id) : undefined;
    const saved = drafts.current.get(t.id) ?? { text: '', scope: t.turns.at(-1)!.scope };
    edit({ ...saved, scope: { ...saved.scope, linkedNotes: false } });
    showHistory(false);
  }
  async function remove(t: Topic) {
    if (!await get().requestConfirm({ title: '删除这段对话？', message: t.title, confirmLabel: '删除', danger: true })) return;
    try {
      await removeTopic(t.id);
      list(old => old.filter(v => v.id !== t.id));
      if (topic?.id === t.id) fresh({ scope: useAssistant.getState().current, history: true });
      drafts.current.delete(t.id);
      positions.current.delete(t.id);
    } catch { warn('删除失败，请重试'); }
  }
  function append(turn: Turn) {
    if (!job.current) stick.current = true;
    const next = extendTopic(topic, turn);
    select(next);
    if (!quick) void save(next);
    edit({ scope, text: '' });
    fail('');
    highlight(-1);
    cheer(true);
  }
  function inspect() {
    const data = get();
    const turn = prepareTurn(data, scope, text.trim(), last, true);
    const prompt = modelPrompt(data, turn, contextTurn, thread.slice(0, -1));
    return scopeMode(scope) === 'none' ? prompt : readPrompt(prompt);
  }
  function ask(useModel: boolean, question = text.trim()) {
    if (!question || job.current) return;
    const intent = planIntent(question);
    if (intent) {
      if (intent === 'steps' && !scope.taskId && last?.sources[0]?.focus && sameScope(last.scope, scope) &&
          /^(?:\/|请|帮我|请帮我)?(?:拆解|拆分)(?:一下)?(?:它|这项|这个|这项任务|这个任务)?[。！!？?]?$/.test(question)) {
        suggest(last.sources[0]);
      }
      plan(intent);
      return;
    }
    const data = get();
    const turn = prepareTurn(data, scope, question, last, useModel && prefs.mode === 'model');
    if (turn.report) {
      append(turn);
      return;
    }
    if (!useModel || prefs.mode !== 'model') {
      setThread([]);
      choose(false);
      append(turn);
      return;
    }
    edit(d => ({ ...d, text: question }));
    void submit(turn, modelPrompt(data, turn, contextTurn, thread.slice(0, -1)));
  }
  function analyze(summary: string) {
    if (job.current || !canAnalyze) return;
    void submit({ ...last, scope, analysisSummary: summary },
      '只根据以下本机汇总做简短分析。用一句话说明能看出的事实，再给一个建议。不要评价效率或推测因果，不把屏幕与专注相加。统计范围为' + summary);
  }
  async function submit(turn: Turn, prompt: string) {
    const controller = new AbortController();
    job.current = controller;
    fail('');
    display('');
    stick.current = true;
    try {
      const current = () => active.current && job.current === controller && !controller.signal.aborted;
      // 仅问题与用户主动发送的数字汇总不附工具。其余请求在每一步读取工作台的当前授权。
      let result: ReadAnswer;
      if (turn.analysisSummary !== undefined || scopeMode(turn.scope) === 'none') {
        const plain = await runModel(config, prompt, delta => {
          if (current()) display(s => (s ?? '') + delta);
        }, controller.signal);
        result = { text: plain.text, tokens: plain.tokens, steps: [], citations: [] };
      } else {
        result = await runReadOnlyTurn(config, prompt, () => {
          const data = get();
          return { data: data.phase === 'ready' ? data : undefined, scope: turn.scope };
        }, controller.signal, text => { if (current()) display(text); }, step => {
          if (current()) setProgress(steps => [...steps, step]);
        });
      }
      if (current()) {
        const checked = result.steps.length > 0 || !!result.stop;
        const reply: Turn = { ...turn, ...result, model: config.model, local: checked ? undefined : turn.text,
          sources: checked && !turn.sources.some(s => s.focus) ? result.steps.flatMap(step => step.sources) : turn.sources };
        setThread(contextTurn ? [...thread, reply] : [reply]);
        if (turn.report && topic) {
          const updated = { ...topic, updated: Date.now(), turns: [...topic.turns.slice(0, -1), reply] };
          select(updated);
          if (!quick) void save(updated);
        } else append(reply);
      }
    } catch (e) {
      if (active.current && job.current === controller)
        fail(controller.signal.aborted ? '已停止，问题还在' : (e as Error).message);
    } finally {
      if (job.current === controller) {
        job.current = null;
        display(undefined);
        setProgress([]);
      }
    }
  }

  const follow = useCallback((s: AssistantSource) => {
    setThread([]);
    select(t => t && endNoteSearch(t));
    edit(d => ({
      scope: { projects: [s.projectId ?? s.id], phaseId: s.kind === 'phase' ? s.id : undefined, notes: [] },
      text: d.text || (s.kind === 'phase' ? '这个阶段怎么排？' : '这个项目怎么排？'),
    }));
    input.current?.focus();
  }, []);
  const examples = scope.taskId ? ['这项任务怎么做？', '我有 30 分钟'] : scope.phaseId ?
    ['这个阶段怎么排？', '我有 30 分钟', '这个阶段有什么进展？'] : scope.projects.length ?
      ['这个项目怎么排？', '哪些阶段比较空？', '我有 30 分钟'] :
      ['我有 30 分钟', '我有哪些项目？', '今天推进了什么？', '最近有哪些到期事项？', '这周时间都去哪了？'];
  const recentTimed = topic?.turns.reduce((index, t, i) => t.sources[0]?.focus && duration(t.question) ? i : index, -1) ?? -1;
  const report = insightQuery(text, last && sameScope(last.scope, scope) ? last.report : undefined);
  const frameState = quiet || !visible ? 'quiet' : planning ? planState : history ? 'idle' : busy ? 'thinking' :
    text ? 'listening' : done ? 'done' : 'idle';
  const firstQuestion = topic?.turns.length === 1 && topic.title === topic.turns[0].question.replace(/\s+/g, ' ').slice(0, 48);
  const title = firstQuestion ? (scope.overview ? '项目概览' : '项目对话') : topic?.title ?? '新对话';
  return <Frame keep={quick && topic && !busy && !history ? () => { setQuick(false); void save(topic); } : undefined} hidden={!visible} quick={small} history={history} title={planning ? '草拟计划' : small ? '快问' : title}
    state={frameState} paused={paused || quiet || !visible} busy={busy || !!planning} onHistory={() => showHistory(!history)}
    onNew={() => { fresh({ scope: useAssistant.getState().current }); setQuick(false); }} close={cancel}>
    {storage && <p role="status" className="px-4 py-1 text-xs text-[var(--danger)]">{storage}</p>}
    {history && <><button className="as-dismiss" aria-label="收起历史" onClick={() => showHistory(false)} /><History topics={topics} filter={filter} set={setFilter} select={openTopic} back={() => showHistory(false)}
      update={t => { if (topic?.id === t.id) select(t); void save(t); }} remove={t => void remove(t)} /></>}
    {planning && <Planning onState={setPlanState} initial={planning} text={text} config={model ? config : undefined} back={leavePlan}
      scope={suggested ? { projects: suggested.projectId ? [suggested.projectId] : [], taskId: suggested.id, notes: [] } : scope}/>}
    <div className="as-content" style={planning ? { display: 'none' } : undefined} inert={history || !!planning}>
      <div className="as-scroll as-body" ref={scroll} onScroll={e => {
        const el = e.currentTarget;
        if (!visible || history || planning) return;
        reading.current = el.scrollTop;
        if (el.scrollTop === anchor.current) return;
        anchor.current = -1;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
        {!topic && !busy && <div className="as-examples">
          {!quick && <h2>想从哪件事开始？</h2>}
          {examples.map(q => {
            const Icon = q.includes('到期') ? CalendarClock : q.includes('时间') ? ChartNoAxesColumn : q.includes('分钟') ? Clock3 : /项目|阶段/.test(q) ? Folders : ListChecks;
            return <button key={q} onClick={() => ask(model, q)} disabled={!!text.trim()}>
              <Icon size={15} />{q}<ArrowUpRight size={13} />
            </button>;
          })}
        </div>}
        {topic?.turns.map((turn, i) => {
          const prior = topic.turns[i - 1];
          const canAdjust = !busy && !text && turn === last && sameScope(turn.scope, scope);
          const previousMinutes = prior?.sources[0]?.minutes;
          return <div key={topic.id + ':' + i} className={hit === i ? 'as-hit' : ''}>
            <Reply analysis={turn === last && canAnalyze && !busy && !text && model && prefs.mode === 'model' ? { config, run: analyze } : undefined}
              turn={turn} prior={prior} superseded={i < recentTimed}
              split={canAdjust ? split : undefined}
              restore={canAdjust && previousMinutes && prior.sources[0]?.focus && duration(prior.question) &&
                previousMinutes > (turn.sources[0]?.minutes ?? 0) ? () => ask(model, '我又有 ' + previousMinutes + ' 分钟，怎么安排？') : undefined}
              shorten={canAdjust ? () => ask(model, '只剩 15 分钟，建议先做什么？') : undefined}
              follow={busy ? undefined : follow}/>
          </div>;
        })}
        {busy && <div className="as-stream">
          <div className="as-question">{text || '分析汇总'}</div>
          {progress.map(step => <div key={step.index} className="as-origin">{step.index}. {step.summary}</div>)}
          {stream && streamed ? <div className="as-markdown"><MarkdownText file text={streamed}/></div> :
            <div className="as-thinking" role="status"><i/><i/><i/>{progress.length ? '已查 ' + progress.length + ' 处，正在整理' : '正在整理'}</div>}
        </div>}
      </div>
        {!busy && failure && <div className="as-failure">
          <span role="status">{failure}</span>
          {text.trim() && <button className="as-action" onClick={() => ask(false)}>仅用本机回答</button>}
        </div>}
        <Composer stop={busy ? stop : undefined} continuing={!!topic} localReport={localReport(report, model && prefs.mode === 'model')} model={model} engine={config.model} choose={switchEngine} scope={scope} value={text} quick={small} input={input} send={ask} plan={() => plan(planIntent(text) ?? (scope.taskId ? 'steps' : 'project'))}
          inspect={inspect} removePrevious={contextTurn ? () => setThread([]) : undefined}
          change={value => { fail(''); edit(d => ({ ...d, text: value })); cheer(false); }}
          cite={cite} />
    </div>
  </Frame>;
}
