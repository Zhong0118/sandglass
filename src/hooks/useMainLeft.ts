import { useLayoutEffect, useState } from 'react';

/** 主内容区的左边界。侧栏可以拖宽或收起，宽度变了跟着移。 */
export function useMainLeft() {
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const align = () => setLeft(main.getBoundingClientRect().left);
    align();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(align);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);
  return left;
}
