import type { SoundMode } from '../domain/types';

/**
 * 白噪音：三段真实录音（BigSoundBank，Joseph Sardin，CC0），各剪成 60–75 秒的无缝循环，打包在 public/sounds。
 * 用 Web Audio 解码后循环播放；切换音色时交叉淡入淡出，音量可调。
 */
const SOURCES: Record<Exclude<SoundMode, 'off'>, string> = {
  sand: 'sounds/stream.m4a',
  rain: 'sounds/rain.m4a',
  deep: 'sounds/waves.m4a',
};
const FADE_IN = 1.2;
const FADE_OUT = 0.6;
/** 录音已统一到约 -30 dBFS；音量滑块 0–1 映射到这个最大增益 */
const MAX_GAIN = 1.6;

interface Voice {
  mode: Exclude<SoundMode, 'off'>;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/** AAC 解码后首尾可能带编码器补的静音，循环区间要跳过它们，否则每圈会有一下空隙 */
export function audibleRange(data: Float32Array, threshold = 1e-4): [number, number] {
  let start = 0;
  while (start < data.length && Math.abs(data[start]) < threshold) start += 1;
  let end = data.length - 1;
  while (end > start && Math.abs(data[end]) < threshold) end -= 1;
  return [start, end + 1];
}

class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voice: Voice | null = null;
  private wanted: SoundMode = 'off';
  private volume = 0.6;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();

  private context(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume * MAX_GAIN;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** WebKit 需要在一次用户手势里先解锁 AudioContext，之后由计时事件驱动播放才不会被静音 */
  unlock(): void {
    this.context();
  }

  private load(mode: Exclude<SoundMode, 'off'>): Promise<AudioBuffer | null> {
    const url = SOURCES[mode];
    let p = this.buffers.get(url);
    if (!p) {
      const ctx = this.context();
      if (!ctx) return Promise.resolve(null);
      p = fetch(new URL(url, document.baseURI))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => {
          this.buffers.delete(url);
          return null;
        });
      this.buffers.set(url, p);
    }
    return p;
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume * MAX_GAIN, this.ctx.currentTime, 0.08);
  }

  /** 计时驱动的音色（App 根据「计时中 + 设置」决定） */
  private desired: SoundMode = 'off';
  private previewMode: SoundMode | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();

  /** 试听期间设置页用它刷新按钮状态 */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get previewing(): SoundMode | null {
    return this.previewMode;
  }

  setMode(mode: SoundMode): void {
    this.desired = mode;
    this.apply();
  }

  stop(): void {
    this.setMode('off');
  }

  /** 设置页试听：不管计时在不在走，先响几秒，结束后回到计时决定的状态 */
  preview(mode: Exclude<SoundMode, 'off'>, ms = 8000): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewMode = mode;
    this.previewTimer = setTimeout(() => this.endPreview(), ms);
    this.apply();
  }

  endPreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = null;
    if (this.previewMode === null) return;
    this.previewMode = null;
    this.apply();
  }

  private apply(): void {
    const mode = this.previewMode ?? this.desired;
    this.listeners.forEach((fn) => fn());
    if (mode === this.wanted) return;
    this.wanted = mode;
    if (mode === 'off') {
      this.fadeOut();
      return;
    }
    void this.load(mode).then((buffer) => {
      // 加载期间又换了音色或停了：以最新的为准
      if (!buffer || this.wanted !== mode || this.voice?.mode === mode) return;
      const ctx = this.context();
      if (!ctx || !this.master) return;
      this.fadeOut();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const [a, b] = audibleRange(buffer.getChannelData(0));
      source.loopStart = a / buffer.sampleRate;
      source.loopEnd = b / buffer.sampleRate;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN);
      source.connect(gain);
      gain.connect(this.master);
      // 从随机位置开始，每次听到的开头不一样
      source.start(0, source.loopStart + Math.random() * (source.loopEnd - source.loopStart));
      this.voice = { mode, source, gain };
    });
  }

  private fadeOut(): void {
    const v = this.voice;
    if (!v || !this.ctx) return;
    this.voice = null;
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT);
    try {
      v.source.stop(t + FADE_OUT + 0.05);
    } catch {
      // 已停止
    }
    v.source.onended = () => {
      v.source.disconnect();
      v.gain.disconnect();
    };
  }

}

export const soundEngine = new AmbientSoundEngine();
