/**
 * U2 设置页内导航：目录从带 data-toc 的分节生成，点击滚到对应位置。
 */
import { useRef } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsToc } from '../components/SettingsToc';

function Page() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <main>
      <SettingsToc contentRef={ref} />
      <div ref={ref}>
        <section data-toc="视觉主题">主题</section>
        <section data-toc="状态栏">macOS 状态栏</section>
        <section>危险区不进目录</section>
      </div>
    </main>
  );
}

afterEach(cleanup);

describe('U2 设置页内导航', () => {
  it('目录只列带 data-toc 的分节，点击只滚主区到对应位置并高亮', () => {
    const scroll = vi.fn();
    Element.prototype.scrollTo = scroll as never;
    render(<Page />);
    const [top] = screen.getAllByRole('navigation', { name: '设置目录' });
    const links = within(top).getAllByRole('button');
    expect(links.map((b) => b.textContent)).toEqual(['视觉主题', '状态栏']);
    expect(links[0]).toHaveAttribute('aria-current', 'location');

    fireEvent.click(links[1]);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(document.querySelector('main'));
    expect(within(top).getByRole('button', { name: '状态栏' })).toHaveAttribute('aria-current', 'location');
  });
});
