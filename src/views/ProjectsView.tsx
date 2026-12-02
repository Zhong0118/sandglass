import { useLayoutEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Plus, FolderKanban } from 'lucide-react';
import { RelatedNotes } from '../components/RelatedNotes';
import { computeProjectHealth } from '../domain/telemetry';
import { useLocalPref } from '../hooks/useLocalPref';
import { useSandglassStore } from '../store/useSandglassStore';
import { isWidthIn } from '../utils/resizable';
import { CreateProjectDialog } from './projects/CreateProjectDialog';
import { PhasesPanel } from './projects/PhasesPanel';
import { ProjectHeader, ProjectToolbar, type StudioTab } from './projects/ProjectHeader';
import { ProjectSettingsPanel } from './projects/ProjectSettingsPanel';
import { ProjectSidebar, type ProjectListLayout } from './projects/ProjectSidebar';
import { PROJECT_SIDEBAR, PROJECT_SIDEBAR_DEFAULT } from './projects/projectListPrefs';
import { ProjectSwitcherMenu } from './projects/ProjectTabs';
import { TaskBoard } from './projects/TaskBoard';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton, PageTitle } from '../components/PageHeaderSlots';
import { projectHeaderStatus } from '../domain/pageStatus';
import { todayIso } from '../utils/date';

const isLayout = (v: unknown): v is ProjectListLayout => v === 'tabs' || v === 'sidebar';
const isWidth = isWidthIn(PROJECT_SIDEBAR);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/**
 * 项目工作台：页头「项目 › 名称」点名称下拉切换项目（可搜索、含已归档、新建项目）。
 * 喜欢一直看着列表的可以改竖排：左侧项目侧栏（上下拖动排序、可拖宽、可收起成窄条）。
 * 下面是一行项目头、一行工具栏（视角 + 阶段筛选），再下面是任务板、阶段与交付、笔记、资料与设置。各部分在 ./projects/ 里。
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
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);

  const pendingTarget = useSandglassStore((s) => s.pendingProjectTarget);
  const consumeProjectTarget = useSandglassStore((s) => s.consumeProjectTarget);
  const [studioTab, setStudioTab] = useState<StudioTab>(pendingTarget?.kind === 'deliverable' ? 'milestones' : 'board');
  const [milestoneFilter, setMilestoneFilter] = useState(pendingTarget?.kind === 'milestone' ? pendingTarget.id : 'all');
  const [focusedDeliverableId, setFocusedDeliverableId] = useState(pendingTarget?.kind === 'deliverable' ? pendingTarget.id : null);
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [layout, setLayout] = useLocalPref<ProjectListLayout>('sandglass.projects.layout', 'tabs', isLayout);
  const [sidebarWidth, setSidebarWidth] = useLocalPref('sandglass.projects.sidebarWidth', PROJECT_SIDEBAR_DEFAULT, isWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalPref('sandglass.projects.sidebarCollapsed', false, isBool);
  // 在首次绘制前选对标签页，也处理工作台已打开时收到的导航。
  useLayoutEffect(() => {
    if (!pendingTarget) return;
    setStudioTab(pendingTarget.kind === 'deliverable' ? 'milestones' : 'board');
    setMilestoneFilter(pendingTarget.kind === 'milestone' ? pendingTarget.id : 'all');
    setFocusedDeliverableId(pendingTarget.kind === 'deliverable' ? pendingTarget.id : null);
    consumeProjectTarget();
  }, [consumeProjectTarget, pendingTarget]);

  const healthList = useMemo(
    () => computeProjectHealth(projects, tasks, focusSessions),
    [focusSessions, projects, tasks],
  );

  const sidebarMode = layout === 'sidebar' && healthList.length > 0;
  // 已完成的项目收进「已归档」，排在切换菜单和侧栏的最后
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

  const changeStudioTab = (tab: StudioTab) => {
    setStudioTab(tab);
    setFocusedDeliverableId(null);
  };

  const selectProject = (id: string) => {
    setSelectedProjectId(id);
    setMilestoneFilter('all');
    setFocusedDeliverableId(null);
  };

  const projectContent = (
    <>
      {!activeProject || !activeHealth ? (
        <EmptyState icon={FolderKanban} center className="py-20">
          还没有项目。一个长期目标（一篇论文、一次交付、一门课）就是一条项目轨道。
          <button
            type="button"
            onClick={() => setShowCreateProject(true)}
            className="px-btn-primary mx-auto mt-3 flex h-9 items-center gap-1.5 rounded-[var(--radius-btn)] px-4 text-xs font-semibold"
            style={{ background: 'var(--accent)' }}
          >
            <Plus size={14} />
            新建第一个项目
          </button>
        </EmptyState>
      ) : (
        <>
          <ProjectHeader health={activeHealth} onOpenContext={() => changeStudioTab('context')} />
          <ProjectToolbar
            project={activeProject}
            studioTab={studioTab}
            setStudioTab={changeStudioTab}
            taskCount={projectTasks.length}
            noteCount={projectNotes.length}
            milestoneFilter={milestoneFilter}
            setMilestoneFilter={setMilestoneFilter}
            onSidebarLayout={sidebarMode ? undefined : () => setLayout('sidebar')}
          />

          {studioTab === 'board' && (
            <TaskBoard key={activeProject.id} project={activeProject} projectTasks={projectTasks} milestoneFilter={milestoneFilter} />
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
    </>
  );

  const headerStatus = activeProject ? projectHeaderStatus(activeProject, todayIso()) : '';

  return (
    <motion.div className={sidebarMode ? 'flex items-start gap-5' : 'flex flex-col gap-4'}>
      {activeHealth && (
        <PageTitle>
          {/* 「项目 › 名称」，点名称切换项目；窄窗口名称先截断，阶段状态留着 */}
          <h1 className="flex min-w-0 items-baseline gap-2">
            <span className="hidden shrink-0 text-sm lg:inline" style={{ color: 'var(--ink-muted)' }}>
              项目 ›
            </span>
            <ProjectSwitcherMenu
              current={activeHealth}
              open={openHealth}
              archived={archivedHealth}
              onSelect={selectProject}
              onMove={(a, o) => void moveProject(a, o)}
              onCreate={() => setShowCreateProject(true)}
            />
          </h1>
          {headerStatus && (
            <span className="hidden shrink-0 text-xs sm:inline" style={{ color: 'var(--ink-muted)' }}>
              {headerStatus}
            </span>
          )}
        </PageTitle>
      )}
      <PageAction>
        <PageActionButton
          icon={Plus}
          label="新建任务"
          onClick={() =>
            openTaskDialog(
              activeProject
                ? {
                    defaultProjectId: activeProject.id,
                    // 筛了阶段就建在这个阶段，否则建在当前阶段
                    defaultMilestoneId:
                      milestoneFilter !== 'all' ? milestoneFilter : activeProject.milestones.find((m) => !m.done)?.id ?? null,
                  }
                : undefined,
            )
          }
        />
      </PageAction>
      {sidebarMode ? (
        <>
          <ProjectSidebar
            open={openHealth}
            archived={archivedHealth}
            selectedId={activeProject?.id ?? null}
            width={sidebarWidth}
            collapsed={sidebarCollapsed}
            onSelect={selectProject}
            onMove={(a, o) => void moveProject(a, o)}
            onCreate={() => setShowCreateProject(true)}
            onWidthChange={setSidebarWidth}
            onCollapsedChange={setSidebarCollapsed}
            onLayoutChange={setLayout}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-4">{projectContent}</div>
        </>
      ) : (
        projectContent
      )}

      <CreateProjectDialog
        open={showCreateProject}
        onClose={() => setShowCreateProject(false)}
        onCreated={() => setMilestoneFilter('all')}
      />
    </motion.div>
  );
}
