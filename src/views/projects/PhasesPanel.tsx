import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Flag, FolderOpen, Layers, PackageCheck, Pencil, Trash2, X, Milestone, Package } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { MilestoneChip } from '../../components/EntityChip';
import { PixelMeter } from '../../components/PixelMeter';
import { RelatedNotes } from '../../components/RelatedNotes';
import { notesForPhase } from '../../domain/noteRefs';
import { phaseCode, phaseName, phaseOverdueDays } from '../../domain/phase';
import { phaseTaskCounts } from '../../domain/telemetry';
import type { Deliverable, Project, Task } from '../../domain/types';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso, todayIso } from '../../utils/date';
import { copyPhaseReport, openLocalPath } from './shared';
import { Select } from '../../components/Select';
import { DELIVERABLE_OPTIONS } from '../../components/statusOptions';
import { EmptyState } from '../../components/EmptyState';
import { isImeKey } from '../../utils/ime';
import { nextPhaseStart } from '../../domain/projectTemplates';
import { ProjectTemplateDialog } from './ProjectTemplateDialog';
import { PhaseDeadlineNotice } from './PhaseDeadlineNotice';

/** 「阶段与交付」：每个阶段的起止、交付物、阶段结论与相关笔记；新增 / 编辑阶段和交付物的弹窗 */
export function PhasesPanel({ project, projectTasks, focusedTarget }: { project: Project; projectTasks: Task[]; focusedTarget: { kind: 'milestone' | 'deliverable'; id: string } | null }) {
  const {
    tasks,
    notes: allNotes,
    addNote,
    openNote,
    openTaskDialog,
    addMilestone,
    updateMilestone,
    toggleMilestone,
    deleteMilestone,
    addDeliverable,
    updateDeliverable,
    deleteDeliverable,
    saveProjectAsTemplate,
  } = useSandglassStore();
  const focusedDeliverableId = focusedTarget?.kind === 'deliverable' ? focusedTarget.id : null;
  const phaseHeading = useRef<HTMLHeadingElement>(null);
  const deliverableControl = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusedTarget) return;
    const control = focusedTarget.kind === 'deliverable' ? deliverableControl.current : phaseHeading.current;
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: 'center' });
  }, [focusedTarget]);

  // 「存为模板」的命名框
  const [templateDraft, setTemplateDraft] = useState<{ projectId: string; name: string } | null>(null);
  const [showAppend, setShowAppend] = useState(false);
  const appendButton = useRef<HTMLButtonElement>(null);

  // 阶段弹窗
  const [showAddMilestone, setShowAddMilestone] = useState(false);
  const [msTitle, setMsTitle] = useState('');
  const [msStart, setMsStart] = useState(todayIso());
  const [msEnd, setMsEnd] = useState(shiftIso(todayIso(), 7));
  const reversedDates = !!msStart && !!msEnd && msEnd < msStart;
  // 不为空时，阶段 / 交付物弹窗处于「编辑」状态
  const [editMsId, setEditMsId] = useState<string | null>(null);
  const [editDelId, setEditDelId] = useState<string | null>(null);

  // 交付物弹窗
  const [showAddDeliverable, setShowAddDeliverable] = useState(false);
  const [delTitle, setDelTitle] = useState('');
  const [delMsId, setDelMsId] = useState<string>('');
  const [delTargetDate, setDelTargetDate] = useState(shiftIso(todayIso(), 7));
  const [delLocalPath, setDelLocalPath] = useState('');
  const [delLinkUrl, setDelLinkUrl] = useState('');

  const openPhaseSlip = useSandglassStore((s) => s.openPhaseSlip);
  const today = todayIso();
  const handleOpenLocalPath = openLocalPath;
  const handleCopyPhaseReport = (milestoneId: string | null) => copyPhaseReport(project, milestoneId);

  const renderDeliverable = (del: Deliverable) => {
    if (!project) return null;
    return (
      <div key={del.id} className="sg-row pb-2.5" style={{ background: del.id === focusedDeliverableId ? 'var(--accent-soft)' : undefined }}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold">
            <PackageCheck size={13} className="shrink-0" style={{ color: 'var(--ink-muted)' }} />
            <span className="truncate">{del.title}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Select
              ref={del.id === focusedDeliverableId ? deliverableControl : undefined}
              ariaLabel={`交付物验收状态：${del.title}`}
              title="验收这项交付物。确认成果后选择「已交付」"
              variant="chip"
              value={del.status}
              options={DELIVERABLE_OPTIONS}
              onChange={(status) => void updateDeliverable(project.id, del.id, { status })}
            />
            {del.localPath && (
              <button
                type="button"
                onClick={() => void handleOpenLocalPath(del.localPath)}
                title={`打开本地文件：${del.localPath}`}
                className="rounded p-1 hover:bg-[var(--bg-surface)]"
                style={{ color: 'var(--accent-ink)' }}
              >
                <FolderOpen size={12} />
              </button>
            )}
            {del.linkUrl && (
              <button
                type="button"
                onClick={() => void desktopBridge.openExternal(del.linkUrl)}
                title={del.linkUrl}
                className="rounded p-1 hover:bg-[var(--bg-surface)]"
                style={{ color: 'var(--accent-ink)' }}
              >
                <ExternalLink size={12} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEditDelId(del.id);
                setDelTitle(del.title);
                setDelMsId(del.milestoneId ?? '');
                setDelTargetDate(del.targetDate ?? '');
                setDelLocalPath(del.localPath);
                setDelLinkUrl(del.linkUrl);
                setShowAddDeliverable(true);
              }}
              className="rounded p-1 hover:bg-[var(--bg-surface)]"
              style={{ color: 'var(--ink-muted)' }}
              aria-label={`编辑交付物：${del.title}`}
              title="改名称、归属阶段、目标日期、路径与链接"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              onClick={() => void deleteDeliverable(project.id, del.id)}
              className="rounded p-1 hover:bg-[var(--danger-soft)]"
              style={{ color: 'var(--danger)' }}
              aria-label="删除交付物"
            >
              <X size={12} />
            </button>
          </div>
        </div>
        <input
          value={del.outcomeNote}
          onChange={(e) =>
            void updateDeliverable(project.id, del.id, {
              outcomeNote: e.target.value,
            })
          }
          placeholder="填写交付结果、量化指标或验收反馈…"
          className="w-full rounded-[var(--radius-sm)] px-2 py-1 text-xs outline-none"
          style={{ color: 'var(--ink-secondary)' }}
        />
      </div>
    );
  };

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            {project.milestones.length} 个阶段 · {project.deliverables.length} 个交付物
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditDelId(null);
                setDelTitle('');
                setDelLocalPath('');
                setDelLinkUrl('');
                setDelTargetDate(shiftIso(todayIso(), 7));
                setDelMsId(project.milestones.find((m) => !m.done)?.id ?? '');
                setShowAddDeliverable(true);
              }}
              className="px-btn flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-xs font-semibold"
              style={{ background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
            >
              <PackageCheck size={13} />
              新增交付物
            </button>
            {project.milestones.length > 0 &&
              (templateDraft?.projectId !== project.id ? (
                <button
                  type="button"
                  onClick={() => setTemplateDraft({ projectId: project.id, name: project.title })}
                  title="保存各阶段的名称、时长和交付物名称"
                  className="px-btn flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-xs font-semibold"
                  style={{ background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
                >
                  <Copy size={13} />
                  存为模板
                </button>
              ) : (
                <form
                  className="flex h-8 items-center gap-1 rounded-[var(--radius-md)] pl-2.5 pr-1 text-xs"
                  style={{ background: 'var(--bg-surface)', border: '1px solid var(--accent)' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveProjectAsTemplate(project.id, templateDraft.name);
                    setTemplateDraft(null);
                  }}
                >
                  <input
                    autoFocus
                    value={templateDraft.name}
                    onChange={(e) => setTemplateDraft({ projectId: project.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (isImeKey(e.nativeEvent)) return;
                      if (e.key === 'Escape') setTemplateDraft(null);
                    }}
                    placeholder="模板名称"
                    aria-label="模板名称"
                    className="w-36 bg-transparent outline-none"
                    style={{ color: 'var(--ink-primary)' }}
                  />
                  <button type="submit" className="rounded-[var(--radius-sm)] px-2 py-1 font-semibold" style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}>
                    保存
                  </button>
                  <button type="button" onClick={() => setTemplateDraft(null)} className="rounded-[var(--radius-sm)] px-1.5 py-1" style={{ color: 'var(--ink-muted)' }}>
                    取消
                  </button>
                </form>
              ))}
            <button ref={appendButton} type="button" onClick={() => setShowAppend(true)}
              className="px-btn flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--bg-surface)] px-3 text-xs font-semibold">
              <Layers size={13} />从模板追加
            </button>
            <button
              type="button"
              onClick={() => {
                // 新阶段默认接在最后一个阶段后面（不早于今天），时长一周
                const start = nextPhaseStart(project.milestones);
                setEditMsId(null);
                setMsTitle('');
                setMsStart(start);
                setMsEnd(shiftIso(start, 7));
                setShowAddMilestone(true);
              }}
              className="px-btn-primary flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-xs font-semibold text-[var(--on-accent)]"
              style={{ background: 'var(--accent)' }}
            >
              <Flag size={13} />
              新增阶段
            </button>
          </div>
        </div>

        {project.milestones.map((ms, idx) => {
          const { done: msDone, total: msTotal } = phaseTaskCounts(projectTasks, ms.id);
          const msPct = ms.done ? 100 : msTotal === 0 ? 0 : Math.round((msDone / msTotal) * 100);
          const msDeliverables = project.deliverables.filter((d) => d.milestoneId === ms.id);

          return (
            <div
              key={ms.id}
              className="sg-row py-5"
              style={{ opacity: ms.done ? 0.78 : 1 }}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void toggleMilestone(project.id, ms.id)}
                    aria-label={ms.done ? '标记阶段未完成' : '标记阶段完成'}
                    className="flex h-5 w-5 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px]"
                    style={{
                      borderColor: ms.done ? 'var(--success)' : 'var(--hairline-strong)',
                      background: ms.done ? 'var(--success)' : 'transparent',
                      color: 'var(--on-accent)',
                    }}
                  >
                    {ms.done && <Check size={11} strokeWidth={3} />}
                  </button>
                  <MilestoneChip label={phaseCode(idx)} color={project.color} />
                  <h3 tabIndex={-1} ref={focusedTarget?.kind === 'milestone' && focusedTarget.id === ms.id ? phaseHeading : undefined} className="sg-display text-[15px]">{phaseName(ms.title)}</h3>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono-num" style={{ color: 'var(--ink-muted)' }}>
                    {ms.startDate} ~ {ms.date} · 任务 {msDone}/{msTotal}
                  </span>
                  {phaseOverdueDays(ms, today) > 0 && (
                    <button
                      type="button"
                      onClick={() => openPhaseSlip(project.id, ms.id)}
                      className="font-mono-num rounded-[var(--radius-sm)] px-2 py-1 font-medium hover:opacity-80"
                      style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
                      title="过了截止日还没完成：延期，或者收尾把剩下的任务移走"
                    >
                      超期 {phaseOverdueDays(ms, today)} 天 · 处理
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      openTaskDialog({
                        defaultProjectId: project.id,
                        defaultMilestoneId: ms.id,
                      })
                    }
                    className="rounded-[var(--radius-sm)] px-2 py-1 font-medium hover:bg-[var(--bg-hover)]"
                    style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                  >
                    + 添小任务
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyPhaseReport(ms.id)}
                    className="flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 font-medium hover:bg-[var(--accent-soft)]"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                  >
                    <Copy size={11} />
                    阶段汇报
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditMsId(ms.id);
                      setMsTitle(ms.title);
                      setMsStart(ms.startDate);
                      setMsEnd(ms.date);
                      setShowAddMilestone(true);
                    }}
                    className="rounded-[var(--radius-sm)] p-1 hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--ink-muted)' }}
                    aria-label={`编辑阶段：${phaseName(ms.title)}`}
                    title="改名称和起止日期"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteMilestone(project.id, ms.id)}
                    className="rounded-[var(--radius-sm)] p-1 hover:bg-[var(--danger-soft)]"
                    style={{ color: 'var(--danger)' }}
                    aria-label="删除阶段"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="mb-4 max-w-sm">
                <PixelMeter
                  blocks={20}
                  height={7}
                  value={msPct}
                  color={ms.done ? 'var(--success)' : project.color}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.9fr)]">
                {/* Phase Deliverables */}
                <div>
                  <div className="sg-label mb-2">
                    本阶段交付物 {msDeliverables.length}
                  </div>
                  {msDeliverables.length === 0 ? (
                    <EmptyState icon={Package} className="py-1">
                      暂无挂接交付物，可点击右上角「新增交付物」明确该阶段要交付的文档、代码或报告
                    </EmptyState>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {msDeliverables.map(renderDeliverable)}
                    </div>
                  )}
                </div>

                {/* Phase Summary Editor */}
                <div>
                  <div className="sg-label mb-2">
                    阶段结论 · 自动保存
                  </div>
                  <textarea
                    value={ms.summary}
                    onChange={(e) =>
                      void updateMilestone(project.id, ms.id, { summary: e.target.value })
                    }
                    rows={4}
                    placeholder="记录本阶段的关键结论、实验数据变化、客户反馈或遗留卡点…"
                    className="w-full rounded-[var(--radius-md)] p-3 text-xs leading-relaxed outline-none"
                    style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline)', color: 'var(--ink-primary)' }}
                  />
                  {/* 本阶段相关笔记：直接关联到阶段，或关联到本阶段的任务 / 交付物 */}
                  <div className="mt-4">
                    <RelatedNotes
                      notes={notesForPhase(allNotes, project, tasks, ms.id)}
                      emptyText="实验记录、会议纪要关联到本阶段（或它的任务 / 交付物）后会汇总在这里，阶段汇报也会带上"
                      onOpen={openNote}
                      onCreate={async () => {
                        const created = await addNote('quick', {
                          projectId: project.id,
                          refs: [{ kind: 'milestone', id: ms.id }],
                          title: `${phaseCode(idx)} · ${phaseName(ms.title)} 笔记`,
                        });
                        openNote(created.id);
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {(() => {
          const ids = new Set(project.milestones.map((m) => m.id));
          const loose = project.deliverables.filter((d) => !d.milestoneId || !ids.has(d.milestoneId));
          if (loose.length === 0) return null;
          return (
            <div className="sg-row py-5">
              <div className="sg-label mb-2">未归属阶段的交付物 {loose.length}</div>
              <div className="flex max-w-2xl flex-col gap-2.5">{loose.map(renderDeliverable)}</div>
            </div>
          );
        })()}
        {project.milestones.length === 0 && project.deliverables.length === 0 && (
          <EmptyState icon={Milestone} className="py-4">
            可以新增一个阶段，也可以从模板追加一组阶段和交付物。
          </EmptyState>
        )}
      </div>

      {showAppend && <ProjectTemplateDialog project={project} onClose={() => {
        setShowAppend(false);
        appendButton.current?.focus();
      }} />}
      <Dialog
        open={showAddMilestone}
        onClose={() => {
          setShowAddMilestone(false);
          setEditMsId(null);
        }}
        size="sm"
        ariaLabel={editMsId ? '编辑阶段' : '新增阶段'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!project || !msTitle.trim() || !msStart || !msEnd || reversedDates) return;
            if (editMsId) {
              void updateMilestone(project.id, editMsId, { title: msTitle.trim(), startDate: msStart, date: msEnd });
            } else void addMilestone(project.id, msTitle, msEnd, msStart);
            setMsTitle('');
            setEditMsId(null);
            setShowAddMilestone(false);
          }}
          className="flex flex-col"
        >
          <div className="flex items-center justify-between px-6 pb-2 pt-5">
            <h2 className="sg-section-title">{editMsId ? '编辑阶段' : '新增阶段'}</h2>
            <button type="button" onClick={() => setShowAddMilestone(false)} aria-label="关闭弹窗">
              <X size={16} />
            </button>
          </div>
          <div className="flex flex-col gap-3 px-6 pb-5 pt-1 text-xs">
            <input
              required
              autoFocus
              value={msTitle}
              onChange={(e) => setMsTitle(e.target.value)}
              placeholder="阶段名称，如：阶段四：客户上线培训与交付收口"
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            <div className="grid grid-cols-2 gap-3 scheme-light [[data-theme=dark]_&]:scheme-dark">
              <div>
                <label htmlFor="phase-start" className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>阶段开始</label>
                <input
                  id="phase-start"
                  type="date"
                  required
                  value={msStart}
                  onChange={(e) => setMsStart(e.target.value)}
                  className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 outline-none"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                />
              </div>
              <div>
                <label htmlFor="phase-end" className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>阶段截止</label>
                <input
                  id="phase-end"
                  type="date"
                  required
                  value={msEnd}
                  aria-invalid={reversedDates}
                  aria-describedby={reversedDates ? 'phase-date-error' : undefined}
                  onChange={(e) => setMsEnd(e.target.value)}
                  className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 outline-none"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                />
              </div>
            </div>
            {reversedDates ? <p id="phase-date-error" role="alert" className="text-[var(--danger)]">阶段截止日期须等于或晚于开始日期</p>
              : msStart && <PhaseDeadlineNotice end={msEnd} deadline={project.deadline} />}
          </div>
          <div
            className="flex justify-end gap-2 px-6 py-3.5"
            style={{ borderTop: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}
          >
            <button type="button" onClick={() => setShowAddMilestone(false)} className="rounded-[var(--radius-sm)] px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="submit"
              disabled={reversedDates}
              className="px-btn-primary rounded-[var(--radius-sm)] px-4 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-40"
              style={{ background: 'var(--accent)' }}
            >
              {editMsId ? '保存修改' : '添加阶段'}
            </button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={showAddDeliverable}
        onClose={() => {
          setShowAddDeliverable(false);
          setEditDelId(null);
        }}
        size="sm"
        ariaLabel={editDelId ? '编辑交付物' : '新增交付物'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!project || !delTitle.trim()) return;
            if (editDelId) {
              void updateDeliverable(project.id, editDelId, {
                title: delTitle.trim(),
                milestoneId: delMsId || null,
                targetDate: delTargetDate || null,
                localPath: delLocalPath.trim(),
                linkUrl: delLinkUrl.trim(),
              });
              setEditDelId(null);
              setDelTitle('');
              setDelLocalPath('');
              setDelLinkUrl('');
              setShowAddDeliverable(false);
              return;
            }
            void addDeliverable(project.id, {
              title: delTitle,
              milestoneId: delMsId || null,
              targetDate: delTargetDate || null,
              localPath: delLocalPath,
              linkUrl: delLinkUrl,
              status: 'not_started',
            });
            setDelTitle('');
            setDelLocalPath('');
            setDelLinkUrl('');
            setShowAddDeliverable(false);
          }}
          className="flex flex-col"
        >
          <div className="flex items-center justify-between px-6 pb-2 pt-5">
            <span className="font-mono-num text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
              {editDelId ? 'EDIT DELIVERABLE' : 'NEW DELIVERABLE'}
            </span>
            <button type="button" onClick={() => setShowAddDeliverable(false)} aria-label="关闭弹窗">
              <X size={16} />
            </button>
          </div>
          <div className="flex flex-col gap-3 px-6 pb-5 pt-1 text-xs">
            <input
              required
              autoFocus
              value={delTitle}
              onChange={(e) => setDelTitle(e.target.value)}
              placeholder="交付物名称，如：消融对比主表 / CRM 权限接口包"
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            {project && project.milestones.length > 0 && (
              <div>
                <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>归属阶段</label>
                <div className="flex flex-wrap gap-1.5">
                  {project.milestones.map((m, idx) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDelMsId(m.id)}
                      className="rounded-[var(--radius-sm)] px-2 py-1 font-medium"
                      style={{
                        background: delMsId === m.id ? 'var(--accent-soft)' : 'var(--badge-bg)',
                        color: delMsId === m.id ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                      }}
                    >
                      {phaseCode(idx)} · {phaseName(m.title)}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDelMsId('')}
                    className="rounded-[var(--radius-sm)] px-2 py-1 font-medium"
                    style={{
                      background: delMsId === '' ? 'var(--accent-soft)' : 'var(--badge-bg)',
                      color: delMsId === '' ? 'var(--accent-ink)' : 'var(--ink-muted)',
                    }}
                  >
                    不归属阶段
                  </button>
                </div>
              </div>
            )}
            <div>
              <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>预计交付日期</label>
              <input
                type="date"
                value={delTargetDate}
                onChange={(e) => setDelTargetDate(e.target.value)}
                className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
            </div>
            <div>
              <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>绑定本地文件/目录（可选）</label>
              <input
                value={delLocalPath}
                onChange={(e) => setDelLocalPath(e.target.value)}
                placeholder="~/Projects/.../report.pdf"
                className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
            </div>
            <div>
              <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>关联外部链接（可选）</label>
              <input
                value={delLinkUrl}
                onChange={(e) => setDelLinkUrl(e.target.value)}
                placeholder="https://..."
                className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
            </div>
          </div>
          <div
            className="flex justify-end gap-2 px-6 py-3.5"
            style={{ borderTop: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}
          >
            <button type="button" onClick={() => setShowAddDeliverable(false)} className="rounded-[var(--radius-sm)] px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="submit"
              className="px-btn-primary rounded-[var(--radius-sm)] px-4 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
              style={{ background: 'var(--accent)' }}
            >
              {editDelId ? '保存修改' : '创建交付物'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
