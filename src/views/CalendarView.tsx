import { motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { PageAction, PageActionButton } from '../components/PageHeaderSlots';
import { useSessionState } from '../hooks/useSessionState';
import { useSandglassStore } from '../store/useSandglassStore';
import { todayIso } from '../utils/date';
import { DayPanel } from './calendar/DayPanel';
import { GanttView } from './calendar/GanttView';
import { MonthView } from './calendar/MonthView';
import { WeekView } from './calendar/WeekView';

export type CalendarMode = 'gantt' | 'week' | 'month';
const TABS: Array<{ key: CalendarMode; label: string }> = [
  { key: 'gantt', label: '甘特' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
];

/** 甘特时间轴页：页签「甘特 | 周 | 月」，周和月翻到哪、右侧打开哪天换页再回来还在 */
export function CalendarView() {
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const [viewMode, setViewMode] = useSessionState<CalendarMode>('calendar.viewMode', 'gantt');
  const [anchor, setAnchor] = useSessionState('calendar.anchor', () => todayIso());
  const [day, setDay] = useSessionState<string | null>('calendar.day', null);

  const tabs = (
    <div className="relative flex rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--bg-sidebar)' }}>
      {TABS.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => setViewMode(tab.key)}
          aria-pressed={viewMode === tab.key}
          className="relative z-10 rounded-[var(--radius-sm)] px-4 py-1 font-semibold"
          style={{ color: viewMode === tab.key ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
        >
          {viewMode === tab.key && (
            <motion.span
              layoutId="timeline-mode-pill"
              transition={{ duration: 0.15 }}
              className="absolute inset-0 -z-10 rounded-[var(--radius-sm)]"
              style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
            />
          )}
          {tab.label}
        </button>
      ))}
    </div>
  );

  if (viewMode === 'gantt') return <GanttView tabs={tabs} />;
  const props = {
    tabs,
    anchor,
    setAnchor,
    selectedDay: day,
    onPickDay: (date: string) => setDay(day === date ? null : date),
    panel: day && <DayPanel key={day} date={day} onClose={() => setDay(null)} />,
  };
  return (
    <motion.div className="flex flex-col gap-4">
      <PageAction>
        <PageActionButton icon={Plus} label="新建任务" onClick={() => openTaskDialog()} />
      </PageAction>
      {viewMode === 'week' ? <WeekView {...props} /> : <MonthView {...props} />}
    </motion.div>
  );
}
