import type { SoundMode, SoundTrack } from '../domain/types';

// 每首曲子等分成 12 段，相邻两段预混了互补的 100 ms 淡入淡出，末段也与首段衔接。
// 步长用原始采样点计算，不能用包含 AAC 编码器填充的文件时长。
const MUSIC_STRIDE = { piano: 504450 / 44100, ambient: 558600 / 44100 };
type Music = keyof typeof MUSIC_STRIDE;

const SOURCES: Record<Exclude<SoundTrack, Music>, string> = {
  sand: 'stream', rain: 'rain', deep: 'waves', forest: 'forest',
  fire: 'fire', night: 'night',
};
const FADE_IN = 1.2;
const FADE_OUT = 0.6;
const MAX_GAIN = 1.6;
const RESUME_TIMEOUT_MS = 400;
const STALL_CHECK_MS = 1200;
type ContextState = AudioContextState | 'interrupted';

interface Voice {
  mode: SoundTrack;
  gain: GainNode;
  dispose: () => void;
}

function disposeVoice(v: Voice): void {
  try {
    v.dispose();
  } catch {
    // 单个节点清理失败不能阻塞后续音景切换或重播
  } finally {
    try { v.gain.disconnect(); } catch { /* ignore */ }
  }
}

/** AAC 解码后首尾可能带编码器补的静音，循环区间要跳过它们，否则每圈会有一下空隙 */
export function audibleRange(data: Float32Array, threshold = 1e-4): [number, number] {
  let start = 0;
  while (start < data.length && Math.abs(data[start]) < threshold) start += 1;
  let end = data.length - 1;
  while (end > start && Math.abs(data[end]) < threshold) end -= 1;
  return [start, end + 1];
}

async function loadBuffer(decoder: BaseAudioContext, file: string, signal: AbortSignal) {
  const response = await fetch(new URL('sounds/' + file + '.m4a', document.baseURI), { signal });
  if (!response.ok) throw new Error(String(response.status));
  const bytes = await response.arrayBuffer();
  if (signal.aborted) return;
  return decoder.decodeAudioData(bytes);
}

/** 只排当前和下一段，按音频时钟衔接。用上一段的结束事件补位，窗口退到后台也不依赖定时器。 */
function playMusic(mode: Music, gain: GainNode, first: AudioBuffer, onError: () => void) {
  const ctx = gain.context;
  const queued = new Set<AudioBufferSourceNode>();
  const controller = new AbortController();
  const { signal } = controller;
  let nextTime = ctx.currentTime + 0.03;
  let index = 1;
  let loading = false;

  function schedule(buffer: AudioBuffer) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.onended = () => {
      source.disconnect();
      queued.delete(source);
      void refill();
    };
    const start = Math.max(ctx.currentTime, nextTime);
    try {
      source.start(start);
    } catch (err) {
      source.onended = null;
      try { source.disconnect(); } catch { /* ignore */ }
      throw err;
    }
    queued.add(source);
    nextTime = start + MUSIC_STRIDE[mode];
  }

  async function refill() {
    if (loading || signal.aborted) return;
    loading = true;
    try {
      while (queued.size < 2) {
        const buffer = await loadBuffer(ctx, mode + '/' + index, signal);
        if (signal.aborted || !buffer) return;
        schedule(buffer);
        index = (index + 1) % 12;
      }
    } catch {
      if (!signal.aborted) onError();
    } finally {
      loading = false;
    }
  }

  schedule(first);
  void refill();
  return () => {
    controller.abort();
    for (const source of queued) {
      source.onended = null;
      try { source.stop(); } catch { /* ignore */ }
      try { source.disconnect(); } catch { /* ignore */ }
    }
    queued.clear();
  };
}

function playLoop(gain: GainNode, buffer: AudioBuffer) {
  const ctx = gain.context;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const [a, b] = audibleRange(buffer.getChannelData(0));
  source.loopStart = a / buffer.sampleRate;
  source.loopEnd = b / buffer.sampleRate;
  source.connect(gain);
  try {
    source.start(0, source.loopStart + Math.random() * (source.loopEnd - source.loopStart));
  } catch (err) {
    try { source.disconnect(); } catch { /* ignore */ }
    throw err;
  }
  return () => {
    try { source.stop(); } catch { /* ignore */ }
    try { source.disconnect(); } catch { /* ignore */ }
  };
}

export class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voice: Voice | null = null;
  private fading?: Promise<void>;
  private decoder?: OfflineAudioContext;
  private pending: AbortController | null = null;
  private wanted: SoundMode = 'off';
  private volume = 0.6;
  private desired: SoundMode = 'off';
  private previewMode: SoundTrack | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setTimeout> | null = null;
  private autoRebuildsUsed = 0;
  private freshCtx: AudioContext | null = null;
  private recoveringCtx: AudioContext | null = null;
  private gestureResume?: { ctx: AudioContext; promise: Promise<void>; expires: number };
  private listeners = new Set<() => void>();
  onError?: (mode: SoundTrack) => void;

  private notify(): void {
    this.listeners.forEach(fn => fn());
  }

  private contextState(ctx: AudioContext): ContextState | undefined {
    return ctx.state as ContextState | undefined;
  }

  private isContextRunning(ctx: AudioContext): boolean {
    const state = this.contextState(ctx);
    return !state || state === 'running';
  }

  private hasLiveVoice(mode: SoundTrack): boolean {
    return !!this.voice && this.voice.mode === mode && !!this.ctx &&
      this.voice.gain.context === this.ctx && this.contextState(this.ctx) !== 'closed';
  }

  private takeAutoRebuild(): boolean {
    if (this.autoRebuildsUsed >= 1) return false;
    this.autoRebuildsUsed += 1;
    return true;
  }

  private invalidateDeadVoice(ctx: AudioContext): void {
    if (!this.voice || this.voice.gain.context !== ctx) return;
    this.clearHealthCheck();
    const dead = this.voice;
    this.voice = null;
    disposeVoice(dead);
    this.notify();
  }

  private createContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx({ sampleRate: 44100 });
      const master = ctx.createGain();
      master.gain.value = this.volume * MAX_GAIN;
      master.connect(ctx.destination);
      ctx.addEventListener?.('statechange', () => this.onContextStateChange(ctx));
      this.ctx = ctx;
      this.master = master;
      return ctx;
    } catch {
      this.ctx = null;
      this.master = null;
      return null;
    }
  }

  private resetContext(): AudioContext | null {
    this.clearHealthCheck();
    const active = this.voice;
    this.voice = null;
    if (active) disposeVoice(active);
    this.fading = undefined;
    this.recoveringCtx = null;
    this.gestureResume = undefined;
    const prev = this.ctx;
    this.ctx = null;
    this.master = null;
    this.decoder = undefined;
    if (prev && this.contextState(prev) !== 'closed') {
      try { void prev.close?.().catch(() => {}); } catch { /* ignore */ }
    }
    const ctx = this.createContext();
    this.freshCtx = ctx;
    return ctx;
  }

  private callResume(ctx: AudioContext, fromGesture = false): Promise<void> {
    if (!ctx.resume || this.contextState(ctx) === 'closed') return Promise.resolve();
    // pointerdown、试听点击和随后的加载共用手势请求。非手势请求不缓存，避免吞掉解锁机会。
    const active = this.gestureResume;
    if (active?.ctx === ctx && performance.now() < active.expires) return active.promise;
    try {
      const promise = Promise.resolve(ctx.resume()).then(() => {
        if (this.ctx !== ctx || !this.isContextRunning(ctx)) return;
        this.notify();
        if (this.wanted !== 'off' && !this.pending) {
          if (this.hasLiveVoice(this.wanted)) this.ensureHealthCheck(this.voice!, ctx);
          else void this.loadLatest();
        }
      }).catch(() => {});
      if (fromGesture) {
        this.gestureResume = { ctx, promise, expires: performance.now() + RESUME_TIMEOUT_MS };
        void promise.then(() => {
          if (this.gestureResume?.promise === promise) this.gestureResume = undefined;
        });
      }
      return promise;
    } catch {
      return Promise.resolve();
    }
  }

  private async resumeWithTimeout(ctx: AudioContext, signal?: AbortSignal, fromGesture = false): Promise<boolean> {
    if (signal?.aborted) return false;
    if (this.isContextRunning(ctx)) return true;
    if (this.contextState(ctx) === 'closed' || !ctx.resume) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        this.callResume(ctx, fromGesture),
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, RESUME_TIMEOUT_MS);
          if (signal) {
            onAbort = resolve;
            if (signal.aborted) resolve();
            else signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
    return this.ctx === ctx && this.isContextRunning(ctx);
  }

  private async ensureRunningContext(
    signal?: AbortSignal,
  ): Promise<{ kind: 'running'; ctx: AudioContext } | { kind: 'suspended' } | { kind: 'unavailable' }> {
    const existed = !!this.ctx && this.contextState(this.ctx) !== 'closed';
    let ctx = existed ? this.ctx : this.resetContext();
    if (!ctx || this.contextState(ctx) === 'closed') return { kind: 'unavailable' };
    if (this.isContextRunning(ctx)) return { kind: 'running', ctx };
    if (await this.resumeWithTimeout(ctx, signal)) return { kind: 'running', ctx };
    if (signal?.aborted || this.ctx !== ctx) return { kind: 'suspended' };
    if (this.contextState(ctx) === 'closed') return { kind: 'unavailable' };
    // 旧上下文无法从 suspended/interrupted 恢复时，按配额重建一次（不重复重建刚新建的上下文）
    if (existed && ctx !== this.freshCtx && this.takeAutoRebuild()) {
      ctx = this.resetContext();
      if (!ctx || this.contextState(ctx) === 'closed') return { kind: 'unavailable' };
      if (await this.resumeWithTimeout(ctx, signal)) return { kind: 'running', ctx };
      if (signal?.aborted || this.ctx !== ctx) return { kind: 'suspended' };
      if (this.contextState(ctx) === 'closed') return { kind: 'unavailable' };
    }
    return { kind: 'suspended' };
  }

  private clearHealthCheck(): void {
    if (this.healthTimer !== null) {
      clearTimeout(this.healthTimer);
      this.healthTimer = null;
    }
  }

  private ensureHealthCheck(voice: Voice, ctx: AudioContext): void {
    if (this.healthTimer !== null) return;
    this.scheduleHealthCheck(voice, ctx);
  }

  private scheduleHealthCheck(voice: Voice, ctx: AudioContext): void {
    this.clearHealthCheck();
    if (this.contextState(ctx) !== 'running') return;
    const startTime = ctx.currentTime;
    this.healthTimer = setTimeout(() => {
      this.healthTimer = null;
      if (this.voice !== voice || this.ctx !== ctx || this.wanted !== voice.mode || this.pending) return;
      const state = this.contextState(ctx);
      if (state === 'closed') {
        this.invalidateDeadVoice(ctx);
        this.tryRebuildAndReplay();
        return;
      }
      if (state && state !== 'running') {
        this.recoverContext(ctx, false);
        return;
      }
      if (ctx.currentTime > startTime) {
        this.autoRebuildsUsed = 0;
        return;
      }
      this.tryRebuildAndReplay();
    }, STALL_CHECK_MS);
  }

  private tryRebuildAndReplay(): void {
    if (this.wanted === 'off' || this.pending || !this.takeAutoRebuild()) return;
    this.rebuildAndReplay();
  }

  private rebuildAndReplay(): void {
    if (this.wanted === 'off' || this.pending) return;
    const ctx = this.resetContext();
    this.notify();
    if (ctx) void this.loadLatest();
  }

  private recoverContext(ctx: AudioContext, fromGesture: boolean): void {
    if (this.ctx !== ctx || this.wanted === 'off') return;
    // 恢复后要重新采样，不能用中断前已经推进的时间判断恢复成功。
    this.clearHealthCheck();
    if (this.pending) return;
    if (this.recoveringCtx === ctx) {
      // 已有非手势恢复在等超时：真实手势必须同步再调一次 resume()，不能被非手势恢复吞掉
      if (fromGesture) void this.callResume(ctx, true);
      return;
    }
    this.recoveringCtx = ctx;
    // resumeWithTimeout 会在首个 await 前同步调用 callResume(ctx)，普通手势不会重复调用两次
    void this.resumeWithTimeout(ctx, undefined, fromGesture).then(running => {
      if (this.ctx !== ctx || this.wanted === 'off' || this.pending) return;
      if (running) {
        this.notify();
        if (this.hasLiveVoice(this.wanted)) this.ensureHealthCheck(this.voice!, ctx);
        else void this.loadLatest();
      } else {
        this.tryRebuildAndReplay();
      }
    }).catch(() => {}).finally(() => {
      if (this.recoveringCtx === ctx) this.recoveringCtx = null;
    });
  }

  private onContextStateChange(ctx: AudioContext): void {
    if (this.ctx !== ctx) return;
    if (this.isContextRunning(ctx)) this.gestureResume = undefined;
    this.notify();
    if (this.wanted === 'off') return;
    const state = this.contextState(ctx);
    if (state === 'closed') {
      this.invalidateDeadVoice(ctx);
      if (!this.pending) this.tryRebuildAndReplay();
      return;
    }
    if (state === 'suspended' || state === 'interrupted') {
      this.recoverContext(ctx, false);
      return;
    }
    if (state === 'running' && !this.pending) {
      if (this.hasLiveVoice(this.wanted)) this.ensureHealthCheck(this.voice!, ctx);
      else void this.loadLatest();
    }
  }

  /** WebKit 需要在用户手势里解锁或恢复被中断的上下文。 */
  unlock(): void {
    // 空闲态只借手势同步唤醒/预热上下文（覆盖下一轮点击开始前上下文已暂停/关闭的场景），不加载音频
    if (this.wanted === 'off') {
      if (!this.ctx) {
        const ctx = this.createContext();
        if (ctx && !this.isContextRunning(ctx) && this.contextState(ctx) !== 'closed') {
          void this.callResume(ctx, true);
        }
        return;
      }
      const state = this.contextState(this.ctx);
      if (state === 'closed') {
        const ctx = this.resetContext();
        if (ctx && !this.isContextRunning(ctx) && this.contextState(ctx) !== 'closed') {
          void this.callResume(ctx, true);
        }
        return;
      }
      if (state && state !== 'running') {
        void this.callResume(this.ctx, true);
      }
      return;
    }

    if (this.pending) {
      // 加载进行中只借手势帮忙拉起，不能顶掉 loadLatest 正在使用的上下文
      const state = this.ctx && this.contextState(this.ctx);
      if (this.ctx && state && state !== 'running' && state !== 'closed') {
        void this.callResume(this.ctx, true);
      }
      return;
    }

    // 上下文 running 且目标 voice 存活：仅在没有进行中的健康检查时重开一次检查，避免连续按键重置计时
    if (this.ctx && this.isContextRunning(this.ctx) && this.hasLiveVoice(this.wanted)) {
      if (this.healthTimer === null) {
        this.autoRebuildsUsed = 0;
        this.scheduleHealthCheck(this.voice!, this.ctx);
      }
      return;
    }

    this.autoRebuildsUsed = 0;

    if (!this.ctx || this.contextState(this.ctx) === 'closed') {
      if (this.ctx) this.invalidateDeadVoice(this.ctx);
      this.rebuildAndReplay();
      return;
    }
    const state = this.contextState(this.ctx);
    if (state && state !== 'running') {
      this.recoverContext(this.ctx, true);
    } else {
      void this.loadLatest();
    }
  }

  /** 窗口恢复可见或聚焦时复核正在播放的上下文，空闲时不主动创建或加载。 */
  recover(): void {
    if (this.wanted === 'off' || this.pending) return;
    if (!this.ctx || this.contextState(this.ctx) === 'closed') {
      if (this.ctx) this.invalidateDeadVoice(this.ctx);
      this.tryRebuildAndReplay();
      return;
    }
    const state = this.contextState(this.ctx);
    if (state && state !== 'running') {
      this.recoverContext(this.ctx, false);
      return;
    }
    if (!this.hasLiveVoice(this.wanted)) {
      void this.loadLatest();
      return;
    }
    this.ensureHealthCheck(this.voice!, this.ctx);
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && this.ctx && this.contextState(this.ctx) !== 'closed') {
      try {
        this.master.gain.setTargetAtTime(this.volume * MAX_GAIN, this.ctx.currentTime, 0.08);
      } catch { /* ignore */ }
    }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  get previewing() { return this.previewMode; }
  get playing() {
    if (!this.voice || !this.ctx || this.voice.gain.context !== this.ctx) return null;
    return this.isContextRunning(this.ctx) ? this.voice.mode : null;
  }

  setMode(mode: SoundMode): void {
    this.desired = mode;
    this.apply();
  }

  stop(): void {
    this.setMode('off');
  }

  preview(mode: SoundTrack, ms = 8000): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewMode = mode;
    this.previewTimer = setTimeout(() => this.endPreview(), ms);
    if (this.ctx && !this.isContextRunning(this.ctx) && this.contextState(this.ctx) !== 'closed') {
      void this.callResume(this.ctx, true);
    }
    this.apply();
  }

  private clearPreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.previewMode = null;
  }

  endPreview(): void {
    if (this.previewMode === null) return;
    this.clearPreview();
    this.apply();
  }

  private apply(): void {
    const mode = this.previewMode ?? this.desired;
    if (mode !== this.wanted) {
      this.wanted = mode;
      this.autoRebuildsUsed = 0;
      this.freshCtx = null;
      this.pending?.abort();
      if (mode === 'off') this.fadeOut();
      else if (!this.pending) void this.loadLatest();
    }
    this.notify();
  }

  /** fetch 可中止，decodeAudioData 不可中止。一次只解码一段，快速连点时直接跳到最后一项。 */
  private async loadLatest(): Promise<void> {
    let alreadyTriedRecover = false;
    while (this.wanted !== 'off' && !this.hasLiveVoice(this.wanted)) {
      const mode: SoundTrack = this.wanted;
      const controller = new AbortController();
      this.pending = controller;
      const { signal } = controller;
      let gain: GainNode | undefined;
      try {
        // 连点时先等上一段淡出，避免第三段解码缓存与前两段重叠。
        if (this.fading) await this.fading;
        if (signal.aborted) continue;
        // 加载中关闭与播放中关闭共用重建配额，用尽后保留 wanted 等待手势。
        if (this.ctx && this.contextState(this.ctx) === 'closed') {
          this.invalidateDeadVoice(this.ctx);
          if (!this.takeAutoRebuild()) break;
        }
        const ctxRes = await this.ensureRunningContext(signal);
        if (signal.aborted) continue;
        if (ctxRes.kind === 'unavailable') throw new Error('Web Audio unavailable');
        if (ctxRes.kind === 'suspended') {
          alreadyTriedRecover = true;
          break;
        }
        const ctx = ctxRes.ctx;
        if (!this.master) throw new Error('Web Audio unavailable');
        const music = mode === 'piano' || mode === 'ambient';
        // 环境音 24 kHz 双声道，两段最长录音交叠时仍低于 26 MiB。音乐保持 44.1 kHz。
        const buffer = music
          ? await loadBuffer(ctx, mode + '/0', signal)
          : await loadBuffer(this.decoder ??= new OfflineAudioContext(2, 1, 24000), SOURCES[mode], signal);
        if (!buffer || signal.aborted) continue;
        if (this.ctx !== ctx || this.contextState(ctx) === 'closed') continue;
        if (!this.isContextRunning(ctx)) {
          alreadyTriedRecover = false;
          break;
        }
        gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(this.master);
        const dispose = music ? playMusic(mode, gain, buffer, () => {
          if (this.voice?.gain !== gain || this.wanted !== mode) return;
          // 补位解码可能先于 closed 的 statechange 失败。
          if (this.contextState(ctx) === 'closed') {
            this.invalidateDeadVoice(ctx);
            this.tryRebuildAndReplay();
            return;
          }
          this.onError?.(mode);
          this.fadeOut();
          this.wanted = 'off';
          if (this.previewMode && this.desired !== mode) this.endPreview();
          else {
            this.clearPreview();
            this.notify();
          }
        }) : playLoop(gain, buffer);
        this.fadeOut();
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN);
        this.voice = { mode, gain, dispose };
        this.freshCtx = null;
        this.scheduleHealthCheck(this.voice, ctx);
      } catch {
        if (signal.aborted) continue;
        if (this.ctx && this.contextState(this.ctx) === 'closed') continue;
        if (!this.ctx && this.takeAutoRebuild()) continue;
        this.onError?.(mode);
        this.clearPreview();
        this.wanted = this.desired === mode ? 'off' : this.desired;
        if (this.wanted === 'off') this.fadeOut();
      } finally {
        if (gain && this.voice?.gain !== gain) {
          try { gain.disconnect(); } catch { /* ignore */ }
        }
        if (this.pending === controller) this.pending = null;
        this.notify();
      }
    }

    // 加载或取消结束后若仍需播放但上下文在期间变为 suspended/interrupted，立即触发有界恢复
    if (this.wanted !== 'off' && !this.pending && this.ctx) {
      const state = this.contextState(this.ctx);
      if ((state === 'suspended' || state === 'interrupted') && !alreadyTriedRecover) {
        this.recoverContext(this.ctx, false);
      } else if (state === 'running' && this.hasLiveVoice(this.wanted)) {
        this.ensureHealthCheck(this.voice!, this.ctx);
      }
    }
  }

  private fadeOut(): void {
    this.clearHealthCheck();
    const v = this.voice;
    if (!v) return;
    this.voice = null;
    const ctx = v.gain.context as AudioContext;
    if (this.contextState(ctx) === 'closed') {
      disposeVoice(v);
      return;
    }
    try {
      const t = ctx.currentTime;
      const current = v.gain.gain.value;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(current, t);
      v.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT);
    } catch {
      // 上下文可能已失效，直接走延迟回收
    }
    const fading = new Promise<void>(resolve => {
      setTimeout(() => {
        try {
          disposeVoice(v);
        } finally {
          if (this.fading === fading) this.fading = undefined;
          resolve();
        }
      }, FADE_OUT * 1000 + 50);
    });
    this.fading = fading;
  }
}

export const soundEngine = new AmbientSoundEngine();
