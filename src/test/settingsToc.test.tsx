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
        <section data-toc="侧栏">排序</section>
        <section data-toc="本地 Agent">Agent</section>
        <section data-toc="关于与更新">版本</section>
        <section>危险区不进目录</section>
      </div>
    </main>
  );
}

afterEach(cleanup);

describe('U2 设置页内导航', () => {
  it('目录只列带 data-toc 的分节，点击只滚主区到对应位置并高亮', () => {
    render(<Page />);
    const main = screen.getByRole('main');
    const scroll = vi.fn();
    main.scrollTo = scroll;
    const [top] = screen.getAllByRole('navigation', { name: '设置目录' });
    const links = within(top).getAllByRole('button');
    expect(links.map((b) => b.textContent)).toEqual(['视觉主题', '侧栏', '本地 Agent', '关于与更新']);
    expect(links[0]).toHaveAttribute('aria-current', 'location');

    fireEvent.click(links[1]);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(main);
    expect(links[1]).toHaveAttribute('aria-current', 'location');
  });

  it('点目录后经过中间章节时保留所选项，滚轮可以中途接管', () => {
    const { main, links, scroll } = scrollingPage();
    fireEvent.click(links[3]);
    scroll(290);
    expect(links[3]).toHaveAttribute('aria-current', 'location');

    fireEvent.wheel(main, { deltaY: -25 });
    scroll(265);
    expect(links[1]).toHaveAttribute('aria-current', 'location');
  });

  it('手动滚过最后几像素时选中关于与更新，离开页底后恢复按章节高亮', () => {
    const { links, scroll } = scrollingPage();
    scroll(589);
    expect(links[2]).toHaveAttribute('aria-current', 'location');
    scroll(599.5);
    expect(links[3]).toHaveAttribute('aria-current', 'location');
    scroll(580);
    expect(links[2]).toHaveAttribute('aria-current', 'location');
  });

  it('连续点目录时保留新目标，滚动提前停下时按实际停点选中章节', () => {
    const { main, links, scroll } = scrollingPage();
    fireEvent.click(links[1]);
    scroll(120);
    fireEvent.click(links[3]);
    fireEvent(main, new Event('scrollend'));
    expect(links[3]).toHaveAttribute('aria-current', 'location');

    scroll(420);
    scroll(300);
    fireEvent(main, new Event('scrollend'));
    expect(links[1]).toHaveAttribute('aria-current', 'location');
  });

  it('两个目录项只能滚到同一页底时仍可分别选中，继续向下滚才选最后一项', () => {
    const { main, links, scroll } = scrollingPage([0, 240, 750, 900]);
    fireEvent.click(links[3]);
    fireEvent.click(links[2]);
    scroll(400);
    scroll(599.5);
    expect(links[2]).toHaveAttribute('aria-current', 'location');
    fireEvent.wheel(main, { deltaY: 40 });
    expect(links[3]).toHaveAttribute('aria-current', 'location');
  });
});

// jsdom 没有布局或原生滚动。给真实组件一段 1000px 的内容和 400px 的视口。
function scrollingPage(sectionTops = [0, 240, 570, 790]) {
  render(<Page />);
  const main = screen.getByRole('main');
  Object.defineProperties(main, { clientHeight: { value: 400 }, scrollHeight: { value: 1000 } });
  main.scrollTo = vi.fn();
  main.querySelectorAll<HTMLElement>('[data-toc]').forEach((el, i) => {
    el.getBoundingClientRect = () => new DOMRect(0, sectionTops[i] - main.scrollTop, 760, 100);
  });
  const [toc] = screen.getAllByRole('navigation', { name: '设置目录' });
  return {
    main,
    links: within(toc).getAllByRole('button'),
    scroll(top: number) {
      main.scrollTop = top;
      fireEvent.scroll(main);
    },
  };
}
