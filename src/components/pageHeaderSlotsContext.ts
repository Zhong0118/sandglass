import { createContext } from 'react';

export interface PageHeaderSlots {
  title: HTMLElement | null;
  status: HTMLElement | null;
  action: HTMLElement | null;
}

export const PageHeaderSlotsContext = createContext<PageHeaderSlots>({ title: null, status: null, action: null });
