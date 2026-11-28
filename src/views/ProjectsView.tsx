import { useLayoutEffect, useMemo, useState } from 'react';
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext } from '@dnd-kit/sortable';
import { motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { RelatedNotes } from '../components/RelatedNotes';
import { computeProjectHealth } from '../domain/telemetry';
import { useSandglassStore } from '../store/useSandglassStore';
import { CreateProjectDialog } from './projects/CreateProjectDialog';
import { PhasesPanel } from './projects/PhasesPanel';
import { ProjectHeader, type StudioTab } from './projects/ProjectHeader';
import { ProjectSettingsPanel } from './projects/ProjectSettingsPanel';
import { ProjectSwitcherMenu, ProjectTab, ProjectTabScroller } from './projects/ProjectTabs';
import { TaskBoard } from './projects/TaskBoard';

/**
 * 项目工作台：顶部项目标签（可拖动排序、可横向滚动、「全部」菜单含已归档），
 * 下面是当前项目的项目头、任务板、阶段与交付、笔记及项目资料。
 * 各部分在 ./projects/ 里。
 */
export function ProjectsView() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const focusSessions = useSandglassStore((s) => s.focusSessions);
  const notes = useSandglassStore((s) => s.notes);
  const openNote = useSandglassStore((s) => s.openNote);
  const selectedProjectId = useSandglassStore((s) => s.selectedProjectId);
  const setSelectedProjectId = useSandglassStore((s) => s.setSelectedProjectId);
  const moveProject = useSandglassStore((s) => s.moveProject);

  const pendingTarget = useSandglassStore((s) => s.pendingProjectTarget);
  const consumeProjectTarget = useSandglassStore((s) => s.consumeProjectTarget);
  const [studioTab, setStudioTab] = useState<StudioTab>(pendingTarget?.kind === 'deliverable' ? 'milestones' : 'board');
  const [milestoneFilter, setMilestoneFilter] = useState(pendingTarget?.kind === 'milestone' ? pendingTarget.id : 'all');
  const [focusedDeliverableId, setFocusedDeliverableId] = useState(pendingTarget?.kind === 'deliverable' ? pendingTarget.id : null);
  const [showCreateProject, setShowCreateProject] = useState(false);
  // 在首次绘制前选对标签页，也处理工作台已打开时收到的导航。
  useLayoutEffect(() => {
    if (!pendingTarget) return;
    setStudioTab(pendingTarget.kind === 'deliverable' ? 'milestones' : 'board');
    setMilestoneFilter(pendingTarget.kind === 'milestone' ? pendingTarget.id : 'all');
    setFocusedDeliverableId(pendingTarget.kind === 'deliverable' ? pendingTarget.id : null);
    consumeProjectTarget();
  }, [consumeProjectTarget, pendingTarget]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const healthList = useMemo(
    () => computeProjectHealth(projects, tasks, focusSessions),
    [focusSessions, projects, tasks],
  );

  // 已完成的项目收进「已归档」，不占标签栏
  const openHealth = useMemo(() => healthList.filter((h) => h.project.status !== 'done'), [healthList]);
  const archivedHealth = useMemo(
    () =>
      healthList
        .filter((h) => h.project.status === 'done')
        .sort((a, b) => (b.project.completedAt ?? 0) - (a.project.completedAt ?? 0)),
    [healthList],
  );
  const activeHealth =
    healthList.find((h) => h.project.id === selectedProjectId) ?? openHealth[0] ?? healthList[0] ?? null;
  const activeProject = activeHealth?.project ?? null;

  const projectTasks = useMemo(
    () => (activeProject ? tasks.filter((t) => t.projectId === activeProject.id) : []),
    [activeProject, tasks],
  );
  const projectNotes = useMemo(
    () => activeProject ? notes.filter((note) => note.projectId === activeProject.id).sort((a, b) => b.updatedAt - a.updatedAt) : [],
    [activeProject, notes],
  );

  const handleProjectDragEnd = (event: DragEndEvent) => {
    const a = String(event.active.id);
    const o = String(event.over?.id ?? '');
    if (!a.startsWith('ptab:') || !o.startsWith('ptab:')) return;
    void moveProject(a.slice(5), o.slice(5));
  };

  const selectProject = (id: string) => {
    setSelectedProjectId(id);
    setMilestoneFilter('all');
    setFocusedDeliverableId(null);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="flex flex-col gap-4"
    >
      {/* ==================== 项目切换：L0 下划线标签 ==================== */}
      <div className="flex items-end justify-between gap-3" style={{ borderBottom: '1px solid var(--hairline)' }}>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleProjectDragEnd}>
          <SortableContext items={openHealth.map((h) => `ptab:${h.project.id}`)} strategy={horizontalListSortingStrategy}>
            <ProjectTabScroller selectedId={activeProject?.id ?? null}>
              {openHealth.map((h) => (
                <ProjectTab
                  key={h.project.id}
                  item={h}
                  selected={activeProject?.id === h.project.id}
                  onSelect={() => selectProject(h.project.id)}
                />
              ))}
            </ProjectTabScroller>
          </SortableContext>
        </DndContext>

        <div className="mb-2 flex shrink-0 items-center gap-1">
          {healthList.length > 0 && (
            <ProjectSwitcherMenu
              open={openHealth}
              archived={archivedHealth}
              selectedId={activeProject?.id ?? null}
              onSelect={selectProject}
            />
          )}
          <button
            type="button"
            onClick={() => setShowCreateProject(true)}
            className="flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <Plus size={13} />
            新建项目
          </button>
        </div>
      </div>

      {!activeProject || !activeHealth ? (
        <div className="flex flex-col items-center gap-3 py-20 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
          还没有项目。一个长期目标（一篇论文、一次交付、一门课）就是一条项目轨道。
          <button
            type="button"
            onClick={() => setShowCreateProject(true)}
            className="px-btn-primary flex h-9 items-center gap-1.5 rounded-[var(--radius-btn)] px-4 text-xs font-semibold"
            style={{ background: 'var(--accent)' }}
          >
            <Plus size={14} />
            新建第一个项目
          </button>
        </div>
      ) : (
        <>
          <ProjectHeader
            health={activeHealth}
            taskCount={projectTasks.length}
            noteCount={projectNotes.length}
            studioTab={studioTab}
            setStudioTab={(tab) => {
              setStudioTab(tab);
              setFocusedDeliverableId(null);
            }}
          />

          {studioTab === 'board' && (
            <TaskBoard
              key={activeProject.id}
              project={activeProject}
              projectTasks={projectTasks}
              milestoneFilter={milestoneFilter}
              setMilestoneFilter={setMilestoneFilter}
            />
          )}
          {/* 按项目重置弹窗与表单的草稿 */}
          {studioTab === 'milestones' && (
            <PhasesPanel key={activeProject.id} project={activeProject} projectTasks={projectTasks} focusedDeliverableId={focusedDeliverableId} />
          )}
          {studioTab === 'notes' && (
            <div className="max-w-2xl">
              <RelatedNotes
                notes={projectNotes}
                onOpen={openNote}
                limit={projectNotes.length}
                emptyText="这个项目还没有笔记"
                showHeading={false}
              />
            </div>
          )}
          {studioTab === 'context' && <ProjectSettingsPanel key={activeProject.id} project={activeProject} />}
        </>
      )}

      <CreateProjectDialog
        open={showCreateProject}
        onClose={() => setShowCreateProject(false)}
        onCreated={() => setMilestoneFilter('all')}
      />
    </motion.div>
  );
}
