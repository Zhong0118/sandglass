import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Companion, FloatingCompanion } from '../components/assistant/Companion';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('只绘制选中的分层形象，标题图不带操作按钮或气泡', () => {
  const { container, rerender } = render(<Companion animal="bird" state="idle" size={27} />);
  const image = screen.getByRole('img', { name: '沙雀，静候' });
  expect(image).toHaveAttribute('width', '27');
  expect(image.querySelector('.pet-wing')).toBeInTheDocument();
  expect(image.querySelector('.pet-ears, .pet-fin')).toBeNull();
  rerender(<Companion animal="deer" state="listening" />);
  expect(screen.getByRole('img', { name: '林鹿，倾听中' }).querySelector('.pet-ears')).toBeInTheDocument();
  expect(image.querySelector('.pet-wing, .pet-fin')).toBeNull();
  rerender(<Companion animal="whale" state="quiet" />);
  expect(screen.getByRole('img', { name: '潮鲸，安静' }).querySelector('.pet-fin')).toBeInTheDocument();
  expect(image.querySelector('.pet-wing, .pet-ears, .pet-blink')).toBeNull();
  expect(container.querySelectorAll('svg')).toHaveLength(1);
  expect(container.textContent).toBe('');
  expect(screen.queryByRole('button')).toBeNull();
});

it('完成仅在进入时庆祝一次，刷新、换形象、暂停恢复与重挂载不重播', () => {
  const { rerender, unmount } = render(<Companion animal="bird" state="thinking" />);
  const image = screen.getByRole('img');
  rerender(<Companion animal="bird" state="done" />);
  expect(image).toHaveAttribute('data-cheer');
  fireEvent(image, Object.assign(new Event('animationend', { bubbles: true }), { animationName: 'sg-companion-hop' }));
  rerender(<Companion animal="bird" state="done" size={40} />);
  expect(image).not.toHaveAttribute('data-cheer');
  rerender(<Companion animal="deer" state="done" />);
  expect(image).not.toHaveAttribute('data-cheer');
  rerender(<Companion animal="deer" state="pending" />);
  rerender(<Companion animal="deer" state="done" />);
  expect(image).toHaveAttribute('data-cheer');
  rerender(<Companion animal="whale" state="done" />);
  expect(image).not.toHaveAttribute('data-cheer');
  rerender(<Companion animal="whale" state="idle" paused />);
  rerender(<Companion animal="whale" state="done" paused />);
  expect(image).not.toHaveAttribute('data-moving');
  rerender(<Companion animal="whale" state="done" />);
  expect(image).toHaveAttribute('data-moving');
  expect(image).not.toHaveAttribute('data-cheer');
  unmount();
  render(<Companion animal="whale" state="done" />);
  expect(screen.getByRole('img')).not.toHaveAttribute('data-cheer');
});

it('减少动效、切到后台和离开视口都停下，不补播不可见时的完成', () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => media);
  let observe!: (entries: { isIntersecting: boolean }[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof observe) { observe = cb; }
    observe() {}
    disconnect = disconnect;
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { rerender, unmount } = render(<Companion animal="whale" state="thinking" />);
  const image = screen.getByRole('img');
  expect(image).not.toHaveAttribute('data-moving');
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  expect(image).not.toHaveAttribute('data-moving');
  observe([{ isIntersecting: true }]);
  expect(image).toHaveAttribute('data-moving');
  observe([{ isIntersecting: false }]);
  expect(image).not.toHaveAttribute('data-moving');
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  observe([{ isIntersecting: true }]);
  expect(image).not.toHaveAttribute('data-moving');
  rerender(<Companion animal="whale" state="done" />);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  expect(image).toHaveAttribute('data-moving');
  expect(image).not.toHaveAttribute('data-cheer');
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  expect(image).not.toHaveAttribute('data-moving');
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

it('默认无声、不主动打开，只有对话中的三个状态显示文字，专注时收起', () => {
  vi.useFakeTimers();
  const onOpen = vi.fn(), onDock = vi.fn(), audio = vi.fn();
  vi.stubGlobal('Audio', audio);
  const props = { onOpen, onDock, animal: 'bird' } as const;
  const { container, rerender } = render(<FloatingCompanion {...props} state="idle" />);
  const open = screen.getByRole('button', { name: '沙雀快问' });
  fireEvent.mouseEnter(open);
  act(() => vi.advanceTimersByTime(90_000));
  expect(container.textContent).toBe('');
  expect(onOpen).not.toHaveBeenCalled();
  expect(onDock).not.toHaveBeenCalled();
  expect(audio).not.toHaveBeenCalled();
  fireEvent.click(open);
  expect(onOpen).toHaveBeenCalledOnce();
  for (const [state, label] of [['listening', '倾听中'], ['thinking', '思考中'], ['pending', '待确认']] as const) {
    rerender(<FloatingCompanion {...props} state={state} />);
    expect(container.textContent).toBe(label);
  }
  rerender(<FloatingCompanion {...props} state="done" />);
  expect(container.textContent).toBe('');
  rerender(<FloatingCompanion {...props} state="quiet" />);
  expect(container.textContent).toBe('');
  expect(onOpen).toHaveBeenCalledOnce();
  expect(audio).not.toHaveBeenCalled();
  fireEvent.contextMenu(open);
  expect(onDock).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '收起到顶部' }));
  expect(onDock).toHaveBeenCalledTimes(2);
});

it('拖动仅在松手时记住位置，窗口缩小后仍在边界内，拖完不误点，小幅抖动仍可快问', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  const props = { animal: 'deer', state: 'idle', onOpen: vi.fn(), onDock: vi.fn() } as const;
  const { unmount } = render(<FloatingCompanion {...props} />);
  const open = screen.getByRole('button', { name: '林鹿快问' });
  const box = open.parentElement!;
  fireEvent.pointerDown(open, { clientX: 900, clientY: 630 });
  fireEvent.pointerMove(open, { clientX: -1000, clientY: -1000 });
  expect(box).toHaveStyle({ left: '0px', top: '0px' });
  expect(localStorage.getItem('sandglass.assistant.position')).toBeNull();
  fireEvent.pointerUp(open, { clientX: -1000, clientY: -1000 });
  fireEvent.click(open);
  expect(props.onOpen).not.toHaveBeenCalled();
  fireEvent.pointerDown(open, { clientX: 25, clientY: 25 });
  fireEvent.pointerMove(open, { clientX: 27, clientY: 26 });
  fireEvent.pointerUp(open, { clientX: 27, clientY: 26 });
  fireEvent.click(open);
  expect(props.onOpen).toHaveBeenCalledOnce();
  unmount();
  render(<FloatingCompanion {...props} />);
  const restored = screen.getByRole('button', { name: '林鹿快问' });
  expect(restored.parentElement).toHaveStyle({ left: '0px', top: '0px' });
  fireEvent.pointerDown(restored, { clientX: 15, clientY: 20 });
  fireEvent.pointerMove(restored, { clientX: 2000, clientY: 2000 });
  fireEvent.pointerUp(restored, { clientX: 2000, clientY: 2000 });
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('innerHeight', 240);
  fireEvent(window, new Event('resize'));
  const style = restored.parentElement!.style;
  expect(parseFloat(style.left) + parseFloat(style.width)).toBe(320);
  expect(parseFloat(style.top) + parseFloat(style.height)).toBe(240);
});

it('方向键移动，取消拖动回到上次位置，键盘激活仍可快问', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  localStorage.setItem('sandglass.assistant.position', JSON.stringify({ x: 20, y: 40 }));
  const onOpen = vi.fn();
  render(<FloatingCompanion animal="whale" state="idle" onOpen={onOpen} onDock={vi.fn()} />);
  const open = screen.getByRole('button', { name: '潮鲸快问' });
  fireEvent.keyDown(open, { key: 'ArrowRight' });
  expect(open.parentElement).toHaveStyle({ left: '30px', top: '40px' });
  fireEvent.pointerDown(open, { clientX: 60, clientY: 60 });
  fireEvent.pointerMove(open, { clientX: 80, clientY: 90 });
  fireEvent.pointerCancel(open);
  expect(open.parentElement).toHaveStyle({ left: '30px', top: '40px' });
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.keyDown(open, { key: 'Enter' });
  fireEvent.click(open, { detail: 0 });
  expect(onOpen).toHaveBeenCalledOnce();
});
