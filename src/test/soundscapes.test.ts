import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot, DEFAULT_SETTINGS } from '../data/seed';
import { SOUND_TRACKS } from '../domain/types';
import { applyWindowOp } from '../domain/windowOps';
import { useSandglassStore } from '../store/useSandglassStore';
import { AmbientSoundEngine } from '../utils/soundEngine';

describe('专注音景偏好', () => {
  it('八种音景都能从菜单栏打开，静音后备份仍记得上次选择', () => {
    const data = createSeedSnapshot();
    expect(SOUND_TRACKS).toHaveLength(8);
    for (const mode of SOUND_TRACKS) {
      const playing = applyWindowOp(data, { id: 'on', at: 1, kind: 'sound', mode });
      const quiet = applyWindowOp({ ...data, ...playing }, { id: 'off', at: 2, kind: 'sound', mode: 'off' });
      expect(normalizeSnapshot(JSON.parse(JSON.stringify(quiet))).settings)
        .toMatchObject({ soundMode: 'off', preferredSound: mode, soundFollowsTheme: false });
    }
  });

  it('新用户第一次开启前采用松林的推荐，不覆盖旧版偏好和手选声音', async () => {
    const store = useSandglassStore.getState;
    const previous = store();
    try {
      useSandglassStore.setState({ settings: DEFAULT_SETTINGS, persist: async () => {} });
      await store().updateSettings({ motif: 'forest' });
      expect(store().settings).toMatchObject({ soundMode: 'off', preferredSound: 'forest' });
      const legacy = normalizeSnapshot({ settings: { soundMode: 'off', preferredSound: 'deep' } });
      useSandglassStore.setState({ settings: legacy.settings });
      await store().updateSettings({ motif: 'forest' });
      expect(store().settings.preferredSound).toBe('deep');
      expect(normalizeSnapshot(JSON.parse('{"settings":{"soundMode":"old","preferredSound":"old"}}')).settings)
        .toMatchObject({ soundMode: 'off', preferredSound: 'sand' });
    } finally {
      useSandglassStore.setState(previous, true);
    }
  });
});

describe('音频按需播放和回收', () => {
  const sample = { getChannelData: () => new Float32Array([0, 1, 1, 0]), sampleRate: 24000 };
  const decode = vi.fn(async () => sample);
  const stop = vi.fn();
  const decodeMusic = vi.fn(async () => sample);
  const nodes: { start: ReturnType<typeof vi.fn>; onended: (() => void) | null }[] = [];
  const get = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(5) }));
  const finish = () => vi.advanceTimersByTimeAsync(1);
  let engine: AmbientSoundEngine;
  beforeEach(() => {
    vi.useFakeTimers();
    nodes.length = 0;
    engine = new AmbientSoundEngine();
    vi.stubGlobal('fetch', get);
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode; });
    vi.stubGlobal('AudioContext', class {
      currentTime = 0;
      createGain() {
        return { context: this, connect() {}, disconnect() {}, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} } };
      }
      createBufferSource() {
        const node = { start: vi.fn(), stop, connect() {}, disconnect() {}, onended: null };
        nodes.push(node);
        return node;
      }
      decodeAudioData = decodeMusic;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('空闲不读文件，试听长曲不整段解码，八秒后恢复计时的音景，停止会释放循环', async () => {
    engine.unlock();
    expect(get).not.toHaveBeenCalled();
    engine.setMode('rain');
    await finish();
    engine.preview('piano');
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBe('piano');
    expect(stop).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(7800);
    expect(engine.previewing).toBeNull();
    expect(engine.playing).toBe('rain');
    expect(decodeMusic).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(3);
    expect(decode).toHaveBeenCalledTimes(2);
    engine.stop();
    await vi.advanceTimersByTimeAsync(800);
    expect(stop).toHaveBeenCalledTimes(4);
    expect(engine.playing).toBeNull();
  });

  it('长曲只排两段，按采样点衔接到下一轮，停止后不再补位', async () => {
    engine.setMode('ambient');
    await finish();
    expect(nodes).toHaveLength(2);
    for (let i = 0; i < 12; i++) {
      nodes[i].onended?.();
      await finish();
      expect(nodes).toHaveLength(i + 3);
    }
    expect(nodes[12].start).toHaveBeenCalledWith(expect.closeTo(152.03, 5));
    expect(get).toHaveBeenNthCalledWith(13, new URL('sounds/ambient/0.m4a', document.baseURI), expect.anything());
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);
    expect(nodes[12].onended).toBeNull();
    expect(nodes[13].onended).toBeNull();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('慢解码时多次切换只启动最后一项，停止后迟到的结果不能再响', async () => {
    let resolve!: (b: typeof sample) => void;
    decode.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    engine.setMode('sand');
    await finish();
    engine.setMode('deep');
    engine.setMode('night');
    engine.setMode('fire');
    expect(get).toHaveBeenCalledOnce();
    resolve(sample);
    await finish();
    expect(engine.playing).toBe('fire');
    expect(get).toHaveBeenCalledTimes(2);
    decode.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    engine.setMode('forest');
    await finish();
    engine.stop();
    resolve(sample);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('连点时不会叠加第三段，取消试听后按最新计时状态停止', async () => {
    engine.setMode('forest');
    await finish();
    engine.preview('fire');
    await finish();
    engine.preview('night');
    engine.preview('deep');
    expect(decode).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(700);
    expect(engine.playing).toBe('deep');
    expect(decode).toHaveBeenCalledTimes(3);
    engine.stop();
    engine.endPreview();
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBeNull();
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it('试听加载失败保留原有播放，下一次可以重试', async () => {
    engine.setMode('rain');
    await finish();
    engine.onError = vi.fn();
    get.mockRejectedValueOnce(new Error('file missing'));
    engine.preview('ambient');
    await finish();
    expect(engine.onError).toHaveBeenCalledWith('ambient');
    expect(engine.previewing).toBeNull();
    expect(engine.playing).toBe('rain');
    engine.preview('ambient');
    await finish();
    expect(engine.playing).toBe('ambient');
  });

  it('分段补位 start 失败且清理 stop 抛错时，不会卡死下一轮播放', async () => {
    const started = new WeakSet<object>();
    const localNodes: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null }[] = [];
    let startCalls = 0;
    vi.stubGlobal('AudioContext', class {
      currentTime = 0;
      createGain() {
        return { context: this, connect() {}, disconnect() {}, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} } };
      }
      createBufferSource() {
        const node = {
          onended: null as (() => void) | null,
          connect() {},
          disconnect() {},
          start: vi.fn(() => {
            startCalls += 1;
            if (startCalls === 2) throw new Error('start failed');
            started.add(node);
          }),
          stop: vi.fn(() => {
            if (!started.has(node)) throw new DOMException('cannot call stop without calling start first.', 'InvalidStateError');
          }),
        };
        localNodes.push(node);
        return node;
      }
      decodeAudioData = decodeMusic;
    });

    engine = new AmbientSoundEngine();
    engine.onError = vi.fn();
    engine.setMode('piano');
    await finish();
    expect(engine.onError).toHaveBeenCalledWith('piano');
    // 未启动的节点不该被纳入队列调用 stop，清理完成后下一轮必须能正常起播
    await vi.advanceTimersByTimeAsync(700);
    expect(localNodes[1].stop).not.toHaveBeenCalled();

    engine.setMode('rain');
    await finish();
    expect(engine.playing).toBe('rain');
  });

  it('fadeOut 释放底层音源直接抛错时，仍能结束等待并恢复下一轮', async () => {
    engine.setMode('rain');
    await finish();
    stop.mockImplementationOnce(() => { throw new Error('stop boom'); });
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);

    engine.setMode('rain');
    await finish();
    expect(engine.playing).toBe('rain');
  });

  type CtxState = AudioContextState | 'interrupted';
  interface StatefulMockCtx {
    state: CtxState;
    currentTime: number;
    masterGainValue: number;
    startedSources: number;
    resume: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    decodeAudioData: ReturnType<typeof vi.fn>;
    emitState(next: CtxState): void;
  }

  function installStatefulAudioContext(opts?: {
    initialStates?: CtxState[];
    resumeDelayMs?: number;
    hangResume?: (index: number, callIndex: number) => boolean;
    onDecode?: (ctx: StatefulMockCtx, index: number) => Promise<typeof sample> | null;
  }) {
    const contexts: StatefulMockCtx[] = [];
    const delay = opts?.resumeDelayMs ?? 10;

    vi.stubGlobal('AudioContext', class {
      state: CtxState;
      currentTime = 1;
      masterGainValue = 0;
      startedSources = 0;
      private gainCount = 0;
      private resumeCount = 0;
      private listeners = new Set<() => void>();
      private readonly idx: number;
      resume = vi.fn(() => {
        const callIndex = this.resumeCount++;
        if (this.state === 'closed') return Promise.resolve();
        if (opts?.hangResume?.(this.idx, callIndex)) return new Promise<void>(() => {});
        return new Promise<void>(resolve => {
          setTimeout(() => {
            if (this.state !== 'closed') {
              this.emitState('running');
            }
            resolve();
          }, delay);
        });
      });
      close = vi.fn(async () => {
        if (this.state !== 'closed') this.emitState('closed');
      });
      decodeAudioData = vi.fn(async () => {
        const custom = opts?.onDecode?.(this, this.idx);
        if (custom) return custom;
        if (this.state === 'closed') throw new DOMException('context closed', 'InvalidStateError');
        return decodeMusic();
      });
      constructor() {
        this.idx = contexts.length;
        this.state = opts?.initialStates?.[this.idx] ?? 'running';
        contexts.push(this);
      }
      addEventListener(type: string, fn: () => void) {
        if (type === 'statechange') this.listeners.add(fn);
      }
      emitState(next: CtxState) {
        this.state = next;
        this.listeners.forEach(fn => fn());
      }
      createGain() {
        const isMaster = this.gainCount++ === 0;
        const setMaster = (v: number) => { if (isMaster) this.masterGainValue = v; };
        let value = 0;
        const gain = {
          get value() { return value; },
          set value(v: number) { value = v; setMaster(v); },
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime(v: number) { value = v; setMaster(v); },
        };
        return { context: this, connect() {}, disconnect() {}, gain };
      }
      createBufferSource() {
        return {
          start: vi.fn(() => { this.startedSources += 1; }),
          stop,
          connect() {},
          disconnect() {},
          onended: null,
        };
      }
    });

    return contexts;
  }

  it('播放途中进入 interrupted 或 suspended 且 resume 挂起时，超时自动重建并恢复播放', async () => {
    const contexts = installStatefulAudioContext({
      hangResume: (idx) => idx <= 1,
    });
    engine = new AmbientSoundEngine();
    engine.setVolume(0.5);

    engine.setMode('rain');
    await finish();
    // 让首轮健康检查正常通过并清空定时器
    contexts[0].currentTime += 1.5;
    await vi.advanceTimersByTimeAsync(1500);
    expect(contexts).toHaveLength(1);
    expect(engine.playing).toBe('rain');

    // 播放途中遭遇 interrupted 且 resume 永不返回
    contexts[0].emitState('interrupted');
    expect(engine.playing).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts[0].close).toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('running');
    expect(contexts[1].masterGainValue).toBeCloseTo(0.8, 5);
    expect(contexts[1].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');

    // 第二轮健康检查通过后再遭遇 suspended 且 resume 永不返回
    contexts[1].currentTime += 1.5;
    await vi.advanceTimersByTimeAsync(1500);
    contexts[1].emitState('suspended');
    expect(engine.playing).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts[1].close).toHaveBeenCalled();
    expect(contexts).toHaveLength(3);
    expect(contexts[2].state).toBe('running');
    expect(contexts[2].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');
  });

  it('两轮之间上下文暂停时，下一轮开始前的用户手势能同步唤醒上下文且空闲不拉取音频', async () => {
    const contexts = installStatefulAudioContext({ resumeDelayMs: 5 });
    engine = new AmbientSoundEngine();
    engine.setMode('rain');
    await finish();
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);
    const getBeforeIdleUnlock = get.mock.calls.length;

    contexts[0].emitState('suspended');
    engine.unlock();
    expect(contexts[0].resume).toHaveBeenCalledTimes(1);
    expect(get.mock.calls.length).toBe(getBeforeIdleUnlock);

    await vi.advanceTimersByTimeAsync(10);
    expect(contexts[0].state).toBe('running');
    engine.setMode('rain');
    await finish();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].startedSources).toBe(2);
    expect(engine.playing).toBe('rain');
  });

  it('无手势启动下一轮且新上下文仍被系统暂停时，不假报正在播放，待后续手势或系统放行后无缝续播', async () => {
    const contexts = installStatefulAudioContext({
      initialStates: ['running', 'suspended'],
      resumeDelayMs: 10,
      hangResume: (idx, call) => idx === 0 || (idx === 1 && call === 0),
    });
    engine = new AmbientSoundEngine();
    engine.onError = vi.fn();
    engine.setMode('rain');
    await finish();
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);

    contexts[0].emitState('interrupted');
    engine.setMode('rain');
    await vi.advanceTimersByTimeAsync(1000);
    // 最多重建 1 次，不会创建第 3 个上下文；未放行前不能假报正在播放，也不能误报错清空播放意图
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('suspended');
    expect(contexts[1].startedSources).toBe(0);
    expect(engine.playing).toBeNull();
    expect(engine.onError).not.toHaveBeenCalled();

    // 后续用户手势只调用一次 resume，异步进入 running 后自动续播
    contexts[1].resume.mockClear();
    engine.unlock();
    expect(contexts[1].resume).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20);
    expect(contexts[1].state).toBe('running');
    expect(contexts[1].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');
  });

  it('时钟停滞达到自动重建上限后，后续手势仍可再次检测并重建，且连续按键不会重置检查计时', async () => {
    const contexts = installStatefulAudioContext();
    engine = new AmbientSoundEngine();
    engine.setMode('rain');
    await finish();

    // 第 1 次自动重建（ctx0 停滞 -> ctx1）
    await vi.advanceTimersByTimeAsync(1300);
    expect(contexts[0].close).toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    expect(engine.playing).toBe('rain');

    // ctx1 仍然停滞：达到单轮自动上限，等待 3 秒不会无限重建
    await vi.advanceTimersByTimeAsync(3000);
    expect(contexts).toHaveLength(2);

    // 用户发起手势重检，并在 1200ms 内连续按键：不能反复取消并饿死健康检查
    engine.unlock();
    await vi.advanceTimersByTimeAsync(400);
    engine.unlock();
    await vi.advanceTimersByTimeAsync(400);
    engine.unlock();
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts[1].close).toHaveBeenCalled();
    expect(contexts).toHaveLength(3);
    expect(contexts[2].state).toBe('running');
    expect(contexts[2].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');

    // ctx2 时钟正常推进后不再误判重建
    contexts[2].currentTime += 1.5;
    await vi.advanceTimersByTimeAsync(1500);
    expect(contexts).toHaveLength(3);
    expect(contexts[2].close).not.toHaveBeenCalled();
  });

  it.each(['interrupted', 'suspended'] as const)('%s 恢复后从新时钟基准检查完整的 1200ms', async state => {
    const contexts = installStatefulAudioContext({ resumeDelayMs: 100 });
    engine.setMode('rain');
    await vi.advanceTimersByTimeAsync(1000);
    contexts[0].currentTime += 0.9;
    contexts[0].emitState(state);
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.playing).toBe('rain');

    // 中断前的进度不能算作恢复后的进度，后续按键也不能推迟检查。
    await vi.advanceTimersByTimeAsync(600);
    engine.unlock();
    await vi.advanceTimersByTimeAsync(599);
    expect(contexts).toHaveLength(1);
    await finish();
    expect(contexts[0].close).toHaveBeenCalledOnce();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');
  });

  it('聚焦发现暂停时即使尚未收到状态事件，也从恢复后重新检查时钟', async () => {
    const contexts = installStatefulAudioContext();
    engine.setMode('rain');
    await vi.advanceTimersByTimeAsync(900);
    contexts[0].currentTime += 0.8;
    contexts[0].state = 'suspended';
    engine.recover();
    await vi.advanceTimersByTimeAsync(1250);
    expect(contexts).toHaveLength(2);
    expect(engine.playing).toBe('rain');
  });

  it('试听解码中发生短暂中断，取消试听后仍检查原音景的时钟', async () => {
    let resolveDecode!: (b: typeof sample) => void;
    const contexts = installStatefulAudioContext({
      onDecode: () => new Promise(r => { resolveDecode = r; }),
    });
    engine.setMode('rain');
    await finish();
    engine.preview('piano');
    await finish();
    contexts[0].emitState('interrupted');
    contexts[0].emitState('running');
    engine.endPreview();
    resolveDecode(sample);
    await vi.advanceTimersByTimeAsync(1250);
    expect(contexts).toHaveLength(2);
    expect(engine.playing).toBe('rain');
  });

  it.each(['计时', '试听'])('手势唤醒尚未完成就开始%s时复用同一次 resume', async action => {
    const contexts = installStatefulAudioContext({ initialStates: ['suspended'], resumeDelayMs: 50 });
    engine.unlock();
    expect(contexts[0].resume).toHaveBeenCalledOnce();
    await finish();
    if (action === '试听') engine.preview('rain');
    else engine.setMode('rain');
    await vi.advanceTimersByTimeAsync(60);
    expect(contexts[0].resume).toHaveBeenCalledOnce();
    expect(contexts[0].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');
  });

  it('空闲手势的 resume 挂起超时后，新手势仍可同步重试', async () => {
    const contexts = installStatefulAudioContext({
      initialStates: ['suspended'], hangResume: (_idx, call) => call === 0,
    });
    engine.unlock();
    await vi.advanceTimersByTimeAsync(401);
    engine.unlock();
    expect(contexts[0].resume).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20);
    expect(contexts[0].state).toBe('running');
    expect(get).not.toHaveBeenCalled();
  });

  it('非手势 recover 悬起时，重复 recover 去重且后续手势 unlock 会立即调用 resume 解锁', async () => {
    const contexts = installStatefulAudioContext({
      resumeDelayMs: 10,
      hangResume: (_idx, call) => call === 0,
    });
    engine = new AmbientSoundEngine();
    engine.setMode('sand');
    await finish();
    contexts[0].currentTime += 1.5;
    await vi.advanceTimersByTimeAsync(1500);

    contexts[0].state = 'suspended';
    engine.recover();
    engine.recover();
    expect(contexts[0].resume).toHaveBeenCalledTimes(1);

    engine.unlock();
    expect(contexts[0].resume).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20);
    expect(contexts[0].state).toBe('running');
    expect(engine.playing).toBe('sand');
  });

  it('试听加载期间上下文关闭，取消试听后不会保留失效旧 voice，会重建并恢复原计时音景', async () => {
    let resolveDecode!: (b: typeof sample) => void;
    const contexts = installStatefulAudioContext({
      onDecode: (_ctx, idx) => idx === 0 ? new Promise(r => { resolveDecode = r; }) : null,
    });
    engine = new AmbientSoundEngine();
    engine.onError = vi.fn();

    engine.setMode('rain');
    await finish();
    expect(engine.playing).toBe('rain');

    // 试听 piano 进入 decodeAudioData，期间上下文关闭，随后取消试听回到 rain
    engine.preview('piano');
    await finish();
    contexts[0].emitState('closed');
    expect(engine.playing).toBeNull();
    engine.endPreview();
    resolveDecode(sample);
    await vi.advanceTimersByTimeAsync(50);

    expect(engine.onError).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('running');
    expect(contexts[1].startedSources).toBe(1);
    expect(engine.playing).toBe('rain');
  });

  it('分段音乐已进入 decodeAudioData 时上下文关闭，自动重建重试且不误报失败', async () => {
    let rejectDecode!: (err: unknown) => void;
    const contexts = installStatefulAudioContext({
      onDecode: (_ctx, idx) => idx === 0 ? new Promise((_res, rej) => { rejectDecode = rej; }) : null,
    });
    engine = new AmbientSoundEngine();
    engine.onError = vi.fn();

    engine.setMode('piano');
    await finish();
    // 确认已过 fetch，进入 decodeAudioData 阶段
    expect(contexts[0].decodeAudioData).toHaveBeenCalledTimes(1);
    contexts[0].state = 'closed';
    // 加载进行中的手势解锁不能顶掉正在进行的加载流程
    engine.unlock();
    expect(contexts).toHaveLength(1);

    rejectDecode(new DOMException('context closed', 'InvalidStateError'));
    await vi.advanceTimersByTimeAsync(50);
    expect(engine.onError).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('running');
    expect(contexts[1].startedSources).toBeGreaterThanOrEqual(1);
    expect(engine.playing).toBe('piano');
  });

  it('第二段解码先于 closed 事件失败时保留播放意图，迟到的事件不重复重建', async () => {
    let rejectRefill!: (err: unknown) => void;
    let calls = 0;
    const contexts = installStatefulAudioContext({
      onDecode: (_ctx, idx) => idx === 0 && ++calls === 2
        ? new Promise((_resolve, reject) => { rejectRefill = reject; }) : null,
    });
    engine.onError = vi.fn();
    engine.setMode('piano');
    await finish();
    expect(contexts[0].startedSources).toBe(1);
    contexts[0].state = 'closed';
    rejectRefill(new DOMException('context closed', 'InvalidStateError'));
    await finish();
    expect(engine.onError).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    contexts[0].emitState('closed');
    await finish();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].startedSources).toBe(2);
    expect(engine.playing).toBe('piano');
  });

  it('上下文正常时第二段文件损坏仍报错并停止，不自动重建', async () => {
    const contexts = installStatefulAudioContext();
    decodeMusic.mockResolvedValueOnce(sample).mockRejectedValueOnce(new Error('bad audio'));
    engine.onError = vi.fn();
    engine.setMode('piano');
    await finish();
    expect(contexts[0].startedSources).toBe(1);
    expect(engine.onError).toHaveBeenCalledWith('piano');
    await vi.advanceTimersByTimeAsync(700);
    engine.unlock();
    await finish();
    expect(engine.playing).toBeNull();
    expect(contexts).toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('替代上下文解码期间再次关闭时不额外重建，下一次手势可以重试', async () => {
    const contexts = installStatefulAudioContext();
    engine.onError = vi.fn();
    engine.setMode('rain');
    await finish();
    let resolveDecode!: (b: typeof sample) => void;
    decode.mockImplementationOnce(() => new Promise(r => { resolveDecode = r; }));
    contexts[0].emitState('closed');
    await finish();
    contexts[1].emitState('closed');
    resolveDecode(sample);
    await vi.advanceTimersByTimeAsync(1500);
    expect(contexts).toHaveLength(2);
    expect(engine.playing).toBeNull();
    expect(engine.onError).not.toHaveBeenCalled();
    engine.unlock();
    await finish();
    expect(contexts).toHaveLength(3);
    expect(engine.playing).toBe('rain');
  });

  it('解码期间上下文进入 interrupted 时不创建无声 voice，加载结束后立即走有界恢复', async () => {
    let resolveDecode!: (b: typeof sample) => void;
    const contexts = installStatefulAudioContext({
      hangResume: (idx) => idx === 0,
      onDecode: (_ctx, idx) => idx === 0 ? new Promise(r => { resolveDecode = r; }) : null,
    });
    engine = new AmbientSoundEngine();
    engine.onError = vi.fn();

    engine.setMode('piano');
    await finish();
    contexts[0].emitState('interrupted');
    resolveDecode(sample);
    await finish();
    // 绝不把音频节点挂在 interrupted 上下文上
    expect(contexts[0].startedSources).toBe(0);
    expect(engine.playing).toBeNull();

    // 加载结束后触发的 recover 超时自动重建并起播
    await vi.advanceTimersByTimeAsync(500);
    expect(engine.onError).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('running');
    expect(contexts[1].startedSources).toBeGreaterThanOrEqual(1);
    expect(engine.playing).toBe('piano');
  });

  it('上下文关闭触发自动重建且新上下文也无法恢复时只创建一次替代上下文，空闲态 recover 不拉起音频', async () => {
    const contexts = installStatefulAudioContext({
      initialStates: ['running', 'suspended'],
      hangResume: () => true,
    });
    engine = new AmbientSoundEngine();
    engine.setMode('rain');
    await finish();

    contexts[0].emitState('closed');
    await vi.advanceTimersByTimeAsync(1500);
    expect(contexts).toHaveLength(2);
    expect(contexts[1].state).toBe('suspended');
    expect(engine.playing).toBeNull();

    // 停止后空闲态 recover 不重建上下文也不拉取音频
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);
    const beforeGet = get.mock.calls.length;
    contexts[1].state = 'closed';
    contexts[1].resume.mockClear();
    engine.recover();
    await finish();
    expect(contexts).toHaveLength(2);
    expect(contexts[1].resume).not.toHaveBeenCalled();
    expect(get.mock.calls.length).toBe(beforeGet);
  });
});
