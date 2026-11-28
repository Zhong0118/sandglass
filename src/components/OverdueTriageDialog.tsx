import { useMemo, useState } from 'react';
import { CalendarDays, Check, Scissors, X } from 'lucide-react';
import { Dialog } from './Dialog';
import { isOverdue, liveTasks } from '../domain/projectStatus';
import type { Task } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { daysFromToday, getWeekDates, shiftIso, todayIso } from '../utils/date';

const PAGE_SIZE = 50;

/** 逾期整理：一次把逾期的任务改到今天 / 明天 / 下周一 / 某天，或去掉截止日、直接完成 */
export function OverdueTriageDialog() {
  const open = useSandglassStore((s) => s.triageOpen);
  const taskDialogOpen = useSandglassStore((s) => s.taskDialog.open);
  const setOpen = useSandglassStore((s) => s.setTriageOpen);
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const rescheduleTasks = useSandglassStore((s) => s.rescheduleTasks);
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const [pickFor, setPickFor] = useState<string | 'all' | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const today = todayIso();
  // 按项目分组，组内最早逾期的在前；没有项目的放最后
  const triage = useMemo(() => {
    if (!open || taskDialogOpen) return null;
    const byProject = new Map<string | null, Task[]>();
    for (const task of liveTasks(tasks, projects)) {
      if (!isOverdue(task, today)) continue;
      const group = byProject.get(task.projectId);
      if (group) group.push(task);
      else byProject.set(task.projectId, [task]);
    }
    const groups = [...projects, null].flatMap((project) => {
      const group = byProject.get(project?.id ?? null);
      if (!group) return [];
      group.sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
      return [{ project, tasks: group }];
    });
    return { groups, allIds: groups.flatMap((group) => group.tasks.map((task) => task.id)) };
  }, [open, taskDialogOpen, projects, tasks, today]);

  // 任务编辑打开时立即收起整理弹窗，关闭编辑后继续整理。
  if (taskDialogOpen) return null;

  const allIds = triage?.allIds ?? [];
  const visibleGroups = [];
  let remaining = visibleLimit;
  for (const group of triage?.groups ?? []) {
    if (remaining <= 0) break;
    visibleGroups.push({ ...group, visibleTasks: group.tasks.slice(0, remaining) });
    remaining -= group.tasks.length;
  }
  const targets = {
    today,
    tomorrow: shiftIso(today, 1),
    nextMonday: getWeekDates(shiftIso(today, 7))[0],
  };

  const close = () => {
    setPickFor(null);
    setVisibleLimit(PAGE_SIZE);
    setOpen(false);
  };

  const move = (ids: string[], due: string | null) => {
    void rescheduleTasks(ids, due);
    setPickFor(null);
  };

  const quick = 'rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]';

  // 手动键入年份时会先出现残缺的日期，早于今天的值一律忽略
  const datePick = (ids: string[]) => (
    <input
      type="date"
      autoFocus
      min={today}
      aria-label="选择新的截止日期"
      onChange={(e) => e.target.value >= today && move(ids, e.target.value)}
      onBlur={() => setPickFor(null)}
      className="font-mono-num rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] outline-none"
      style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
    />
  );

  return (
    <Dialog open={open} onClose={close} size="lg" ariaLabel="整理逾期任务">
      <div className="flex max-h-[78vh] flex-col">
        <div className="flex items-start justify-between gap-3 px-6 pb-3 pt-5" style={{ borderBottom: '1px solid var(--hairline)' }}>
          <div>
            <div className="text-sm font-semibold">整理逾期任务 {allIds.length > 0 && <span className="font-mono-num" style={{ color: 'var(--danger)' }}>{allIds.length}</span>}</div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              每一项决定一下：今天做、改到哪天、去掉截止日，或者其实已经做完了。
            </p>
          </div>
          <button type="button" onClick={close} aria-label="关闭弹窗">
            <X size={16} />
          </button>
        </div>

        {allIds.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 px-6 py-2.5 text-xs" style={{ borderBottom: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}>
            <span style={{ color: 'var(--ink-muted)' }}>全部 {allIds.length} 项改到</span>
            <button type="button" className={quick} style={{ background: 'var(--badge-bg)' }} onClick={() => move(allIds, targets.today)}>今天</button>
            <button type="button" className={quick} style={{ background: 'var(--badge-bg)' }} onClick={() => move(allIds, targets.tomorrow)}>明天</button>
            <button type="button" className={quick} style={{ background: 'var(--badge-bg)' }} onClick={() => move(allIds, targets.nextMonday)}>下周一</button>
            {pickFor === 'all' ? (
              datePick(allIds)
            ) : (
              <button type="button" className={`${quick} flex items-center gap-1`} style={{ background: 'var(--badge-bg)' }} onClick={() => setPickFor('all')}>
                <CalendarDays size={11} />
                某天
              </button>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3">
          {allIds.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>
              <Check size={20} style={{ color: 'var(--success)' }} />
              没有逾期的任务了。
              <button type="button" onClick={close} className="px-btn-primary rounded-[var(--radius-sm)] px-4 py-1.5 font-semibold text-[var(--on-accent)]" style={{ background: 'var(--accent)' }}>
                好
              </button>
            </div>
          ) : (
            visibleGroups.map((g) => (
              <div key={g.project?.id ?? 'none'} className="mb-4">
                <div className="sg-label mb-1 flex items-center gap-1.5">
                  {g.project && <span className="h-2 w-2 rounded-[var(--radius-dot)]" style={{ background: g.project.color }} />}
                  <span className="truncate">{g.project?.title ?? '无项目'}</span>
                  <span className="font-mono-num">{g.tasks.length}</span>
                </div>
                {g.visibleTasks.map((t) => (
                  <div key={t.id} className="sg-row flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(t.id)}
                      aria-label={`已经做完：${t.title}`}
                      title="其实已经做完了"
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px] hover:bg-[var(--accent-soft)]"
                      style={{ borderColor: 'var(--danger)' }}
                    />
                    <button type="button" onClick={() => openTaskDialog({ taskId: t.id })} className="min-w-0 flex-1 truncate text-left text-[12.5px] hover:text-[var(--accent-ink)]">
                      {t.title}
                    </button>
                    <span className="font-mono-num shrink-0 text-[11px]" style={{ color: 'var(--danger)' }}>
                      逾期 {-daysFromToday(t.dueDate!, today)} 天
                    </span>
                    <div className="flex w-full shrink-0 flex-wrap items-center gap-1 pl-6 sm:w-auto sm:pl-0">
                      <button type="button" className={quick} onClick={() => move([t.id], targets.today)}>今天</button>
                      <button type="button" className={quick} onClick={() => move([t.id], targets.tomorrow)}>明天</button>
                      <button type="button" className={quick} onClick={() => move([t.id], targets.nextMonday)}>下周一</button>
                      {pickFor === t.id ? (
                        datePick([t.id])
                      ) : (
                        <button type="button" className={quick} onClick={() => setPickFor(t.id)} aria-label={`改到某天：${t.title}`} title="改到某天">
                          <CalendarDays size={12} />
                        </button>
                      )}
                      <button type="button" className={quick} style={{ color: 'var(--ink-muted)' }} onClick={() => move([t.id], null)} title={t.scheduledDate === today ? '去掉截止日，保留今天的排期' : '去掉截止日，它就离开「今天要做」'}>
                        去掉截止
                      </button>
                    </div>
                    {t.deferCount >= 3 && (
                      <button
                        type="button"
                        onClick={() => openTaskDialog({ taskId: t.id })}
                        className="flex w-full items-center gap-1 pl-6 text-left text-[11px]"
                        style={{ color: 'var(--warning)' }}
                      >
                        <Scissors size={11} />
                        已经顺延 {t.deferCount} 次，可能太大了：拆成几个 10 分钟能开始的子步骤
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))
          )}
          {allIds.length > visibleLimit && (
            <button
              type="button"
              className="px-btn w-full rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
              onClick={() => setVisibleLimit((limit) => limit + PAGE_SIZE)}
            >
              显示更多（剩余 {allIds.length - visibleLimit} 项）
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
