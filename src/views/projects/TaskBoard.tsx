import { useMemo, useState } from 'react';
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Check, Flag, GripVertical, Play, Plus } from 'lucide-react';
import { DeliverableChip, MilestoneChip, PriorityMark } from '../../components/EntityChip';
import { phaseCode, phaseName } from '../../domain/phase';
import { TASK_BOARD_LABEL, type Project, type Task, type TaskBoardStatus } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';

const BOARD_COLS: TaskBoardStatus[] = ['todo', 'doing', 'review', 'done'];
const RECENT_DONE_DAYS = 7;

function TaskBoardCard({
  task,
  milestoneLabel,
  deliverableLabel,
  color,
  onEdit,
  onFocus,
}: {
  task: Task;
  milestoneLabel: string | null;
  deliverableLabel: string | null;
  color: string;
  onEdit: () => void;
  onFocus: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
  });
  const doneSubs = task.subtasks.filter((s) => s.done).length;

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
      className="rounded-[var(--radius-md)] p-3 transition-shadow hover:border-[var(--hairline-strong)]"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {milestoneLabel && <MilestoneChip label={milestoneLabel} color={color} />}
          {task.priority === 'high' && <PriorityMark />}
        </div>
        <button
          {...listeners}
          {...attributes}
          aria-label={`拖动任务 ${task.title}`}
          className="shrink-0 cursor-grab rounded p-0.5 active:cursor-grabbing"
          style={{ color: 'var(--ink-muted)' }}
        >
          <GripVertical size={13} />
        </button>
      </div>

      <button
        type="button"
        onClick={onEdit}
        className={`mb-2 block text-left text-[13.5px] font-semibold leading-snug hover:text-[var(--accent-ink)] ${
          task.done ? 'line-through opacity-65' : ''
        }`}
      >
        {task.title}
      </button>

      {deliverableLabel && (
        <div className="mb-2 flex min-w-0">
          <DeliverableChip label={deliverableLabel} />
        </div>
      )}

      <div
        className="font-mono-num flex items-center justify-between pt-2 text-[11px]"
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
        {!task.done && (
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
  color,
  onEdit,
  onFocus,
  onAdd,
}: {
  status: TaskBoardStatus;
  tasks: Task[];
  milestoneMap: Map<string, string>;
  deliverableMap: Map<string, string>;
  color: string;
  onEdit: (id: string) => void;
  onFocus: (id: string) => void;
  onAdd: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `board:${status}` });
  // 「已完成」只摆最近一周完成的，更早的收起来，不然用久了这一列会无限变长
  const [showOlder, setShowOlder] = useState(false);
  const cutoff = Date.now() - RECENT_DONE_DAYS * 86_400_000;
  const older = status === 'done' ? tasks.filter((t) => (t.completedAt ?? 0) < cutoff) : [];
  const shown = showOlder || older.length === 0 ? tasks : tasks.filter((t) => (t.completedAt ?? 0) >= cutoff);
  return (
    <div
      ref={setNodeRef}
      className="flex min-h-[420px] flex-col gap-2 rounded-[var(--radius-lg)] p-1.5 transition-colors"
      style={{
        background: isOver ? 'var(--accent-soft)' : 'transparent',
        outline: isOver ? '1.5px dashed var(--accent)' : '1.5px dashed transparent',
      }}
    >
      <div className="flex items-center justify-between px-1 pb-1">
        <span className="sg-label flex items-baseline gap-1.5">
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
          milestoneLabel={t.milestoneId ? milestoneMap.get(t.milestoneId) ?? null : null}
          deliverableLabel={t.deliverableId ? deliverableMap.get(t.deliverableId) ?? null : null}
          color={color}
          onEdit={() => onEdit(t.id)}
          onFocus={() => onFocus(t.id)}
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

/** 阶段任务板：按阶段筛选，四列之间拖动换状态 */
export function TaskBoard({
  project,
  projectTasks,
  milestoneFilter,
  setMilestoneFilter,
}: {
  project: Project;
  projectTasks: Task[];
  milestoneFilter: string;
  setMilestoneFilter: (id: string) => void;
}) {
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const startFocus = useSandglassStore((s) => s.startFocus);
  const setView = useSandglassStore((s) => s.setView);
  const moveTaskBoardStatus = useSandglassStore((s) => s.moveTaskBoardStatus);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const boardTasks = useMemo(
    () => (milestoneFilter === 'all' ? projectTasks : projectTasks.filter((t) => t.milestoneId === milestoneFilter)),
    [milestoneFilter, projectTasks],
  );

  const milestoneMap = useMemo(() => {
    const map = new Map<string, string>();
    project.milestones.forEach((m, idx) => {
      const name = phaseName(m.title);
      map.set(m.id, `${phaseCode(idx)} · ${name.length > 8 ? `${name.slice(0, 8)}…` : name}`);
    });
    return map;
  }, [project]);

  const deliverableMap = useMemo(() => new Map(project.deliverables.map((d) => [d.id, d.title])), [project]);

  const handleDragEnd = (event: DragEndEvent) => {
    const overId = String(event.over?.id ?? '');
    if (!overId.startsWith('board:')) return;
    void moveTaskBoardStatus(String(event.active.id), overId.slice(6) as TaskBoardStatus);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        {/* 阶段多、名字长时在一行里横向滚动，不把「新建任务」挤到下一行 */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => setMilestoneFilter('all')}
            className="shrink-0 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium"
            style={{
              background: milestoneFilter === 'all' ? 'var(--accent-soft)' : 'transparent',
              color: milestoneFilter === 'all' ? 'var(--accent-ink)' : 'var(--ink-secondary)',
            }}
          >
            全部阶段
          </button>
          {project.milestones.map((ms, idx) => (
            <button
              key={ms.id}
              type="button"
              onClick={() => setMilestoneFilter(ms.id)}
              title={phaseName(ms.title)}
              className="flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium"
              style={{
                background: milestoneFilter === ms.id ? `color-mix(in srgb, ${project.color} 14%, transparent)` : 'transparent',
                boxShadow: milestoneFilter === ms.id ? `inset 0 0 0 1px color-mix(in srgb, ${project.color} 50%, transparent)` : undefined,
                color: milestoneFilter === ms.id ? 'var(--ink-primary)' : ms.done ? 'var(--ink-muted)' : 'var(--ink-secondary)',
              }}
            >
              {ms.done ? (
                <Check size={11} strokeWidth={3} style={{ color: project.color }} />
              ) : (
                <Flag size={10} strokeWidth={2.4} style={{ color: project.color }} />
              )}
              <span className="font-bold">{phaseCode(idx)}</span>
              <span className="max-w-[12em] truncate">{phaseName(ms.title)}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            openTaskDialog({
              defaultProjectId: project.id,
              defaultMilestoneId:
                milestoneFilter !== 'all'
                  ? milestoneFilter
                  : project.milestones.find((m) => !m.done)?.id ?? null,
            })
          }
          className="px-btn-primary flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] px-3 text-xs font-semibold"
          style={{ background: 'var(--accent)' }}
        >
          <Plus size={13} />
          新建任务
        </button>
      </div>

      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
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
              color={project.color}
              onEdit={(id) => openTaskDialog({ taskId: id })}
              onFocus={(id) => {
                startFocus(id, 'pomodoro');
                setView('today');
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
