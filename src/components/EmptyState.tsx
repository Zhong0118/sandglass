import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * 空状态：辅助说明的字号与颜色，前面一个线条图标，和区块标题、正文拉开层级。
 * center 用在整块空白的主区（没有项目、没有选中的笔记），其余贴着列表左对齐。
 */
export function EmptyState({
  icon: Icon,
  children,
  center = false,
  className = '',
}: {
  icon: LucideIcon;
  children: ReactNode;
  center?: boolean;
  className?: string;
}) {
  return (
    <div className={`sg-empty ${center ? 'sg-empty-center' : ''} ${className}`}>
      <Icon size={center ? 20 : 14} strokeWidth={1.5} aria-hidden className="sg-empty-icon" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
