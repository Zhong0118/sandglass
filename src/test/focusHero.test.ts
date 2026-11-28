import { describe, expect, it, vi } from 'vitest';
import { createEngine, DotCanvas, HERO_PALETTES, type HeroEngine, type SandPalette, type TidePalette } from '../components/hero/engines';
import type { MotifKey } from '../domain/types';

function draw(engine: HeroEngine, motif: MotifKey, time: number, progress: number, running = false, paused = false) {
  const dots: Array<{ i: number; j: number; color: string }> = [];
  const element = document.createElement('canvas');
  vi.spyOn(element, 'getContext').mockReturnValue(null);
  const canvas = new DotCanvas(element);
  canvas.N = 80;
  canvas.begin = () => {};
  canvas.end = () => {};
  canvas.dot = (i, j, color) => { dots.push({ i, j, color }); };
  engine.draw(canvas, time, { progress, running, paused, palette: HERO_PALETTES[motif].dark, satellites: [] });
  return dots;
}

describe('专注主视觉', () => {
  const sand = new Set((HERO_PALETTES.sandglass.dark as SandPalette).sand);
  const tide = HERO_PALETTES.tide.dark as TidePalette;
  const water = new Set([...tide.water, tide.foam]);

  it('沙粒落地后才增加沙丘，暂停时停住，继续后落地', () => {
    const engine = createEngine('sandglass');
    const restingSand = (dots: ReturnType<typeof draw>) => dots.filter((d) => d.j >= 48 && sand.has(d.color)).length;
    const positions = (dots: ReturnType<typeof draw>) => dots.filter((d) => sand.has(d.color)).map(({ i, j }) => [i, j]);

    const initial = draw(engine, 'sandglass', 1, 0.35, true);
    const released = draw(engine, 'sandglass', 1.033, 0.5, true);
    expect(restingSand(released)).toBe(restingSand(initial));
    const paused = draw(engine, 'sandglass', 1.066, 0.5, false, true);
    expect(positions(draw(engine, 'sandglass', 1.099, 0.5, false, true))).toEqual(positions(paused));

    let landed = paused;
    for (let i = 4; i < 55; i++) landed = draw(engine, 'sandglass', 1 + i / 30, 0.5, true);
    expect(restingSand(landed)).toBeGreaterThan(restingSand(initial));
  });

  it('空轮没有沙丘，满轮的上室没有余沙', () => {
    const engine = createEngine('sandglass');
    expect(draw(engine, 'sandglass', 1, 0).some((d) => d.j >= 40 && sand.has(d.color))).toBe(false);
    expect(draw(engine, 'sandglass', 2, 1).some((d) => d.j < 40 && sand.has(d.color))).toBe(false);
  });

  it('潮汐从空水位开始，填充随本轮进度上涨', () => {
    const engine = createEngine('tide');
    const filled = (progress: number) => draw(engine, 'tide', 1, progress).filter((d) => water.has(d.color)).length;
    expect(filled(0)).toBe(0);
    expect(filled(0.75)).toBeGreaterThan(filled(0.25));
  });
});
