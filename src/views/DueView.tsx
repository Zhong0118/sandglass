import { useMemo, useState, type ReactNode } from 'react';
import { CalendarClock, ChevronRight, ExternalLink, Plus } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton, PageStatus } from '../components/PageHeaderSlots';
import {
  CURRENCIES,
  DUE_CATEGORY_LABEL,
  RATES_AS_OF,
  dueDaysLeft,
  dueGroup,
  dueRelative,
  dueStats,
  inRemindWindow,
  priceLabel,
  roundCny,
  type DueGroup,
} from '../domain/dueItems';
import type { DueItem } from '../domain/types';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore } from '../store/useSandglassStore';
import { todayIso, weekdayShort } from '../utils/date';
import { DueDialog } from './due/DueDialog';
import { DueIcon, SettleButton } from './due/dueUi';
import { HowButton } from './review/DataCard';

const GROUPS: Array<{ key: DueGroup; label: string }> = [
  { key: 'soon', label: '7 天内' },
  { key: 'month', label: '本月' },
  { key: 'later', label: '以后' },
];
const RATE_TEXT = (['USD', 'HKD', 'EUR', 'GBP', 'JPY'] as const)
  .map((c) => `1 ${CURRENCIES[c].label}约 ${CURRENCIES[c].toCny} 元`)
  .join('、');

/** 到期事项（F8）：会员、订阅、还款、证件这类到某天前要处理的事。不属于项目，不进任务和评级 */
export function DueView() {
  const items = useSandglassStore((s) => s.dueItems);
  const restore = useSandglassStore((s) => s.restoreDueItem);
  const [editing, setEditing] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const today = todayIso();

  const active = useMemo(() => items.filter((i) => !i.endedAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate)), [items]);
  const ended = useMemo(() => items.filter((i) => i.endedAt).sort((a, b) => b.endedAt!.localeCompare(a.endedAt!)), [items]);
  const stats = useMemo(() => dueStats(items, today), [items, today]);
  const editingItem = editing && editing !== 'new' ? items.find((i) => i.id === editing) ?? null : null;
  const openNew = () => setEditing('new');

  return (
    <div className="flex flex-col gap-5">
      {active.length > 0 && <PageStatus>{`${active.length} 项`}</PageStatus>}
      <PageAction>
        <PageActionButton icon={Plus} label="新建到期事项" onClick={openNew} />
      </PageAction>

      {items.length === 0 ? (
        <EmptyState icon={CalendarClock} center className="py-16">
          <p>会员、订阅、还款、证件这类到某天前要处理的事，加进来，到期前提醒你</p>
          <button type="button" onClick={openNew} className="sg-link mt-2 inline-flex items-center gap-1">
            <Plus size={12} />
            新建到期事项
          </button>
        </EmptyState>
      ) : (
        <>
          {active.some((i) => i.amount !== null) && (
            <div className="grid grid-cols-3 gap-3.5">
              <Stat
                label="每月固定"
                how={`每季的除以 3、每年的除以 12、每 N 天的按一个月 30.44 天折算，加起来；金额不固定的和不重复的不算。外币按 ${RATES_AS_OF}的大概汇率折成人民币：${RATE_TEXT}`}
                value={roundCny(stats.monthly)}
                sub={`一年约 ${roundCny(stats.yearly)}`}
              />
              <Stat
                label="本月还要付"
                value={roundCny(stats.monthCny)}
                sub={stats.monthCount === 0 ? '这个月没有要付的了' : `还有 ${stats.monthCount} 笔${stats.variable ? `；${stats.variable} 笔金额不固定，没算进去` : ''}`}
              />
              <CategoryShare share={stats.byCategory} />
            </div>
          )}

          {GROUPS.map(({ key, label }) => {
            const list = active.filter((i) => dueGroup(i, today) === key);
            if (list.length === 0) return null;
            return (
              <section key={key} aria-label={label}>
                <h2 className="mb-1.5 flex items-baseline gap-1.5 px-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
                  {label}
                  <span className="font-mono-num">{list.length}</span>
                </h2>
                <div className="sg-l1 overflow-hidden">
                  {list.map((item, i) => (
                    <DueRow key={item.id} item={item} today={today} first={i === 0} onOpen={() => setEditing(item.id)} />
                  ))}
                </div>
              </section>
            );
          })}

          {ended.length > 0 && (
            <section aria-label="已结束">
              <button
                type="button"
                aria-expanded={showEnded}
                onClick={() => setShowEnded(!showEnded)}
                className="flex items-center gap-1 px-0.5 text-xs"
                style={{ color: 'var(--ink-muted)' }}
              >
                <ChevronRight size={12} className="transition-transform" style={{ transform: showEnded ? 'rotate(90deg)' : undefined }} />
                已结束
                <span className="font-mono-num">{ended.length}</span>
              </button>
              {showEnded && (
                <div className="sg-l1 mt-1.5 overflow-hidden">
                  {ended.map((item, i) => (
                    <div key={item.id} className="flex items-center gap-3.5 px-4 py-2.5" style={{ borderTop: i ? '1px solid var(--hairline)' : undefined, color: 'var(--ink-muted)' }}>
                      <DueIcon category={item.category} />
                      <button type="button" onClick={() => setEditing(item.id)} className="min-w-0 flex-1 truncate text-left text-[13px] hover:text-[var(--accent-ink)]">
                        {item.title}
                      </button>
                      <span className="font-mono-num text-xs">{item.endedAt!.slice(5)} 结束</span>
                      <button type="button" onClick={() => restore(item.id)} className="sg-link shrink-0">恢复</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      <DueDialog open={editing !== null} item={editingItem} onClose={() => setEditing(null)} />
    </div>
  );
}

function Stat({ label, how, value, sub, children }: { label: string; how?: string; value?: string; sub?: string; children?: ReactNode }) {
  return (
    <section aria-label={label} className="sg-l1 min-w-0 px-4 pb-3.5 pt-3">
      <div className="flex items-center gap-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
        {label}
        {how && <HowButton label={label} how={how} />}
      </div>
      {value && (
        <div className="mt-1 flex items-baseline gap-1">
          <span className="text-[13px]" style={{ color: 'var(--ink-muted)' }}>约</span>
          <span className="font-mono-num text-[22px] font-bold">{value}</span>
        </div>
      )}
      {sub && <div className="mt-0.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--ink-muted)' }}>{sub}</div>}
      {children}
    </section>
  );
}

/** 按类别每月多少：一条从深到浅的强调色，下面每类一行 */
function CategoryShare({ share }: { share: Array<{ category: DueItem['category']; cny: number }> }) {
  const total = share.reduce((sum, s) => sum + s.cny, 0);
  const tone = (i: number) => `color-mix(in srgb, var(--accent) ${100 - (i * 70) / Math.max(1, share.length - 1)}%, var(--bg-surface))`;
  return (
    <Stat label="按类别 · 每月">
      <div aria-hidden="true" className="mb-2 mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-[var(--radius-bar)]">
        {share.map((s, i) => <span key={s.category} style={{ width: `${(s.cny / total) * 100}%`, background: tone(i) }} />)}
      </div>
      <div className="grid grid-cols-2 gap-x-3.5 gap-y-0.5 text-[11.5px]" style={{ color: 'var(--ink-secondary)' }}>
        {share.map((s, i) => (
          <span key={s.category} className="flex min-w-0 items-center gap-1.5">
            <i className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-dot)]" style={{ background: tone(i) }} />
            {DUE_CATEGORY_LABEL[s.category]}
            <b className="font-mono-num ml-auto font-semibold" style={{ color: 'var(--ink-primary)' }}>{roundCny(s.cny)}</b>
          </span>
        ))}
      </div>
    </Stat>
  );
}

function DueRow({ item, today, first, onOpen }: { item: DueItem; today: string; first: boolean; onOpen: () => void }) {
  const left = dueDaysLeft(item, today);
  const price = priceLabel(item);
  const urgent = inRemindWindow(item, today);
  return (
    <div
      className="group grid grid-cols-[26px_minmax(0,1fr)_112px_120px_88px] items-center gap-3.5 px-4 py-2.5 hover:bg-[var(--bg-hover)]"
      style={{ borderTop: first ? undefined : '1px solid var(--hairline)' }}
    >
      <DueIcon category={item.category} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1">
          <button type="button" onClick={onOpen} className="truncate text-left text-[13px] font-semibold hover:text-[var(--accent-ink)]">
            {item.title}
          </button>
          {item.url && (
            <button
              type="button"
              onClick={() => void desktopBridge.openExternal(item.url)}
              aria-label={`打开「${item.title}」的续费或管理页`}
              title={item.url}
              className="shrink-0 rounded-[var(--radius-sm)] p-0.5 hover:bg-[var(--bg-surface)]"
              style={{ color: 'var(--ink-muted)' }}
            >
              <ExternalLink size={11} />
            </button>
          )}
        </div>
        <div className="truncate text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
          {DUE_CATEGORY_LABEL[item.category]}
          {item.note && ` · ${item.note}`}
        </div>
      </div>
      <div className="text-right text-xs">
        {price ? <span className="font-mono-num">{price}</span> : item.cycle !== 'none' && <span style={{ color: 'var(--ink-muted)' }}>金额不固定</span>}
      </div>
      <div className="flex flex-col items-end text-xs leading-snug">
        <span className="font-mono-num">{item.dueDate.slice(5)} {weekdayShort(item.dueDate)}</span>
        <span className="text-[11.5px]" style={left < 0 ? { color: 'var(--danger)', fontWeight: 600 } : { color: 'var(--ink-muted)' }}>{dueRelative(left)}</span>
      </div>
      <div className="flex justify-end">
        {item.autoRenew ? (
          <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>自动续费</span>
        ) : (
          <span className={urgent ? undefined : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100'}>
            <SettleButton item={item} />
          </span>
        )}
      </div>
    </div>
  );
}
