import { CreditCard, Crown, IdCard, Receipt, Repeat, ShieldCheck, Tag, type LucideIcon } from 'lucide-react';
import type { DueCategory } from '../../domain/types';

/** 到期事项每个类别的图标（F8）：到期页、首页、菜单栏共用 */
export const DUE_ICON: Record<DueCategory, LucideIcon> = {
  member: Crown,
  subscription: Repeat,
  loan: CreditCard,
  bill: Receipt,
  insurance: ShieldCheck,
  document: IdCard,
  other: Tag,
};
