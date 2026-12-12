import { useMemo, useState } from 'react';
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Flag, GripVertical, Play, Plus, Star } from 'lucide-react';
import { Select } from '../../components/Select';
import { DeliverableChip, PriorityMark } from '../../components/EntityChip';
import { phaseCode, phaseName } from '../../domain/phase';
import { canStartTaskFocus } from '../../domain/projectStatus';
import { TASK_BOARD_LABEL, type Project, type Task, type TaskBoardStatus } from '../../domain/types';
import { WaitingChip } from '../../components/WaitingChip';
import { useToday } from '../../hooks/useToday';
import { useSandglassStore } from '../../store/useSandglassStore';

const BOARD_COLS: TaskBoardStatus[] = ['todo', 'doing', 'review', 'done'];
const RECENT_DONE_DAYS = 7;
const statusOptions = BOARD_COLS.map(value => ({ value, label: TASK_BOARD_LABEL[value] }));

function TaskBoardCard({
  task,
  milestoneLabel,
  deliverableLabel,
  color,
  canMove,
  onEdit,
  onFocus,
  today,
}: {
  today: string;
  task: Task;
  milestoneLabel: string | null;
  deliverableLabel: string | null;
  color: string;
  canMove: boolean;
  onEdit: () => void;
  onFocus?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
  });
  const projects = useSandglassStore(s => s.projects);
  const doneSubs = task.subtasks.filter((s) => s.done).length;

  const badges = milestoneLabel || (!task.done && (task.isFocus || task.priority === 'high'));
  const handle = (
    <button
      {...listeners}
      {...attributes}
      aria-label={`拖动任务 ${task.title}`}
      className="shrink-0 cursor-grab rounded p-0.5 opacity-35 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
      style={{ color: 'var(--ink-muted)' }}
    >
      <GripVertical size={13} />
    </button>
  );

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        background: 'var(--bg-surface)',
        border: '1px solid var(--hairline)',
        boxShadow: isDragging ? 'var(--shadow-float)' : 'none',
        opacity: isDragging ? 0.85 : 1,
      }}
      className="group min-w-0 rounded-[var(--radius-md)] p-3 transition-shadow hover:shadow-[var(--shadow-card)] motion-reduce:transition-none"
    >
      {badges && <div className="mb-1.5 flex items-center gap-1.5">
        {milestoneLabel && <span title={milestoneLabel} className="flex min-w-0 items-center gap-1 text-[11px] text-[var(--ink-muted)]">
          <Flag size={11} className="shrink-0" style={{ color }} />
          <span className="truncate">{milestoneLabel}</span>
        </span>}
        {!task.done && task.isFocus && <Star size={12} aria-label="今日主推" className="shrink-0 text-[var(--accent-ink)]" />}
        {!task.done && task.priority === 'high' && <span className="shrink-0"><PriorityMark /></span>}
        <span className="ml-auto flex shrink-0">{handle}</span>
      </div>}

      <div className="mb-2 flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onEdit}
          aria-description={milestoneLabel ?? undefined}
          className={`min-w-0 break-words text-left text-[13.5px] font-semibold leading-snug hover:text-[var(--accent-ink)] ${
            task.done ? 'line-through opacity-65' : ''
          }`}
        >
          {task.title}
        </button>
        {!badges && handle}
      </div>

      {task.waitingFor && <div className="mb-2"><WaitingChip task={task} today={today} currentProjectId={task.projectId} projects={projects} /></div>}
      {deliverableLabel && (
        <div className="mb-2 flex min-w-0">
          <DeliverableChip label={deliverableLabel} />
        </div>
      )}

      <div
        className="font-mono-num flex flex-wrap items-center justify-between gap-1 pt-2 text-[11px]"
        style={{ borderTop: '1px solid var(--hairline)', color: 'var(--ink-muted)' }}
      >
        <div className="flex items-center gap-2">
          {task.subtasks.length > 0 && (
            <span>
              子步 {doneSubs}/{task.subtasks.length}
            </span>
          )}
          <span>{task.actualMinutes > 0 ? `${task.actualMinutes}m` : `${task.estimatedMinutes}m`}</span>
          {task.dueDate && <span>{task.dueDate.slice(5)}</span>}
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
            className="flex h-5 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 font-sans font-semibold hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]"
            style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
          >
            <Play size={9} />
            专注
          </button>
        )}
      </div>
    </div>
  );
}

function TaskBoardColumn({
  status,
  tasks,
  milestoneMap,
  deliverableMap,
  project,
  onEdit,
  onFocus,
  onAdd,
}: {
  status: TaskBoardStatus;
  tasks: Task[];
  milestoneMap: Map<string, string>;
  deliverableMap: Map<string, string>;
  project: Project;
  onEdit: (id: string) => void;
  onFocus: (id: string) => void;
  onAdd: () => void;
}) {
  const today = useToday();
  const { setNodeRef, isOver } = useDroppable({ id: `board:${status}` });
  // 「已完成」只摆最近一周完成的，更早的收起来，不然用久了这一列会无限变长
  const [showOlder, setShowOlder] = useState(false);
  const cutoff = Date.now() - RECENT_DONE_DAYS * 86_400_000;
  const older = status === 'done' ? tasks.filter((t) => (t.completedAt ?? 0) < cutoff) : [];
  const shown = showOlder || older.length === 0 ? tasks : tasks.filter((t) => (t.completedAt ?? 0) >= cutoff);
  return (
    <div
      ref={setNodeRef}
      className="flex min-h-32 min-w-0 flex-col gap-2 rounded-[var(--radius-lg)] p-1.5 transition-colors motion-reduce:transition-none @min-[930px]:min-h-[420px]"
      style={{
        background: isOver ? 'var(--accent-soft)' : 'transparent',
        outline: isOver ? '1.5px dashed var(--accent)' : '1.5px dashed transparent',
      }}
    >
      <div className="flex items-center justify-between px-1 pb-1">
        <span className="sg-label flex items-baseline gap-1.5" title={status === 'review' ? '待验收的是任务。核对后可移到已完成，关联交付物在「阶段与交付」里单独验收' : undefined}>
          {TASK_BOARD_LABEL[status]}
          <span className="font-mono-num">{tasks.length}</span>
        </span>
        <div className="flex items-center gap-1.5">
          {status === 'todo' && (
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

      {shown.map((t) => (
        <TaskBoardCard
          key={t.id}
          task={t}
          today={today}
          milestoneLabel={t.milestoneId ? milestoneMap.get(t.milestoneId) ?? null : null}
          deliverableLabel={t.deliverableId ? deliverableMap.get(t.deliverableId) ?? null : null}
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
          className="rounded-[var(--radius-md)] py-2 text-center text-[11.5px] hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          {showOlder ? '只看最近一周完成的' : `更早完成的 ${older.length} 项`}
        </button>
      )}

      {tasks.length === 0 && (
        <div
          className="rounded-[var(--radius-md)] py-8 text-center text-[11.5px]"
          style={{ color: 'var(--ink-muted)', border: '1px dashed var(--hairline-strong)' }}
        >
          拖入卡片切至「{TASK_BOARD_LABEL[status]}」
        </div>
      )}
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

  const boardTasks = useMemo(
    () => (milestoneFilter === 'all' ? projectTasks : projectTasks.filter((t) => t.milestoneId === milestoneFilter)),
    [milestoneFilter, projectTasks],
  );

  const milestoneMap = useMemo(() => {
    const map = new Map<string, string>();
    // 筛了阶段时卡片上不再重复写阶段名
    if (milestoneFilter !== 'all') return map;
    project.milestones.forEach((m, idx) => {
      map.set(m.id, `${phaseCode(idx)} · ${phaseName(m.title)}`);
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
    <div className="@container flex flex-col gap-3">
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <div className="grid grid-cols-1 gap-3 @min-[480px]:grid-cols-2 @min-[930px]:grid-cols-4">
          {BOARD_COLS.map((status) => (
            <TaskBoardColumn
              key={status}
              status={status}
              tasks={
                status === 'done'
                  ? boardTasks.filter((t) => t.boardStatus === 'done').sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
                  : boardTasks.filter((t) => t.boardStatus === status)
              }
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
      </DndContext>
    </div>
  );
}
