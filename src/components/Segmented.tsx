/** 几个选项里选一个的分段按钮（设置页、复盘的日 / 周 / 月） */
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
            className="rounded-[var(--radius-sm)] px-3 py-1 font-medium transition-colors"
            style={{
              background: on ? 'var(--bg-surface)' : 'transparent',
              color: on ? 'var(--ink-primary)' : 'var(--ink-muted)',
              boxShadow: on ? 'var(--shadow-card)' : 'none',
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
