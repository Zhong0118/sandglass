import { useId } from 'react';
import { motion } from 'framer-motion';

/** 几个选项里选一个的分段按钮（设置页、复盘的日 / 周 / 月），切换时底块滑过去 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ key: T; label: string }>;
  onChange: (v: T) => void;
  label?: string;
}) {
  const id = useId();
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className="flex rounded-[var(--radius-md)] p-0.5 text-xs" style={{ background: 'var(--badge-bg)', border: '1px solid var(--hairline)' }}>
      {options.map((opt) => {
        const on = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            aria-pressed={on}
            className="relative rounded-[var(--radius-sm)] px-3 py-1 font-medium transition-colors"
            style={{ color: on ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
          >
            {on && (
              <motion.span
                aria-hidden="true"
                layoutId={id}
                layoutDependency={value}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 rounded-[var(--radius-sm)]"
                style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-card)' }}
              />
            )}
            <span className="relative">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
