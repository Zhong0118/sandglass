import { markOf, useMarks } from '../../assistant/marks';
import { DraftDate, DraftSteps } from '../../components/DraftMark';
import { revealRecord } from '../revealRecord';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { DndContext, DragOverlay, PointerSensor, useDndContext, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Flag, GripVertical, PackageCheck, Play, Plus, Star } from 'lucide-react';
import { Select } from '../../components/Select';
import { Segmented } from '../../components/Segmented';
import { StatusMark } from '../../components/StatusMark';
import { TASK_TONE } from '../../components/statusOptions';
import { DeliverableChip, PriorityMark } from '../../components/EntityChip';
import { phaseCode, phaseName } from '../../domain/phase';
import { canStartTaskFocus } from '../../domain/projectStatus';
import { TASK_BOARD_LABEL, type Project, type Task, type TaskBoardStatus } from '../../domain/types';
import { WaitingChip } from '../../components/WaitingChip';
import { useToday } from '../../hooks/useToday';
import { useSessionScroll } from '../../hooks/useSessionState';
import { ReviewSource } from '../../components/Intake';
import { useSandglassStore } from '../../store/useSandglassStore';
import { isImeKey } from '../../utils/ime';

const BOARD_COLS: TaskBoardStatus[] = ['todo', 'doing', 'review', 'done'];
const RECENT_DONE_DAYS = 7;
const statusOptions = BOARD_COLS.map(value => ({ value, label: TASK_BOARD_LABEL[value], icon: <StatusMark status={value} /> }));
const statusTabs = statusOptions.map(({ value, label }) => ({ key: value, label }));

// 预览放在滚动列外，拖到另一列时不会被原列裁掉。
function BoardDragPreview() {
  const { active } = useDndContext();
  return createPortal(
    <DragOverlay dropAnimation={null}>
      {active && <div aria-hidden className="flex h-full items-center rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--bg-surface)] p-3 text-[13.5px] font-semibold shadow-[var(--shadow-float)]">
        <span className="line-clamp-3 break-words">{active.data.current?.title}</span>
      </div>}
    </DragOverlay>, document.body,
  );
}

function ReviewActions({ task }: { task: Task }) {
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState('');
  const back = useRef<HTMLButtonElement>(null);
  const store = useSandglassStore.getState;
  function cancel() {
    flushSync(() => { setReturning(false); setReason(''); });
    back.current?.focus({ preventScroll: true });
  }
  if (returning) return <form className="mt-1.5 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs"
    onKeyDown={e => {
      if (isImeKey(e.nativeEvent)) { if (e.key === 'Enter') e.preventDefault(); return; }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }}
    onSubmit={e => {
      e.preventDefault();
      const latest = store().tasks.find(t => t.id === task.id);
      if (!latest || latest.done || latest.boardStatus !== 'review') return;
      void store().updateTask(task.id, { boardStatus: 'doing',
        ...(reason.trim() && { notes: [latest.notes, '退回原因：' + reason.trim()].filter(Boolean).join('\n') }) });
    }}>
    <input autoFocus aria-label="退回原因" placeholder="退回原因（选填）" title="回车退回，Esc 取消"
      className="h-7 min-w-0 flex-1 basis-[9.5rem] rounded-[var(--radius-sm)] px-2" value={reason} onChange={e => setReason(e.target.value)} />
    <span className="flex h-6 shrink-0 items-center gap-3">
      <button type="button" className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]" onClick={cancel}>取消</button>
      <button type="submit" className="sg-link font-medium">确认退回</button>
    </span>
  </form>;
  return <div className="mt-1 flex flex-wrap items-center justify-end gap-x-3 text-xs">
    {task.projectId && <ReviewSource projectId={task.projectId} object="task" id={task.id} className="mr-auto" />}
    <span className="flex h-6 shrink-0 items-center gap-3">
      <button type="button" ref={back} title="退回进行中，可写原因" className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]" onClick={() => setReturning(true)}>退回</button>
      <button type="button" className="sg-link font-medium" onClick={() => void store().toggleTaskDone(task.id)}>核验通过</button>
    </span>
  </div>;
}

function TaskBoardCard({
  task,
  phase,
  milestoneFilter,
  deliverableLabel,
  sameDeliverable,
  color,
  canMove,
  onEdit,
  onFocus,
  today,
}: {
  today: string;
  task: Task;
  phase?: { code: string; label: string };
  milestoneFilter: string;
  deliverableLabel: string | null;
  /** 和同列上一张卡是同一个交付物 */
  sameDeliverable: boolean;
  color: string;
  canMove: boolean;
  onEdit: () => void;
  onFocus?: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: task.id, data: { title: task.title },
  });
  const projects = useSandglassStore(s => s.projects);
  const upstream = task.waitingOn;
  const wait = task.waitingFor && !task.done && <WaitingChip task={task} today={today} currentProjectId={task.projectId} projects={projects} />;
  const doneSubs = task.subtasks.filter((s) => s.done).length;
  const mark = useMarks(s => markOf(s.mark, `task:${task.id}`));

  const focus = !task.done && task.isFocus;
  const high = !task.done && task.priority === 'high';
  const handle = (
    <button
      {...listeners}
      {...attributes}
      aria-label={`拖动任务 ${task.title}`}
      className="shrink-0 cursor-grab rounded p-0.5 opacity-35 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing @max-[432px]:hidden"
      style={{ color: 'var(--ink-muted)' }}
    >
      <GripVertical size={13} />
    </button>
  );

  return (
    <div
      ref={setNodeRef}
      data-mark={mark}
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--hairline)',
        opacity: isDragging ? 0.35 : 1,
      }}
      className="sg-record-row group min-w-0 rounded-[var(--radius-md)] p-2 transition-shadow hover:shadow-[var(--shadow-card)] motion-reduce:transition-none @min-[930px]:p-3"
    >
      <div className={'flex items-start justify-between gap-2' + (mark ? ' pr-3' : '')}>
        <button
          type="button"
          id={'record-' + task.id}
          onClick={onEdit}
          aria-description={phase?.label}
          className={`min-w-0 break-words text-left text-[13.5px] font-semibold leading-snug hover:text-[var(--accent-ink)] ${
            task.done ? 'line-through opacity-65' : ''
          }`}
        >
          {task.title}
        </button>
        {handle}
      </div>

      {canMove && !task.done && task.boardStatus === 'review' && <ReviewActions task={task} />}
      {wait && <div className="mt-1.5">
        {upstream?.kind === 'deliverable' && projects.some(p => p.id === upstream.projectId && p.deliverables.some(d => d.id === upstream.id))
          ? <button type="button" id={'board-wait-' + task.id} aria-label={'查看等待的交付物：' + task.waitingFor} className="flex max-w-full hover:underline"
            onClick={() => useSandglassStore.getState().openDeliverable(upstream.projectId, upstream.id,
              { label: task.title, projectTarget: { kind: 'tab', tab: 'board', phase: milestoneFilter, sourceId: 'board-wait-' + task.id } })}>{wait}</button>
          : wait}
      </div>}
      {(focus || high || phase || deliverableLabel) && <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--ink-muted)]">
        {focus && <Star size={12} aria-label="今日主推" className="shrink-0 fill-current text-[var(--accent-ink)]" />}
        {high && <span className="flex shrink-0"><PriorityMark /></span>}
        {phase && <span title={phase.label} className="flex shrink-0 items-center gap-1">
          <Flag size={11} style={{ color }} />{phase.code}
        </span>}
        {deliverableLabel && (sameDeliverable
          ? <span title={'交付物：' + deliverableLabel} className="flex shrink-0 items-center gap-1"><PackageCheck size={11} />同上</span>
          : <DeliverableChip label={deliverableLabel} />)}
      </div>}
      <div className="mt-2 empty:hidden"><DraftSteps taskId={task.id} /></div>

      <div className="font-mono-num mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[12px] text-[var(--ink-muted)] @min-[930px]:mt-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {task.subtasks.length > 0 && (
            <span className="whitespace-nowrap">
              子步 {doneSubs}/{task.subtasks.length}
            </span>
          )}
          <span>{task.actualMinutes > 0 ? `${task.actualMinutes}m` : `${task.estimatedMinutes}m`}</span>
          {task.dueDate && <DraftDate mark={`task:${task.id}`} name={task.title}><span>{task.dueDate.slice(5)}</span></DraftDate>}
        </div>
        {canMove && (
          <Select ariaLabel={`移动任务：${task.title}`} display="移至" variant="ghost" align="end"
            className="ml-auto shrink-0 font-sans @min-[930px]:hidden" value={task.boardStatus} options={statusOptions}
            onChange={(next) => void useSandglassStore.getState().moveTaskBoardStatus(task.id, next)} />
        )}
        {onFocus && (
          <button
            type="button"
            onClick={onFocus}
            title="开始专注此任务"
            aria-label="专注"
            className="flex h-5 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 font-sans font-semibold hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]"
            style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
          >
            <Play size={9} />
            <span className="@min-[432px]:@max-[540px]:hidden">专注</span>
          </button>
        )}
      </div>
    </div>
  );
}

function TaskBoardColumn({
  status,
  active,
  milestoneFilter,
  tasks,
  milestoneMap,
  deliverableMap,
  project,
  onEdit,
  onFocus,
  onAdd,
}: {
  status: TaskBoardStatus;
  active: boolean;
  milestoneFilter: string;
  tasks: Task[];
  milestoneMap: Map<string, { code: string; label: string }>;
  deliverableMap: Map<string, string>;
  project: Project;
  onEdit: (id: string) => void;
  onFocus: (id: string) => void;
  onAdd: () => void;
}) {
  const today = useToday();
  const { setNodeRef, isOver } = useDroppable({ id: `board:${status}` });
  const scroll = useSessionScroll(`board:${project.id}:${milestoneFilter}:${status}`);
  // 「已完成」只摆最近一周完成的，更早的收起来，不然用久了这一列会无限变长
  const [showOlder, setShowOlder] = useState(false);
  const cutoff = Date.now() - RECENT_DONE_DAYS * 86_400_000;
  const older = status === 'done' ? tasks.filter((t) => (t.completedAt ?? 0) < cutoff) : [];
  const target = useSandglassStore(s => s.pendingRow?.view === 'projects' ? s.pendingRow : undefined);
  const targetHidden = !!target && !showOlder && older.some(t => t.id === target.id);
  useLayoutEffect(() => {
    if (!target || !active || !tasks.some(t => t.id === target.id)) return;
    if (targetHidden) { setShowOlder(true); return; }
    revealRecord(target);
  }, [active, target, tasks, targetHidden]);
  const shown = showOlder || older.length === 0 ? tasks : tasks.filter((t) => (t.completedAt ?? 0) >= cutoff);
  return (
    <div
      ref={setNodeRef}
      className={`${active ? 'flex' : 'hidden @min-[432px]:flex'} min-h-0 min-w-0 flex-col gap-1.5 rounded-[var(--radius-lg)] p-1.5 transition-colors motion-reduce:transition-none`}
      style={{
        background: isOver ? 'var(--accent-soft)' : 'transparent',
        outline: isOver ? '1.5px dashed var(--accent)' : '1.5px dashed transparent',
      }}
    >
      <div className="flex h-6 shrink-0 items-center justify-between border-b border-[var(--hairline-strong)] px-1 pb-1">
        <span className="sg-label flex items-center gap-1.5" style={{ color: TASK_TONE[status].fg }} title={status === 'review' ? '核对任务是否做完，确认后移到已完成。交付物能否接受，在「阶段与交付」里验收' : undefined}>
          <StatusMark status={status} />
          {TASK_BOARD_LABEL[status]}
          <span className="font-mono-num">{tasks.length}</span>
        </span>
        <div className="flex items-center gap-1.5">
          {status === 'todo' && project.status !== 'done' && (
            <button
              type="button"
              onClick={onAdd}
              className="flex h-5 w-5 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--ink-muted)' }}
              aria-label="在此列新建任务"
            >
              <Plus size={13} />
            </button>
          )}
        </div>
      </div>

      <div ref={scroll} role="region" aria-label={TASK_BOARD_LABEL[status] + '任务'} tabIndex={0}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain rounded-[var(--radius-md)] p-0.5 focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
        {shown.map((t, i) => (
          <TaskBoardCard
            key={t.id}
            task={t}
            today={today}
            milestoneFilter={milestoneFilter}
            phase={t.milestoneId ? milestoneMap.get(t.milestoneId) : undefined}
            deliverableLabel={t.deliverableId ? deliverableMap.get(t.deliverableId) ?? null : null}
            sameDeliverable={!!t.deliverableId && shown[i - 1]?.deliverableId === t.deliverableId}
            color={project.color}
            canMove={project.status !== 'done'}
            onEdit={() => onEdit(t.id)}
            onFocus={canStartTaskFocus(t, project) ? () => onFocus(t.id) : undefined}
          />
        ))}

        {older.length > 0 && (
          <button
            type="button"
            onClick={() => setShowOlder((v) => !v)}
            className="w-full rounded-[var(--radius-md)] py-2 text-center text-[12px] hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            {showOlder ? '只看最近一周完成的' : `更早完成的 ${older.length} 项`}
          </button>
        )}

        {tasks.length === 0 && (
          <div
            className="rounded-[var(--radius-md)] py-8 text-center text-[12px]"
            style={{ color: 'var(--ink-muted)', border: '1px dashed var(--hairline-strong)' }}
          >
            <span className="@max-[432px]:hidden">拖入卡片切至「{TASK_BOARD_LABEL[status]}」</span>
            <span className="@min-[432px]:hidden">暂无{TASK_BOARD_LABEL[status]}任务</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** 任务板：四列之间拖动换状态；阶段筛选在上面的工具栏 */
export function TaskBoard({
  project,
  projectTasks,
  milestoneFilter,
}: {
  project: Project;
  projectTasks: Task[];
  milestoneFilter: string;
}) {
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const startFocus = useSandglassStore((s) => s.startFocus);
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const moveTaskBoardStatus = useSandglassStore((s) => s.moveTaskBoardStatus);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const columns = useMemo(() => {
    const groups: Record<TaskBoardStatus, Task[]> = { todo: [], doing: [], review: [], done: [] };
    for (const t of projectTasks) {
      if (milestoneFilter === 'all' || t.milestoneId === milestoneFilter) groups[t.boardStatus].push(t);
    }
    groups.done.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
    return groups;
  }, [milestoneFilter, projectTasks]);
  const [selected, setSelected] = useState<TaskBoardStatus | undefined>(() => {
    const target = useSandglassStore.getState().pendingProjectTarget;
    if (target?.kind !== 'tab' || !target.sourceId) return;
    return projectTasks.find(t => 'board-wait-' + t.id === target.sourceId)?.boardStatus;
  });
  const pendingId = useSandglassStore(s => s.pendingRow?.view === 'projects' ? s.pendingRow.id : undefined);
  const targetStatus = pendingId ? projectTasks.find(t => t.id === pendingId)?.boardStatus : undefined;
  useLayoutEffect(() => { if (targetStatus) setSelected(targetStatus); }, [targetStatus]);
  const active = targetStatus ?? selected ?? BOARD_COLS.find(status => columns[status].length) ?? 'todo';
  // 两列时整行都空，只给它留出标题和拖放区。
  const top = columns.todo.length + columns.doing.length;
  const bottom = columns.review.length + columns.done.length;
  const rows = top && !bottom ? '@min-[432px]:@max-[930px]:grid-rows-[1fr_130px]' :
    bottom && !top ? '@min-[432px]:@max-[930px]:grid-rows-[130px_1fr]' : '';

  const milestoneMap = useMemo(() => {
    const map = new Map<string, { code: string; label: string }>();
    // 筛了阶段时卡片上不再重复写阶段名
    if (milestoneFilter !== 'all') return map;
    project.milestones.forEach((m, idx) => {
      map.set(m.id, { code: phaseCode(idx), label: `${phaseCode(idx)} · ${phaseName(m.title)}` });
    });
    return map;
  }, [milestoneFilter, project]);

  const deliverableMap = useMemo(() => new Map(project.deliverables.map((d) => [d.id, d.title])), [project]);

  const handleDragEnd = (event: DragEndEvent) => {
    const overId = String(event.over?.id ?? '');
    if (!overId.startsWith('board:')) return;
    void moveTaskBoardStatus(String(event.active.id), overId.slice(6) as TaskBoardStatus);
  };

  return (
    <div className="@container flex min-h-[270px] flex-1 flex-col gap-2">
      <div className="self-start @min-[432px]:hidden">
        <Segmented label="任务状态" options={statusTabs} value={active} onChange={setSelected} />
      </div>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <div className={'grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 @min-[432px]:grid-cols-2 @min-[930px]:grid-cols-4 ' + rows}>
          {BOARD_COLS.map((status) => (
            <TaskBoardColumn
              key={milestoneFilter + ':' + status}
              status={status}
              active={status === active}
              milestoneFilter={milestoneFilter}
              tasks={columns[status]}
              milestoneMap={milestoneMap}
              deliverableMap={deliverableMap}
              project={project}
              onEdit={(id) => openTaskDialog({ taskId: id, projectTarget: { kind: 'tab', tab: 'board', phase: milestoneFilter } })}
              onFocus={(id) => {
                startFocus(id, 'pomodoro');
                jumpTo('today');
              }}
              onAdd={() =>
                openTaskDialog({
                  defaultProjectId: project.id,
                  defaultMilestoneId:
                    milestoneFilter !== 'all'
                      ? milestoneFilter
                      : project.milestones.find((m) => !m.done)?.id ?? null,
                })
              }
            />
          ))}
        </div>
        <BoardDragPreview />
      </DndContext>
    </div>
  );
}
