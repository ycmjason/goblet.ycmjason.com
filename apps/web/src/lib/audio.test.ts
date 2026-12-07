import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BGM_MUSICAL_DURATION_S,
  BGM_UNTRIMMED_START_S,
  computeLoopBounds,
  createGobletAudio,
  FIRE_PROFILES,
  isIosDevice,
} from './audio';

type FakeParam = {
  value: number;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
  setValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
};

const createFakeParam = (initial = 0): FakeParam => {
  const target: FakeParam = {
    value: initial,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((next: number) => {
      target.value = next;
    }),
    setTargetAtTime: vi.fn((next: number) => {
      target.value = next;
    }),
    linearRampToValueAtTime: vi.fn((next: number) => {
      target.value = next;
    }),
    exponentialRampToValueAtTime: vi.fn((next: number) => {
      target.value = next;
    }),
  };
  return target;
};

type FakeSource = {
  buffer: AudioBuffer | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
};

type FakeBuffer = {
  readonly duration: number;
  readonly length: number;
  readonly getChannelData: (index: number) => Float32Array;
};

const installFakeAudioEnv = (decodedDuration = 19.224) => {
  const sources: FakeSource[] = [];
  const buffers: FakeBuffer[] = [];
  const gainNodes: Array<{ readonly gain: FakeParam; readonly connect: ReturnType<typeof vi.fn> }> =
    [];
  const stateListeners = new Set<() => void>();
  const windowListeners = new Map<string, Set<() => void>>();
  let ctorCalls = 0;
  let state: string = 'suspended';
  let rejectResume = false;
  let resumeCalls = 0;
  let decodeCalls = 0;

  const emitState = (next: string) => {
    state = next;
    for (const listener of [...stateListeners]) {
      listener();
    }
  };

  class FakeAudioContext {
    sampleRate = 48_000;
    currentTime = 1.0;
    destination = {};
    get state() {
      return state;
    }
    addEventListener(type: string, listener: () => void) {
      if (type === 'statechange') {
        stateListeners.add(listener);
      }
    }
    removeEventListener(type: string, listener: () => void) {
      if (type === 'statechange') {
        stateListeners.delete(listener);
      }
    }
    resume = vi.fn(async () => {
      resumeCalls += 1;
      if (rejectResume) {
        throw new Error('gesture required');
      }
      state = 'running';
    });
    suspend = vi.fn(async () => {
      emitState('suspended');
    });
    close = vi.fn(async () => {
      state = 'closed';
    });
    constructor() {
      ctorCalls += 1;
    }
    createGain() {
      const node = { gain: createFakeParam(1), connect: vi.fn(), disconnect: vi.fn() };
      gainNodes.push(node);
      return node;
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: createFakeParam(350),
        Q: createFakeParam(1),
        gain: createFakeParam(0),
        connect: vi.fn(),
      };
    }
    createDynamicsCompressor() {
      return {
        threshold: createFakeParam(-10),
        knee: createFakeParam(16),
        ratio: createFakeParam(3.5),
        attack: createFakeParam(0.006),
        release: createFakeParam(0.18),
        connect: vi.fn(),
      };
    }
    createChannelSplitter() {
      return { connect: vi.fn() };
    }
    createChannelMerger() {
      return { connect: vi.fn() };
    }
    createStereoPanner() {
      return { pan: createFakeParam(0), connect: vi.fn() };
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: createFakeParam(440),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    }
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf: FakeBuffer = {
        duration: length / sampleRate,
        length,
        getChannelData: (index: number) => data[index] ?? new Float32Array(length),
      };
      buffers.push(buf);
      return buf;
    }
    createBufferSource() {
      const src: FakeSource = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(src);
      return src;
    }
    decodeAudioData = vi.fn(async () => {
      decodeCalls += 1;
      return { duration: decodedDuration };
    });
  }

  vi.stubGlobal('window', {
    AudioContext: FakeAudioContext,
    addEventListener: (type: string, fn: () => void) => {
      const set = windowListeners.get(type) ?? new Set<() => void>();
      set.add(fn);
      windowListeners.set(type, set);
    },
    removeEventListener: (type: string, fn: () => void) => {
      windowListeners.get(type)?.delete(fn);
    },
  });
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new ArrayBuffer(16),
  }));
  vi.stubGlobal('fetch', fetchMock);

  return {
    getCtorCalls: () => ctorCalls,
    getResumeCalls: () => resumeCalls,
    getDecodeCalls: () => decodeCalls,
    setState: (next: string) => {
      state = next;
    },
    emitState,
    setRejectResume: (next: boolean) => {
      rejectResume = next;
    },
    dispatchWindow: (type: string) => {
      for (const fn of [...(windowListeners.get(type) ?? [])]) {
        fn();
      }
    },
    sources,
    buffers,
    gainNodes,
    fetchMock,
  };
};

describe('computeLoopBounds', () => {
  it('keeps exact bounds when the browser honours gapless MP3 headers', () => {
    expect(computeLoopBounds(19.2)).toEqual({ loopStart: 0, loopEnd: 19.2 });
    expect(computeLoopBounds(19.204)).toEqual({ loopStart: 0, loopEnd: 19.204 });
  });

  it('trims the asset-specific 1,105-sample LAME/MP3 leading delay when unstripped', () => {
    const bounds = computeLoopBounds(19.224);
    expect(bounds.loopStart).toBeCloseTo(BGM_UNTRIMMED_START_S, 6);
    expect(bounds.loopEnd).toBeCloseTo(BGM_UNTRIMMED_START_S + BGM_MUSICAL_DURATION_S, 6);
  });

  it('handles non-positive or non-finite durations safely', () => {
    expect(computeLoopBounds(0)).toEqual({ loopStart: 0, loopEnd: 0 });
    expect(computeLoopBounds(Number.NaN)).toEqual({ loopStart: 0, loopEnd: 0 });
  });
});

describe('FIRE_PROFILES', () => {
  it('scales fire intensity cleanly from quiet receipt/idle up to roaring burning', () => {
    expect(FIRE_PROFILES.receipt.bedGain).toBeLessThan(FIRE_PROFILES.arrival.bedGain);
    expect(FIRE_PROFILES.idle.bedGain).toBeLessThan(FIRE_PROFILES.arrival.bedGain);
    expect(FIRE_PROFILES.arrival.bedGain).toBeLessThan(FIRE_PROFILES.aiming.bedGain);
    expect(FIRE_PROFILES.aiming.bedGain).toBeLessThan(FIRE_PROFILES.burning.bedGain);
    expect(FIRE_PROFILES.burning.bodyHz).toBeGreaterThan(FIRE_PROFILES.arrival.bodyHz);
    expect(FIRE_PROFILES.burning.cracklesPerSec).toBeGreaterThan(
      FIRE_PROFILES.arrival.cracklesPerSec * 2,
    );
  });
});

describe('isIosDevice', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
  const ipad = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
  const ipod = 'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36';
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

  it('recognises iPhone, iPad and iPod', () => {
    expect(isIosDevice(iphone, 'iPhone', 5)).toBe(true);
    expect(isIosDevice(ipad, 'iPad', 5)).toBe(true);
    expect(isIosDevice(ipod, 'iPod', 5)).toBe(true);
  });

  it('tells iPadOS in desktop mode apart from a Mac by its touch points', () => {
    expect(isIosDevice(mac, 'MacIntel', 5)).toBe(true);
    expect(isIosDevice(mac, 'MacIntel', 0)).toBe(false);
  });

  it('ignores Android and Windows, touch screens included', () => {
    expect(isIosDevice(android, 'Linux armv81', 5)).toBe(false);
    expect(isIosDevice(windows, 'Win32', 10)).toBe(false);
  });
});

describe('createGobletAudio', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('stays completely idle when sound is chosen off (no AudioContext, no BGM fetch)', () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(true, true);
    audio.setMode('idle');
    audio.playThrow();
    audio.playRimGraze();
    audio.playIgnite(true);
    expect(env.getCtorCalls()).toBe(0);
    expect(env.fetchMock).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('sets the iOS audio session to playback when unmuted, and ambient on mute and dispose', () => {
    installFakeAudioEnv();
    const audioSession = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession });
    const audio = createGobletAudio('/assets/bgm.mp3');

    audio.setMuted(true, false);
    expect(audioSession.type).toBe('playback');
    audio.setMuted(true, true);
    expect(audioSession.type).toBe('ambient');
    audio.setMuted(false, true);
    expect(audioSession.type).toBe('playback');
    audio.dispose();
    expect(audioSession.type).toBe('ambient');
  });

  it('generates seamless brown-noise loop boundaries without a step jump', () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(true, false);

    // buffers[0] is stereo brown noise.
    const brown = env.buffers[0];
    expect(brown).toBeDefined();
    for (const ch of [0, 1]) {
      const data = brown?.getChannelData(ch) ?? new Float32Array();
      let maxInteriorStep = 0;
      for (let i = 1; i < data.length; i += 1) {
        const step = Math.abs((data[i] ?? 0) - (data[i - 1] ?? 0));
        if (step > maxInteriorStep) {
          maxInteriorStep = step;
        }
      }
      const seamJump = Math.abs((data[data.length - 1] ?? 0) - (data[0] ?? 0));
      expect(seamJump).toBeLessThanOrEqual(maxInteriorStep);
    }
    audio.dispose();
  });

  it('lazily fetches BGM once and trims unstripped leading delay when unmuted', async () => {
    const env = installFakeAudioEnv(19.224);
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(false, false);
    expect(env.getCtorCalls()).toBe(1);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {
      const bgmSrc = env.sources.find(src => src.loopEnd > 19);
      expect(bgmSrc).toBeDefined();
      expect(bgmSrc?.loop).toBe(true);
      expect(bgmSrc?.loopStart).toBeCloseTo(BGM_UNTRIMMED_START_S, 6);
      expect(bgmSrc?.loopEnd).toBeCloseTo(BGM_UNTRIMMED_START_S + BGM_MUSICAL_DURATION_S, 6);
    });
    audio.dispose();
  });

  it('does not fetch BGM when only SFX is unmuted', () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(true, false);
    expect(env.getCtorCalls()).toBe(1);
    expect(env.fetchMock).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('prevents overlapping BGM start when muted again while fetch and decode are in flight', async () => {
    const env = installFakeAudioEnv();
    let releaseFetch: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise(resolve => {
            releaseFetch = () =>
              resolve({
                ok: true,
                status: 200,
                arrayBuffer: async () => new ArrayBuffer(16),
              });
          }),
      ),
    );
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(false, false);
    audio.setMuted(true, false);
    releaseFetch?.();

    await vi.waitFor(() => {
      expect(env.getDecodeCalls()).toBe(1);
    });
    // Flush the trailing `.then` attached after `decodeAudioData`.
    await Promise.resolve();
    await Promise.resolve();

    expect(env.sources.find(src => src.loopEnd > 10)).toBeUndefined();
    audio.dispose();
  });

  it('calls resume unconditionally across pending suspend and iOS interrupted states', async () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(true, false);
    const afterFirst = env.getResumeCalls();

    // Still reporting `running` while a suspend is queued -> unmute still calls `resume()`.
    env.setState('running');
    audio.setMuted(true, false);
    expect(env.getResumeCalls()).toBe(afterFirst + 1);

    // Late `suspend()` settles via `statechange` while unmuted -> recovers automatically.
    env.emitState('suspended');
    expect(env.getResumeCalls()).toBe(afterFirst + 2);

    // iOS Safari `'interrupted'` state -> recovers automatically on statechange.
    env.emitState('interrupted');
    expect(env.getResumeCalls()).toBe(afterFirst + 3);
    audio.dispose();
  });

  it('retries resume on the next user gesture if programmatic resume is rejected', async () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    env.setRejectResume(true);
    audio.setMuted(true, false);
    await vi.waitFor(() => {
      expect(env.getResumeCalls()).toBe(1);
    });
    // Allow rejected promise catch handler to attach gesture retry listener.
    await Promise.resolve();

    env.setRejectResume(false);
    env.dispatchWindow('pointerdown');
    await vi.waitFor(() => {
      expect(env.getResumeCalls()).toBe(2);
    });
    audio.dispose();
  });

  it('surges fire bed on practice ignite and cools smoothly back after 0.62s', () => {
    vi.useFakeTimers();
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMode('aiming');
    audio.setMuted(true, false);

    // gainNodes order in buildGraph: [0]=master, [1]=bgm, [2]=bgmDuck, [3]=sfx, [4]=bed
    const bedGain = env.gainNodes[4]?.gain;
    expect(bedGain).toBeDefined();
    audio.playIgnite(true);
    expect(bedGain?.value).toBe(FIRE_PROFILES.burning.bedGain);

    vi.advanceTimersByTime(650);
    expect(bedGain?.value).toBe(FIRE_PROFILES.aiming.bedGain);
    audio.dispose();
  });

  it('does not duck BGM during ignition when SFX is muted', () => {
    const env = installFakeAudioEnv();
    const audio = createGobletAudio('/assets/bgm.mp3');
    audio.setMuted(false, true);

    const bgmDuckGain = env.gainNodes[2]?.gain;
    expect(bgmDuckGain?.value).toBe(1);
    audio.playIgnite(true);
    expect(bgmDuckGain?.value).toBe(1);
    audio.setMode('burning');
    expect(bgmDuckGain?.value).toBe(1);
    audio.dispose();
  });
});
