import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import type { NoteItem, NoteRef } from '../domain/types';
import { phaseCode, phaseName } from '../domain/phase';
import { resolveNoteRef, sameRef } from '../domain/noteRefs';
import { useSandglassStore } from '../store/useSandglassStore';
import { DeliverableChip, MilestoneChip, TaskChip } from './EntityChip';

/**
 * 笔记的「关联」行：把笔记挂到所属项目的阶段 / 任务 / 交付物上（可多选）。
 * 反向在任务弹窗、阶段页与阶段汇报里都能看到这篇笔记。
 */
export function NoteRefsBar({ note }: { note: NoteItem }) {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const updateNote = useSandglassStore((s) => s.updateNote);
  const project = projects.find((p) => p.id === note.projectId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // 按钮靠右时弹层改为右对齐，避免溢出容器
  const [alignRight, setAlignRight] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const resolved = useMemo(
    () => note.refs.map((r) => resolveNoteRef(r, project, tasks)).filter((x): x is NonNullable<typeof x> => !!x),
    [note.refs, project, tasks],
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 关联增减会让按钮换行移动，打开期间每次都重新判断
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setAlignRight(rect.left + 320 > window.innerWidth - 16);
  }, [open, resolved.length]);

  if (!project) {
    return (
      <div className="mb-3 text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
        选择所属项目后，可以把这篇笔记关联到它的阶段、任务或交付物。
      </div>
    );
  }

  const has = (ref: NoteRef) => note.refs.some((r) => sameRef(r, ref));
  const toggle = (ref: NoteRef) =>
    void updateNote(note.id, { refs: has(ref) ? note.refs.filter((r) => !sameRef(r, ref)) : [...note.refs, ref] });

  const q = query.trim().toLowerCase();
  const match = (text: string) => !q || text.toLowerCase().includes(q);
  const phaseOptions = project.milestones
    .map((m, idx) => ({ ref: { kind: 'milestone', id: m.id } as NoteRef, label: `${phaseCode(idx)} · ${phaseName(m.title)}`, done: m.done }))
    .filter((o) => match(o.label));
  const deliverableOptions = project.deliverables
    .map((d) => ({ ref: { kind: 'deliverable', id: d.id } as NoteRef, label: d.title, done: d.status === 'delivered' }))
    .filter((o) => match(o.label));
  const taskOptions = tasks
    .filter((t) => t.projectId === project.id)
    .sort((a, b) => Number(a.done) - Number(b.done) || b.updatedAt - a.updatedAt)
    .map((t) => ({ ref: { kind: 'task', id: t.id } as NoteRef, label: t.title, done: t.done }))
    .filter((o) => match(o.label));

  const groups = [
    { title: '阶段', items: phaseOptions },
    { title: '交付物', items: deliverableOptions },
    { title: '任务', items: taskOptions },
  ];

  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5">
      <span className="sg-label mr-1">关联</span>
      {resolved.length === 0 && (
        <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
          还没关联——挂到阶段 / 任务 / 交付物上，复盘和阶段汇报会自动带上它
        </span>
      )}
      {resolved.map(({ ref, label }) => (
        <span key={`${ref.kind}:${ref.id}`} className="group inline-flex min-w-0 max-w-[260px] items-center">
          {ref.kind === 'milestone' ? (
            <MilestoneChip label={label} color={project.color} />
          ) : ref.kind === 'deliverable' ? (
            <DeliverableChip label={label} />
          ) : (
            <TaskChip label={label} />
          )}
          <button
            type="button"
            onClick={() => toggle(ref)}
            aria-label={`取消关联：${label}`}
            className="ml-0.5 rounded p-0.5 opacity-40 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-100"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X size={11} />
          </button>
        </span>
      ))}

      <div ref={panelRef} className="relative">
        <button
          type="button"
          ref={buttonRef}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex h-6 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-[11.5px] font-medium hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--accent-ink)' }}
        >
          <Plus size={12} />
          关联
        </button>
        {open && (
          <div
            role="dialog"
            aria-label="选择要关联的阶段、交付物或任务"
            className={`absolute top-8 z-30 ${alignRight ? 'right-0' : 'left-0'} flex max-h-[360px] w-[320px] flex-col rounded-[var(--radius-lg)] p-2`}
            style={{ background: 'var(--bg-popover)', border: '1px solid var(--hairline-strong)', boxShadow: 'var(--shadow-float)' }}
          >
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`在「${project.title}」里搜索`}
              className="mb-1.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-xs outline-none"
            />
            <div className="min-h-0 flex-1 overflow-y-auto">
              {groups.map((g) =>
                g.items.length === 0 ? null : (
                  <div key={g.title} className="mb-1">
                    <div className="sg-label px-1.5 pb-0.5 pt-1.5">{g.title}</div>
                    {g.items.map((o) => {
                      const on = has(o.ref);
                      return (
                        <button
                          key={o.ref.id}
                          type="button"
                          onClick={() => toggle(o.ref)}
                          className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)]"
                          style={{ color: o.done ? 'var(--ink-muted)' : 'var(--ink-primary)' }}
                        >
                          <span
                            className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px]"
                            style={{
                              border: `1.5px solid ${on ? 'var(--accent)' : 'var(--hairline-strong)'}`,
                              background: on ? 'var(--accent)' : 'transparent',
                              color: 'var(--on-accent)',
                            }}
                          >
                            {on && <Check size={9} strokeWidth={3.5} />}
                          </span>
                          <span className="truncate">{o.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ),
              )}
              {groups.every((g) => g.items.length === 0) && (
                <p className="px-1.5 py-3 text-xs" style={{ color: 'var(--ink-muted)' }}>
                  没有匹配的阶段、交付物或任务
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
