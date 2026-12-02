import { useContext, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PageHeaderSlotsContext } from './pageHeaderSlotsContext';

/** 页头标题：本页自己给标题时（例如项目页「项目 › 名称」）替换默认的页面名 */
export function PageTitle({ children }: { children: ReactNode }) {
  const { title } = useContext(PageHeaderSlotsContext);
  return title ? createPortal(children, title) : null;
}

/** 页头左边：位置和状态，例如「第 2 阶段，还剩 6 天」 */
export function PageStatus({ children }: { children: ReactNode }) {
  const { status } = useContext(PageHeaderSlotsContext);
  return status ? createPortal(children, status) : null;
}

/** 页头右边：本页唯一的主操作 */
export function PageAction({ children }: { children: ReactNode }) {
  const { action } = useContext(PageHeaderSlotsContext);
  return action ? createPortal(children, action) : null;
}

/** 页头主操作按钮的样式（实色强调） */
export function PageActionButton({
  icon: Icon,
  label,
  onClick,
  expanded,
  trailing,
}: {
  icon: ComponentType<{ size?: number }>;
  label: string;
  onClick: () => void;
  expanded?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className="px-btn-primary flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] px-3 text-xs font-semibold"
      style={{ background: 'var(--accent)' }}
    >
      <Icon size={13} />
      {label}
      {trailing}
    </button>
  );
}
