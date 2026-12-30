import { useRef, useState, type ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import { AnchoredPopover } from '../../components/AnchoredPopover';

/** 小问号：点开看算法 */
export function HowButton({ label, how }: { label: string; how: ReactNode }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        aria-label={`${label}怎么算的`}
        onClick={() => setOpen(!open)}
        title="怎么算的"
        className="inline-flex shrink-0 rounded-[var(--radius-sm)] p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-secondary)]"
      >
        <CircleHelp size={12} aria-hidden="true" />
      </button>
      <AnchoredPopover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280} label={`${label}怎么算的`}>
        <p className="px-1 py-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">{how}</p>
      </AnchoredPopover>
    </>
  );
}

/** 数据页的一张图：标题（问号看算法）和范围、图、底部一句结论。不做卡片，靠留白分开 */
export function DataCard({ title, sub, note, how, children, className = '' }: {
  title: string;
  sub?: ReactNode;
  note: string;
  how: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={`sg-l2 flex min-w-0 flex-col ${className}`}>
      <div className="mb-3 flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">{title}</h3>
        <HowButton label={title} how={how} />
        {sub && <span className="num text-[12px] text-[var(--ink-muted)]">{sub}</span>}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
      <p className="mt-3 text-xs text-[var(--accent-ink)]">{note}</p>
    </section>
  );
}
