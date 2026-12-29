import { useAppIcons } from '../../platform/appIcons';

/** 应用图标。拿不到时用应用色块加首字 */
export function AppIcon({ name, color, size = 22 }: { name: string; color?: string; size?: number }) {
  const src = useAppIcons(s => s[name]);
  if (src) return <img src={src} alt="" width={size} height={size} className="shrink-0"/>;
  return <span aria-hidden="true" className="device-app-letter" style={{ width: size, height: size, fontSize: size * .5, '--app': color ?? 'var(--ink-muted)' } as React.CSSProperties}>
    {name.trim().charAt(0).toUpperCase()}
  </span>;
}
