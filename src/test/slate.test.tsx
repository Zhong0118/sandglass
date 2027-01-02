import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PixelClock } from '../components/PixelClock';
import { PixelMeter } from '../components/PixelMeter';

afterEach(cleanup);

it('银砚保留计时器的可访问名称，运行时标记冒号，其他主题仍用点阵', () => {
  const { rerender } = render(<PixelClock motif="slate" value="25:00" running />);
  const clock = () => screen.getByRole('img', { name: '25:00' });
  expect(clock()).toHaveTextContent('25:00');
  expect(clock().querySelector('[data-running="true"]')).toHaveTextContent(':');
  rerender(<PixelClock motif="sandglass" value="25:00" />);
  expect(clock().querySelector('rect')).toBeTruthy();
});

it('局部银砚预览保留小数进度，换回潮汐恢复离散块', async () => {
  const meter = (motif: string) => <div data-motif={motif}>
    <PixelMeter blocks={5} segments={[{ percent: 1.25, color: 'red' }, { percent: 53, color: 'blue' }]} />
  </div>;
  const { container, rerender } = render(meter('slate'));
  const fills = () => Array.from(container.querySelectorAll('span'), el => el.style.width);
  expect(fills()).toEqual(['1.25%', '53%']);
  rerender(meter('tide'));
  await waitFor(() => expect(fills()).toHaveLength(5));
});
