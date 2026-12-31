import { detectMemoryProposal, memoryDigest, resolveMemories, type MemoryDraft } from '../../domain/assistant/memory';
import { useMemoryStore } from '../../assistant/memoryStore';
import { todayIso } from '../../utils/date';
import { useToday } from '../../hooks/useToday';
import { MemoryProposalCard } from './MemoryProposalCard';
import { insightQuery } from '../../assistant/insights';
import { emptyText, entries, visit, type Entry } from '../../assistant/evidence';
import { useMarks } from '../../assistant/marks';
import { MarkdownText } from '../MarkdownText';
import { duration } from '../../domain/assistant/planning';
import type { AssistantSource } from '../../domain/assistant';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Search } from 'lucide-react';
import { useAssistant, type Scope } from '../../assistant/state';
import { conversationContext, localReport, modelPrompt, modelRequest, prepareTurn, resumeTurns, sameScope, serviceOf } from '../../assistant/answer';
import { resolveScope, scopeMode } from '../../domain/assistant/scope';
import { materialKey, readMaterial, type AttachedMaterial, type MaterialChoice } from '../../assistant/materialRead';
import { hasHiddenNote, historyTopic, endNoteSearch, extendTopic, listTopics, saveTopic, removeTopic, type Topic, type Turn, type HistoryFilter } from '../../assistant/topics';
import { useSandglassStore } from '../../store/useSandglassStore';
import { useDialogCancel, useDialogEscape } from '../../hooks/useDialogKeyboard';
import { runModel } from '../../platform/assistantModel';
import { catalogAccess, readPrompt, runReadOnlyTurn, type ReadAnswer } from '../../assistant/toolLoop';
import { availableTools, type ReadStep } from '../../assistant/readTools';
import { Frame } from './Frame';
import { History } from './History';
import { WalkStrip } from './Strip';
import { Exchange, Reply } from './Reply';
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
  const today = useToday();
  const memories = useMemoryStore(s => s.memories);
  const [proposal, propose] = useState<MemoryDraft>();
  const projects = useSandglassStore(s => s.projects);
  const tasks = useSandglassStore(s => s.tasks);
  const notes = useSandglassStore(s => s.notes);
  const hiddenNotes = useMemo(() => new Set(notes.filter(n => n.private).map(n => n.id)), [notes]);
  const [topic, select] = useState<Topic>();
  const [topics, list] = useState<Topic[]>([]);
  const [planState, setPlanState] = useState<'idle' | 'thinking' | 'pending' | 'done'>('idle');
  // 规划有自己的问题，输入框留给下一句。放弃时把原话还回去。
  const [plan, setPlan] = useState<{ kind: PlanKind; text: string; skipMemories?: boolean; requirements?: string[] }>();
  const planning = plan?.kind;
  const [suggested, suggest] = useState<AssistantSource>();
  const split = useCallback((source: AssistantSource) => { suggest(source); setPlanState('idle'); setPlan({ kind: 'steps', text: '' }); }, []);
  function leavePlan() { setPlanState('idle'); setPlan(undefined); suggest(undefined); putFold(false); }
  function cancelPlan() {
    const said = plan?.text;
    leavePlan();
    if (said) edit(d => ({ ...d, text: d.text || said }));
  }
  function startPlan(kind: PlanKind, said = '') {
    leavePlan();
    const requirements = contextTurn && !contextTurn.report
      ? conversationContext(thread, said, resolveScope(get(), scope).projects).requirements : undefined;
    setPlan({ kind, text: said, requirements, skipMemories: scope.skipMemories });
    edit(d => ({ scope: { ...d.scope, skipMemories: false }, text: '' }));
  }
  // 指着工作台时纸面折成细台。walk 逐处看依据，fold 是草案标在页面上。
  const [walk, setWalk] = useState<{ turn: Turn; list: Entry[]; at: number }>();
  const [fold, putFold] = useState(false);
  const [history, showHistory] = useState(!!launch.history);
  const [filter, setFilter] = useState(initial);
  const [wide, setWide] = useState(false);
  const [collapsed, collapse] = useState(false);
  const panel = wide ? !collapsed : history;
  const changeWidth = useCallback((wide: boolean) => {
    setWide(wide);
    if (wide) { showHistory(false); collapse(false); }
  }, []);
  const [draft, edit] = useState<Draft>({ scope: launch.scope, text: launch.text ?? '' });
  const [thread, setThread] = useState<Turn[]>([]);
  const [reopened, setReopened] = useState(false);
  const carry = useRef(false);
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
  // 不放入 Draft、Scope 或话题，换话题不能恢复授权。
  const [attachment, attach] = useState<{ file: MaterialChoice; material?: AttachedMaterial }>();
  const pending = useRef<AbortController | null>(null);
  const material = attachment?.material;
  const job = useRef<AbortController | null>(null);
  const previous = useRef(launch);
  const active = useRef(true);
  const last = topic?.turns.at(-1);
  const busy = stream !== undefined;
  const planned = !!planning && planState !== 'done';
  const folded = !!walk || !!planning && fold;
  const shown = visible && !folded;
  const { scope, text } = draft;
  const available = useMemo(() => resolveMemories(memories, { projects, tasks, notes, focusSessions: [] },
    { ...scope, skipMemories: false }, today), [memories, projects, tasks, notes, scope, today]);
  const digest = useMemo(() => scope.skipMemories ? undefined : memoryDigest(available), [scope.skipMemories, available]);
  const contextTurn = previousModelTurn && previousModelTurn.memoryDigest === digest &&
    previousModelTurn.service === serviceOf(config) && previousModelTurn.model === config.model && sameScope(previousModelTurn.scope, scope) ? previousModelTurn : undefined;
  // 从全局本机统计切到模型时，输入框会默认勾上项目概览。分析本身仍然只发汇总。
  const canAnalyze = last?.report && !last.model && sameScope({ ...last.scope, overview: last.scope.overview ?? (scope.overview || undefined) }, scope);
  function switchEngine(useModel: boolean, id?: string) {
    revokeMaterial();
    if (scope.linkedNotes) cite({ ...scope, linkedNotes: false });
    if (id) setAlternate(id);
    choose(useModel);
    setThread([]);
    if (useModel && scope.overview === undefined && scopeMode(scope) === 'all') {
      edit(d => ({ ...d, scope: { ...d.scope, overview: true } }));
    }
  }
  const get = useSandglassStore.getState;
  const canResume = reopened && topic && !busy && !contextTurn && resumeTurns(get(), scope, config, topic.turns, memories).length > 0;
  // 有聊过的内容或草稿就留着，空白窗口收起后下次按当前页面重新打开。
  const cancel = useDialogCancel(visible, () => hide(!!topic || !!planning || !!text.trim() || busy));
  useDialogEscape(visible, () => {
    if (walk) setWalk(undefined);
    else if (planning && fold) putFold(false);
    else if (busy) stop();
    else if (planned && planState === 'idle') cancelPlan();
    else if (history) showHistory(false);
    else cancel();
  });

  // 只在用户主动打开、返回或新建对话时聚焦。
  useLayoutEffect(() => {
    if (shown && !history && !planned) input.current?.focus({ preventScroll: true });
  }, [shown, history, planned, focusRequest]);
  function interrupt() {
    job.current?.abort();
    job.current = null;
    display(undefined);
    setProgress([]);
  }
  const clearMaterial = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    attach(undefined);
  }, []);
  const revokeMaterial = useCallback(() => {
    clearMaterial();
    if (job.current) {
      interrupt();
      fail('本地资料授权已移除，原请求已停止');
    }
  }, [clearMaterial]);
  const cite = useCallback((refs: Scope) => {
    if (attachment && !materialKey(get(), refs, attachment.file)) clearMaterial();
    if (job.current) {
      interrupt();
      fail('引用范围已变更，原请求已停止');
    }
    setThread([]);
    setReopened(false);
    setWalk(undefined);
    select(t => t && endNoteSearch(t));
    edit(d => ({ ...d, scope: refs }));
  }, [attachment, clearMaterial, get]);
  async function pickMaterial(file?: MaterialChoice) {
    if (!file) return revokeMaterial();
    if (!model || prefs.mode !== 'model' || !prefs.config.model || job.current) return;
    const refs = scope.projects.includes(file.projectId) ? scope : { ...scope, overview: false, projects: [file.projectId] };
    if (!resolveScope(get(), scope).projects.some(p => p.id === file.projectId) || !materialKey(get(), refs, file)) return;
    if (refs !== scope) cite(refs);
    clearMaterial();
    fail('');
    const controller = new AbortController();
    pending.current = controller;
    attach({ file });
    try {
      const loaded = await readMaterial(file, controller.signal);
      if (controller.signal.aborted) return;
      if (!materialKey(get(), refs, file)) return clearMaterial();
      attach({ file, material: loaded });
    } catch (error) {
      if (controller.signal.aborted) return;
      clearMaterial();
      fail((error as Error).message);
    }
  }
  useLayoutEffect(() => {
    if (attachment && (!visible || history || planning || !materialKey(get(), scope, attachment.file))) revokeMaterial();
  }, [attachment, visible, history, planning, scope, get, revokeMaterial]);
  const priorDigest = useRef(digest);
  useLayoutEffect(() => {
    if (priorDigest.current === digest) return;
    priorDigest.current = digest;
    setThread([]);
    if (job.current && text) {
      interrupt();
      fail('工作约定已变化，原请求已停止');
    }
  }, [digest, text]);
  // 工作台可在对话期间编辑。记录被删、移出范围或取消关联时，同步作废在途请求和旧上下文。
  useLayoutEffect(() => {
    if (scopeMode(scope) === 'none') return;
    return useSandglassStore.subscribe((next, before) => {
      const changed = next.projects !== before.projects || next.tasks !== before.tasks;
      if (attachment && (next.phase !== 'ready' || changed && !materialKey(next, scope, attachment.file))) revokeMaterial();
      if (!changed && next.notes === before.notes) return;
      const current = resolveScope(next, scope);
      const prior = resolveScope(before, scope);
      const ids = new Set(current.projects.map(p => p.id));
      const visibleNotes = new Set(current.notes);
      if ((!prior.stale && current.stale) || prior.projects.some(p => !ids.has(p.id)) || prior.notes.some(n => !visibleNotes.has(n))) {
        // 撤掉隐私引用时不能让仅引用笔记的对话退回全局概览。
        const kept = scope.notes.filter(id => !next.notes.some(n => n.id === id && n.private));
        cite(kept.length === scope.notes.length ? { ...scope, linkedNotes: false }
          : { ...scope, notes: kept, overview: false, linkedNotes: false });
      } else if ((job.current || thread.length) &&
        JSON.stringify(catalogAccess(next, scope)) !== JSON.stringify(catalogAccess(before, scope))) {
        if (job.current) {
          interrupt();
          fail('笔记目录已变化，原请求已停止');
        }
        setThread([]);
      }
    });
  }, [scope, cite, attachment, revokeMaterial, thread.length]);
  function stop() {
    interrupt();
    requestFocus(n => n + 1);
    fail('已停止，问题还在');
  }
  function reset() {
    clearMaterial();
    propose(undefined);
    leavePlan();
    setReopened(false);
    setWalk(undefined);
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
    if (topic) {
      drafts.current.set(topic.id, draft);
      positions.current.set(topic.id, reading.current);
    }
  }
  function fresh(next: Launch) {
    remember();
    reset();
    select(undefined);
    // 用模型问全局问题时默认附上项目概览，可以在范围里移除。
    const global = model && next.scope.overview === undefined && scopeMode(next.scope) === 'all';
    edit({ scope: global ? { ...next.scope, overview: true } : next.scope, text: next.text ?? '' });
    showHistory(!wide && !!next.history);
  }
  useLayoutEffect(() => {
    if (previous.current === launch) return;
    previous.current = launch;
    if (launch.history) { reset(); collapse(false); showHistory(!wide); }
    else fresh(launch);
    // 唯有显式唤起才切换现场。切换页面、编辑项目、键入草稿均不重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch]);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; pending.current?.abort(); job.current?.abort(); job.current = null; };
  }, []);
  useLayoutEffect(() => {
    clearMaterial();
    setThread([]);
    setWalk(undefined);
    if (job.current) {
      interrupt();
      fail('配置已更改，原请求已停止');
    }
    edit(d => d.scope.linkedNotes ? { ...d, scope: { ...d.scope, linkedNotes: false } } : d);
    select(t => t && endNoteSearch(t));
    setAlternate('');
    if (prefs.mode !== 'model' || !prefs.config.model) choose(false);
  }, [prefs.mode, prefs.config, clearMaterial]);
  useEffect(() => {
    if (!panel || !shown) return;
    let stale = false;
    void listTopics().then(rows => { if (!stale) list(rows); })
      .catch(() => { if (!stale) warn('暂时无法读取对话记录'); });
    return () => { stale = true; };
  }, [panel, shown]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || history || planned) return;
    // 展开长回复后即使已经读到底，返回时也不再执行首次回答的顶端定位。
    if (!shown) {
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
    const turns = el.querySelectorAll('.as-slot > .as-turn');
    const match = hit >= 0 ? turns[hit] : undefined;
    if (match) match.scrollIntoView?.({ block: 'center' });
    else {
      // 长回答最多把本轮问题推到顶端。上翻阅读后不再跟随模型输出。
      const start = turns[turns.length - 1];
      const followReply = () => {
        if (!stick.current) return;
        if (start) {
          const top = el.scrollTop + start.getBoundingClientRect().top - el.getBoundingClientRect().top - 14;
          el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, Math.max(0, top));
        } else if (el.querySelector('.as-slot')) el.scrollTop = el.scrollHeight;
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
  }, [last, history, planned, shown, hit, busy, streamed]);

  useLayoutEffect(() => {
    if (planning && shown) scroll.current?.lastElementChild?.scrollIntoView?.({ block: 'start' });
  }, [planning, planState, shown]);

  async function save(current: Topic) {
    const t = historyTopic(current);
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
    select(endNoteSearch(t));
    setReopened(true);
    restore.current = index < 0 ? positions.current.get(t.id) : undefined;
    const saved = drafts.current.get(t.id) ?? { text: '', scope: t.turns.at(-1)!.scope };
    edit({ ...saved, scope: { ...saved.scope, linkedNotes: false, skipMemories: false } });
    showHistory(false);
  }
  function updateTopic(t: Topic) {
    // 侧栏使用脱敏副本，管理操作只改元数据，保留窗口内仍可见的本轮回答。
    const next = topic?.id === t.id ? { ...t, turns: topic.turns, updated: topic.updated } : t;
    if (topic?.id === t.id) select(next);
    void save(next);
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
    void save(next);
    edit({ scope: scope.skipMemories ? { ...scope, skipMemories: false } : scope, text: '' });
    fail('');
    highlight(-1);
    cheer(true);
  }
  function inspect() {
    const data = get();
    const turn = prepareTurn(data, scope, text.trim(), last, true);
    const prompt = modelPrompt(data, turn, contextTurn, thread.slice(0, -1), memories, material);
    const tools = availableTools(data, scope);
    return scopeMode(scope) === 'none' ? prompt : readPrompt(prompt, tools.some(t => t.name === 'notes'), undefined,
      tools.some(t => t.name === 'note_catalog'));
  }
  function ask(useModel: boolean, question = text.trim()) {
    if (!question || job.current || (attachment && !material)) return;
    if (material && !materialKey(get(), scope, material)) {
      clearMaterial();
      fail('本地资料绑定已变化，请重新选择');
      return;
    }
    if (!useModel) clearMaterial();
    if (planning) leavePlan();
    propose(detectMemoryProposal(question, get(), scope, memories, todayIso()));
    const intent = material && useModel ? undefined : planIntent(question);
    if (intent) {
      startPlan(intent, question);
      if (intent === 'steps' && !scope.taskId && last?.sources[0]?.focus && sameScope(last.scope, scope) &&
          /^(?:\/|请|帮我|请帮我)?(?:拆解|拆分)(?:一下)?(?:它|这项|这个|这项任务|这个任务)?[。！!？?]?$/.test(question)) {
        suggest(last.sources[0]);
      }
      return;
    }
    const data = get();
    const turn = prepareTurn(data, scope, question, last, useModel && prefs.mode === 'model');
    if (turn.report) {
      clearMaterial();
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
    const active = resolveMemories(memories, data, scope, todayIso());
    const { prompt, attachedMaterial } = modelRequest(data, turn, contextTurn, thread.slice(0, -1), memories, material);
    void submit({ ...turn, memoryDigest: memoryDigest(active), attachedMaterial }, prompt);
  }
  function analyze(summary: string) {
    if (job.current || !canAnalyze) return;
    void submit({ ...last, scope, analysisSummary: summary },
      '只根据以下本机汇总做简短分析。用一句话说明能看出的事实，再给一个建议。不要评价效率或推测因果，不把屏幕与专注相加。统计范围为' + summary);
  }
  async function submit(turn: Turn, prompt: string) {
    const controller = new AbortController();
    job.current = controller;
    carry.current = !!contextTurn && !turn.report;
    setReopened(false);
    fail('');
    display('');
    highlight(-1);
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
          const key = material && materialKey(data, turn.scope, material);
          if (material && !key) {
            clearMaterial();
            throw new DOMException('本地资料绑定已变化', 'AbortError');
          }
          return { data: data.phase === 'ready' ? data : undefined, scope: turn.scope, materialKey: key,
            memories: useMemoryStore.getState().memories };
        }, controller.signal, text => { if (current()) display(text); }, step => {
          if (current()) setProgress(steps => [...steps, step]);
        });
      }
      if (current()) {
        if (material) {
          if (result.stop === 'unavailable') {
            fail(result.text);
            return;
          }
          clearMaterial();
        }
        const checked = result.steps.length > 0 || !!result.stop;
        const reply: Turn = { ...turn, ...result, model: config.model, service: serviceOf(config),
          continued: carry.current,
          noteVersions: turn.scope.notes.length ? Object.fromEntries(resolveScope(get(), turn.scope).notes
            .filter(n => turn.scope.notes.includes(n.id)).map(n => [n.id, n.updatedAt])) : undefined,
          local: checked ? undefined : turn.text,
          sources: checked && !turn.sources.some(s => s.focus) ? result.steps.flatMap(step => step.sources) : turn.sources };
        // 等待期间用户可能已从发送范围移除上文。
        setThread(current => reply.attachedMaterial ? [] : reply.continued ? [...current, reply] : [reply]);
        if (turn.report && topic) {
          const updated = { ...topic, updated: Date.now(), turns: [...topic.turns.slice(0, -1), reply] };
          select(updated);
          void save(updated);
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

  // 逐处看依据。跳转产生的返回记录只留最初那一条，「回到」仍回提问前的页面。
  const place = useRef({ view: '', project: '' as string | null, depth: 0 });
  const go = useCallback((turn: Turn, at: number, list = entries(turn)) => {
    if (!list[at]) return;
    setWalk(old => {
      if (!old) place.current.depth = useSandglassStore.getState().backStack.length;
      return { turn, list, at };
    });
  }, []);
  const walkHidden = walk && hasHiddenNote(walk.turn, hiddenNotes);
  useLayoutEffect(() => {
    if (!walk || !visible) return;
    if (walkHidden) {
      setWalk(undefined);
      return;
    }
    const { source, number, cleared } = walk.list[walk.at];
    const key = source && !cleared && visit(source);
    if (key) {
      const { depth } = place.current;
      useSandglassStore.setState(s => ({ backStack: s.backStack.slice(0, depth + 1) }));
      useMarks.setState({ mark: { key, number: number!, line: source.line } });
    }
    const { view, selectedProjectId } = useSandglassStore.getState();
    // 用户自己去了别的页，细台让开。
    const unwatch = useSandglassStore.subscribe(s => {
      if (s.view === view && s.selectedProjectId === selectedProjectId) return;
      setWalk(undefined);
      hide(true);
    });
    return () => { unwatch(); useMarks.setState({ mark: undefined }); };
  }, [walk, visible, hide, walkHidden]);
  const hint = planState === 'pending' ? '草案还没应用' : topic ? '回到对话' : undefined;
  useEffect(() => { useAssistant.setState({ hint }); return () => useAssistant.setState({ hint: undefined }); }, [hint]);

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
  const numbers = useMemo(() => ({ numbers: new Set(progress.flatMap(step => step.sources.map(s => s.number))) }), [progress]);
  function toggleHistory() {
    if (wide) collapse(!collapsed);
    else {
      propose(undefined);
      if (!history) restore.current = reading.current;
      showHistory(!history);
    }
  }
  return <>{walk && !walkHidden && visible && <WalkStrip turn={walk.turn} list={walk.list} at={walk.at} go={at => setWalk({ ...walk, at })} back={() => setWalk(undefined)} paused={paused || quiet}/>}
  <Frame hidden={!shown} history={history} expanded={panel} onWide={changeWidth} title={topic?.title}
    state={frameState} paused={paused || quiet || !shown} busy={busy || planned} onHistory={toggleHistory}
    onNew={() => fresh({ scope: useAssistant.getState().current })} close={cancel}>
    {storage && <p role="status" className="as-failure">{storage}</p>}
    <div className="as-panes">
    {panel && shown && <History topics={topics} hiddenNotes={hiddenNotes} filter={filter} set={setFilter} select={openTopic}
      current={topic?.id} wide={wide} busy={busy || planned} update={updateTopic} remove={t => void remove(t)} />}
    <div className="as-content" hidden={history} inert={history}>
      <div className="as-scroll as-body" ref={scroll} onScroll={e => {
        const el = e.currentTarget;
        if (!shown || history || planned) return;
        reading.current = el.scrollTop;
        if (el.scrollTop === anchor.current) return;
        anchor.current = -1;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
        {!topic && !busy && !planning && <div className="as-welcome">
          <p className="as-hint">{model && prefs.mode === 'model'
            ? '已选自有模型，发送前可点眼睛核对范围，随时可切回本机规则'
            : '本机规则无需联网或密钥，深查笔记或排期可' + (prefs.mode === 'model' && prefs.config.model ? '在右下切到自有模型' : '到设置接入自有模型')}</p>
          <div className="as-examples">
            {examples.map(q => <button key={q} onClick={() => ask(model, q)} disabled={!!text.trim() || !!attachment}>{q}</button>)}
          </div>
        </div>}
        {topic?.turns.map((turn, i) => {
          // 历史回答可能复述笔记，隐藏整轮答复，不改写本人保存的对话。
          if (hasHiddenNote(turn, hiddenNotes)) return <div key={topic.id + ':' + i} className="as-slot">
            <Exchange question={turn.question}><p className="as-material"><EyeOff size={13}/><span>引用的笔记已隐藏</span></p></Exchange>
          </div>;
          const prior = topic.turns[i - 1];
          const canAdjust = !attachment && !busy && !text && !planning && turn === last && sameScope(turn.scope, scope);
          const previousMinutes = prior?.sources[0]?.minutes;
          return <div key={topic.id + ':' + i} className={'as-slot' + (hit === i ? ' as-hit' : '')}>
            <Reply analysis={!attachment && turn === last && canAnalyze && !busy && !planned && !text && model && prefs.mode === 'model' ? { config, run: analyze } : undefined}
              turn={turn} prior={prior} superseded={i < recentTimed} walk={go}
              split={canAdjust ? split : undefined}
              restore={canAdjust && previousMinutes && prior.sources[0]?.focus && duration(prior.question) &&
                previousMinutes > (turn.sources[0]?.minutes ?? 0) ? () => ask(model, '我又有 ' + previousMinutes + ' 分钟，怎么安排？') : undefined}
              shorten={canAdjust ? () => ask(model, '只剩 15 分钟，建议先做什么？') : undefined}
              follow={busy || planned ? undefined : follow}/>
          </div>;
        })}
        {busy && <div className="as-slot"><Exchange streaming question={text || '分析汇总'}>
          {stream && streamed && <div className="as-markdown"><MarkdownText file text={streamed} cite={numbers}/></div>}
          {progress.length > 0 && <ol className="as-notes" aria-label="正在查证">{progress.map(step => <li key={step.index} className="as-evidence" data-zero={step.status !== 'ok' || undefined}>
            <Search size={13}/><span className="as-found"><b>{step.summary}</b><small>{step.status === 'ok' ? step.sources.length + ' 条' : emptyText[step.status]}</small></span></li>)}</ol>}
          {!stream && <div className="as-thinking" role="status"><i/><i/><i/>{progress.length ? '已查 ' + progress.length + ' 处，正在整理' : '正在整理'}</div>}
        </Exchange></div>}
        {plan && planning && !busy && <div className="as-slot"><Planning key={planning + (suggested?.id ?? '')} onState={setPlanState} initial={planning} text={plan.text} requirements={plan.requirements} config={model ? config : undefined} back={planState === 'done' ? leavePlan : cancelPlan}
          visible={visible} fold={fold} onFold={putFold} paused={paused || quiet}
          scope={suggested ? { skipMemories: plan.skipMemories, projects: suggested.projectId ? [suggested.projectId] : [], taskId: suggested.id, notes: [] } : { ...scope, skipMemories: plan.skipMemories }}/></div>}
        {!busy && proposal && <MemoryProposalCard key={proposal.source.kind === 'conversation' ? proposal.source.quote : ''}
          draft={proposal} projects={resolveScope(get(), scope).projects} close={() => propose(undefined)}/>}
      </div>
      {!busy && failure && <div className="as-failure">
        <span role="status">{failure}</span>
        {text.trim() && <button className="as-action" onClick={() => ask(false)}>仅用本机回答</button>}
      </div>}
      {!planned && <Composer attachment={attachment} pickMaterial={pickMaterial} memories={available} stop={busy ? stop : undefined} continuing={!!topic} localReport={!attachment && planIntent(text.trim()) === 'slots' || localReport(report, model && prefs.mode === 'model')} model={model} engine={config.model} choose={switchEngine} scope={scope} value={text} input={input} send={ask} plan={kind => startPlan(kind, text.trim())}
        inspect={inspect} removePrevious={contextTurn ? () => { carry.current = false; setThread([]); } : undefined}
        resumePrevious={canResume ? () => { setThread(resumeTurns(get(), scope, config, topic.turns, memories)); setReopened(false); } : undefined}
        change={value => { fail(''); edit(d => ({ ...d, text: value })); cheer(false); }}
        cite={cite} />}
    </div>
    </div>
  </Frame></>;
}
