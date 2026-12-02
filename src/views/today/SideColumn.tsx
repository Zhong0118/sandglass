import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Sparkles } from 'lucide-react';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatTimeHHMM } from '../../utils/date';
import { QuickWinMinutes } from '../../components/QuickWinMinutes';
import type { HomeModel } from './useHomeModel';
import { TodayTodo } from './TodayTodo';

/* ---------------- 右栏：今天要做、计划外产出与今日完成 ---------------- */
export function SideColumn({ m }: { m: HomeModel }) {
  const { motion: tm, copy, todayStats, focusProject } = m;
  const logQuickWin = useSandglassStore((s) => s.logQuickWin);
  const jumpTo = useSandglassStore((s) => s.jumpTo);
  const [quickWin, setQuickWin] = useState('');
  const [quickWinMinutes, setQuickWinMinutes] = useState('');
  const [showDone, setShowDone] = useState(false);

  return (
    <section className="min-w-0 xl:order-2">
      <TodayTodo m={m} />
      <motion.form
        variants={tm.item}
        onSubmit={(e) => {
          e.preventDefault();
          if (!quickWin.trim()) return;
          void logQuickWin(quickWin, focusProject?.id ?? null, Number(quickWinMinutes) || null);
          setQuickWin('');
          setQuickWinMinutes('');
        }}
        className="mt-6 flex items-center gap-2 border-b pb-2"
        style={{ borderColor: 'var(--hairline)' }}
      >
        <Sparkles size={13} style={{ color: 'var(--ink-muted)' }} />
        <input
          value={quickWin}
          onChange={(e) => setQuickWin(e.target.value)}
          placeholder="补记一条计划外产出，回车入账"
          className="min-w-0 flex-1 bg-transparent text-xs outline-none"
          style={{ color: 'var(--ink-primary)' }}
        />
        <QuickWinMinutes value={quickWinMinutes} onChange={setQuickWinMinutes} />
        {/* 有两个输入框时，表单里要有提交按钮，回车才会提交 */}
        <button type="submit" className="sr-only">补记</button>
      </motion.form>

      <motion.div variants={tm.item} className="mt-2">
        <button
          type="button"
          onClick={() => setShowDone((v) => !v)}
          className="flex items-center gap-1 text-[11.5px]"
          style={{ color: 'var(--ink-muted)' }}
          aria-expanded={showDone}
        >
          <ChevronDown size={12} className={`transition-transform ${showDone ? '' : '-rotate-90'}`} />
          今日已完成 {todayStats.completedToday.length}
        </button>
        <AnimatePresence initial={false}>
          {showDone && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden"
            >
              {todayStats.completedToday.length === 0 ? (
                <p className="py-2 pl-4 text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
                  完成的任务会汇总在这里
                </p>
              ) : (
                todayStats.completedToday.slice(0, 8).map((t) => (
                  <div key={t.id} className="flex items-baseline gap-2 py-1 pl-4 text-[11.5px]">
                    <span className="font-mono-num shrink-0" style={{ color: 'var(--ink-muted)' }}>
                      {t.completedAt ? formatTimeHHMM(t.completedAt) : '--:--'}
                    </span>
                    <span className="truncate" style={{ color: 'var(--ink-secondary)' }}>
                      {t.title}
                    </span>
                  </div>
                ))
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <div className="mt-5 flex items-center justify-between text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
        <motion.span variants={tm.item} className="flex gap-3">
          <button type="button" onClick={() => jumpTo('telemetry')} className="sg-link">
            复盘与档案 →
          </button>
        </motion.span>
        <span className="flex items-baseline gap-1">
          <motion.span variants={tm.item}>{copy.statStreak}</motion.span>
          <motion.span layoutId="home-stat-streak" layout="position" transition={tm.layout} className="font-mono-num">
            {m.weekly.streakDays} 天
          </motion.span>
        </span>
      </div>
    </section>
  );
}
