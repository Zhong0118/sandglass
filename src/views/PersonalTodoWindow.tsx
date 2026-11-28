import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, MotionConfig, motion, useIsPresent } from 'framer-motion';
import { Check, FolderInput, Plus } from 'lucide-react';
import type { PersonalTodoAction, PersonalTodoLane, Project, Task } from '../domain/types';
import { useAppearance } from '../hooks/useAppearance';
import { useToday } from '../hooks/useToday';
import { desktopBridge } from '../platform/desktop';
import { savePersonalTodoAction } from '../platform/personalTodos';
import { useSandglassStore } from '../store/useSandglassStore';
import { isoDateOfTs } from '../utils/date';

const LANES: Array<{ key: PersonalTodoLane; label: string }> = [
  { key: 'today', label: '今天' },
  { key: 'later', label: '稍后' },
];

const field = 'rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] bg-[var(--bg-surface)] px-2 py-1.5';

function TodoRow({ task, projects, busy, apply }: {
  task: Task;
  projects: Project[];
  busy: boolean;
  apply: (action: PersonalTodoAction) => Promise<boolean>;
}) {
  const isPresent = useIsPresent();
  const [assigning, setAssigning] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  const project = projects.find((item) => item.id === projectId);
  const nextLane = task.personalTodoLane === 'today' ? 'later' : 'today';
  const moveLabel = nextLane === 'today' ? '移到今天' : '移到稍后';

  return (
    <motion.li layout inert={!isPresent} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="sg-row py-2">
      <div className="flex items-start gap-2">
        {task.done ? (
          <Check size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--success)]" />
        ) : (
          <input
            type="checkbox"
            aria-label={`完成待办：${task.title}`}
            checked={false}
            disabled={busy}
            onChange={() => void apply({ kind: 'complete', taskId: task.id })}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
        )}
        <span className={`min-w-0 flex-1 break-words text-[13px] ${task.done ? 'text-[var(--ink-muted)]' : ''}`}>{task.title}</span>
        {!task.done && (
          <button type="button" disabled={busy} onClick={() => void apply({ kind: 'move', taskId: task.id, lane: nextLane })} className="sg-link shrink-0">
            {moveLabel}
          </button>
        )}
        {projects.length > 0 && (
          <button type="button" aria-label={`归入项目：${task.title}`} aria-expanded={assigning}
            disabled={busy} onClick={() => setAssigning(!assigning)} className="sg-link flex shrink-0 items-center gap-1">
            <FolderInput size={13} aria-hidden="true" />
            归入项目
          </button>
        )}
      </div>
      {assigning && (
        <form
          className="mt-2 flex flex-col gap-2 rounded-[var(--radius-md)] bg-[var(--bg-window)] p-2 text-xs"
          onSubmit={(event) => {
            event.preventDefault();
            if (project) void apply({ kind: 'assign', taskId: task.id, projectId, milestoneId: milestoneId || null });
          }}
        >
          <label className="flex min-w-0 flex-col gap-1">
            项目
            <select name="project" required className={field} value={projectId} onChange={(event) => {
              setProjectId(event.target.value);
              setMilestoneId('');
            }}>
              <option value="">选择项目</option>
              {projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          {project && project.milestones.length > 0 && (
            <label className="flex min-w-0 flex-col gap-1">
              阶段（可选）
              <select name="milestone" className={field} value={milestoneId} onChange={(event) => setMilestoneId(event.target.value)}>
                <option value="">不指定阶段</option>
                {project.milestones.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
          )}
          <button type="submit" disabled={busy} className="px-btn-primary self-end rounded-[var(--radius-sm)] px-2 py-1.5">确认归入</button>
        </form>
      )}
    </motion.li>
  );
}

export function PersonalTodoWindow() {
  const phase = useSandglassStore((s) => s.phase);
  const loadError = useSandglassStore((s) => s.error);
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const settings = useSandglassStore((s) => s.settings);
  const hydrate = useSandglassStore((s) => s.hydrate);
  const appearance = useAppearance();
  const today = useToday();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void hydrate();
    let closed = false;
    let off: (() => void) | undefined;
    void desktopBridge.listenStateSync((source) => {
      if (source !== 'todo') void hydrate();
    }).then((dispose) => {
      if (closed) dispose();
      else off = dispose;
    }).catch(() => {});
    return () => {
      closed = true;
      off?.();
    };
  }, [hydrate]);

  useEffect(() => {
    document.documentElement.dataset.theme = appearance;
    document.documentElement.dataset.motif = settings.motif;
  }, [appearance, settings.motif]);

  const apply = async (action: PersonalTodoAction) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      if (desktopBridge.isDesktop()) {
        await savePersonalTodoAction(action);
        await hydrate();
      } else {
        await useSandglassStore.getState().applyPersonalTodoAction(action);
      }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addTodo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await apply({ kind: 'add', title })) {
      setTitle('');
      titleInput.current?.focus();
    }
  };

  const personal = tasks.filter((task) => task.personalTodoLane && !task.projectId);
  const completed = personal.filter((task) => task.done && task.completedAt !== null && isoDateOfTs(task.completedAt) === today);
  const availableProjects = projects.filter((project) => project.status !== 'done');

  return (
    <MotionConfig reducedMotion={settings.motion === 'reduce' ? 'always' : settings.motion === 'full' ? 'never' : 'user'}>
      <main className="min-h-screen bg-[var(--bg-window)] p-5 text-[var(--ink-primary)]">
        {phase === 'ready' ? (
          <>
            <form onSubmit={(event) => void addTodo(event)} className="mb-5 flex gap-2">
              <label className="min-w-0 flex-1">
                <span className="sr-only">待办标题</span>
                <input ref={titleInput} name="title" required value={title} onChange={(event) => setTitle(event.target.value)}
                  placeholder="记一条待办" className={`${field} h-9 w-full text-sm`} />
              </label>
              <button type="submit" disabled={busy} className="px-btn-primary flex h-9 shrink-0 items-center gap-1 rounded-[var(--radius-md)] px-3 text-xs">
                <Plus size={14} aria-hidden="true" />
                添加
              </button>
            </form>
            {error && <p role="alert" className="mb-3 text-xs text-[var(--danger)]">{error}</p>}
            {LANES.map(({ key, label }) => {
              const pending = personal.filter((task) => !task.done && task.personalTodoLane === key);
              return (
                <section key={key} aria-label={label} className="mb-4">
                  <h2 className="sg-section-title">{label} <span className="font-mono-num text-xs text-[var(--ink-muted)]">{pending.length}</span></h2>
                  <ul>
                    <AnimatePresence initial={false}>
                      {pending.map((task) => <TodoRow key={task.id} task={task} projects={availableProjects} busy={busy} apply={apply} />)}
                    </AnimatePresence>
                  </ul>
                  {pending.length === 0 && <p className="py-2 text-xs text-[var(--ink-muted)]">暂无待办</p>}
                </section>
              );
            })}
            {completed.length > 0 && (
              <details className="pt-1">
                <summary className="cursor-pointer text-xs text-[var(--ink-muted)]">今日已完成 {completed.length}</summary>
                <ul>{completed.map((task) => <TodoRow key={task.id} task={task} projects={availableProjects} busy={busy} apply={apply} />)}</ul>
              </details>
            )}
          </>
        ) : (
          <div className="text-sm">
            {phase === 'loading' ? '正在读取待办…' : (
              <>
                <p role="alert">{loadError}</p>
                <button type="button" onClick={() => void hydrate()} className="sg-link mt-2">重新读取</button>
              </>
            )}
          </div>
        )}
      </main>
    </MotionConfig>
  );
}
