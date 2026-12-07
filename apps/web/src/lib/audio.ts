/**
 * Reactive Web Audio engine for The Goblet of Fire.
 *
 * Pure browser audio / DSP (no Effect needed): lazily creates a single `AudioContext` on the first
 * user gesture, plays the looping acapella BGM with gapless loop bounds, and synthesises layered
 * stereo fire ambience + reactive ignition, throw-whoosh, rim-graze, and ember-settle SFX.
 *
 * All timing matches `scene/gobletEngine.ts` (practice warm pulse holds 0.62s and cools smoothly
 * back to cobalt blue over ~1.4s; real `burning` holds crimson-gold until `receipt`).
 */
import bgmAssetUrl from '../assets/bgm.mp3';
import type { EngineMode } from '../scene/engineTypes';

export type FireMode = EngineMode;

export type FireProfile = {
  /** Master fire bed level before `sfxGain`. */
  readonly bedGain: number;
  /** Low-pass cutoff (Hz) for deep crucible brown-noise rumble. */
  readonly rumbleHz: number;
  readonly rumbleGain: number;
  /** Band-pass cutoff (Hz) for flame-tongue lapping flutter. */
  readonly lapHz: number;
  readonly lapGain: number;
  /** Stereo-split band-pass centre (Hz) for roaring flame body. */
  readonly bodyHz: number;
  readonly bodyQ: number;
  readonly bodyGain: number;
  /** Upper torch air/hiss band-pass centre (Hz). */
  readonly airHz: number;
  readonly airQ: number;
  readonly airGain: number;
  /** Subtle wooden chalice cavity resonance gain (stronger in calm cobalt mode). */
  readonly cavityGain: number;
  /** Mean crackle/pop rate per second. */
  readonly cracklesPerSec: number;
  /** Crackle loudness multiplier. */
  readonly crackleGain: number;
  /** Probability of tight parchment-sizzle micro-clusters during warm burning. */
  readonly sizzleChance: number;
};

/** Exact musical loop length of the bundled 3/4 a cappella track (`921,600 / 48,000 Hz`). */
export const BGM_MUSICAL_DURATION_S = 19.2;
/** Leading delay in `bgm.mp3` (576 LAME encoder + 529 MP3 decoder samples at 48 kHz ≈ 23.02 ms). */
export const BGM_UNTRIMMED_START_S = 1105 / 48_000;
const BGM_PAD_TOLERANCE_S = 0.008;
const BGM_TARGET_GAIN = 0.5;
const BGM_DUCK_GAIN = 0.68;
const SFX_TARGET_GAIN = 1.95;
const PRACTICE_WARM_HOLD_MS = 620;
const REAL_IGNITE_HOLD_MS = 900;
const MUTE_RAMP_S = 0.08;
const UNMUTE_RAMP_S = 0.14;
const STOP_AFTER_FADE_MS = 280;
const SUSPEND_AFTER_FADE_MS = 320;

export const FIRE_PROFILES: Readonly<Record<FireMode, FireProfile>> = {
  arrival: {
    bedGain: 0.72,
    rumbleHz: 102,
    rumbleGain: 0.34,
    lapHz: 185,
    lapGain: 0.14,
    bodyHz: 295,
    bodyQ: 0.92,
    bodyGain: 0.17,
    airHz: 940,
    airQ: 1.55,
    airGain: 0.068,
    cavityGain: 0.011,
    cracklesPerSec: 4.5,
    crackleGain: 0.15,
    sizzleChance: 0.08,
  },
  idle: {
    // Softer calm hearth murmur while the visitor writes their application.
    bedGain: 0.42,
    rumbleHz: 82,
    rumbleGain: 0.25,
    lapHz: 158,
    lapGain: 0.085,
    bodyHz: 242,
    bodyQ: 1.05,
    bodyGain: 0.115,
    airHz: 840,
    airQ: 1.75,
    airGain: 0.042,
    cavityGain: 0.008,
    cracklesPerSec: 2.2,
    crackleGain: 0.095,
    sizzleChance: 0.04,
  },
  aiming: {
    // Closer camera straight ahead of the Goblet during fold and throw.
    bedGain: 0.8,
    rumbleHz: 112,
    rumbleGain: 0.36,
    lapHz: 198,
    lapGain: 0.16,
    bodyHz: 320,
    bodyQ: 0.88,
    bodyGain: 0.195,
    airHz: 990,
    airQ: 1.44,
    airGain: 0.076,
    cavityGain: 0.012,
    cracklesPerSec: 5.5,
    crackleGain: 0.17,
    sizzleChance: 0.12,
  },
  burning: {
    // Roaring golden-crimson blaze while an application burns (or during practice hit pulse).
    bedGain: 1.55,
    rumbleHz: 205,
    rumbleGain: 0.62,
    lapHz: 305,
    lapGain: 0.4,
    bodyHz: 525,
    bodyQ: 0.66,
    bodyGain: 0.54,
    airHz: 1460,
    airQ: 0.86,
    airGain: 0.22,
    cavityGain: 0.003,
    cracklesPerSec: 19,
    crackleGain: 0.3,
    sizzleChance: 0.56,
  },
  receipt: {
    // Settled cobalt flame with a quiet drifting ember shower.
    bedGain: 0.46,
    rumbleHz: 76,
    rumbleGain: 0.24,
    lapHz: 152,
    lapGain: 0.08,
    bodyHz: 228,
    bodyQ: 1.08,
    bodyGain: 0.11,
    airHz: 980,
    airQ: 1.85,
    airGain: 0.052,
    cavityGain: 0.009,
    cracklesPerSec: 3.1,
    crackleGain: 0.125,
    sizzleChance: 0.06,
  },
};

/**
 * Computes gapless loop points for the decoded BGM buffer. Modern browsers honour the LAME gapless
 * header (~19.200s); decoders that leave the full 19.224s padded stream untrimmed place the start
 * after 1,105 leading samples (576 encoder + 529 decoder delay at 48 kHz ≈ 23.02 ms) with 47
 * trailing samples.
 */
export const computeLoopBounds = (
  duration: number,
  musicalDuration = BGM_MUSICAL_DURATION_S,
): { readonly loopStart: number; readonly loopEnd: number } => {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { loopStart: 0, loopEnd: 0 };
  }
  const excess = duration - musicalDuration;
  if (excess > BGM_PAD_TOLERANCE_S && excess < 0.12) {
    const loopStart = Math.min(excess, BGM_UNTRIMMED_START_S);
    return { loopStart, loopEnd: loopStart + musicalDuration };
  }
  return { loopStart: 0, loopEnd: duration };
};

export type GobletAudio = {
  /** Updates mute states; call synchronously inside user gesture handlers when unmuting. */
  readonly setMuted: (bgmMuted: boolean, sfxMuted: boolean) => void;
  /** Transitions the reactive ambient fire profile smoothly to match the 3D scene mode. */
  readonly setMode: (mode: FireMode) => void;
  /** Plays a crisp soft parchment-fling air whoosh on throw release. */
  readonly playThrow: () => void;
  /** Plays a carved-wood lip knock and tiny cobalt sparks when a throw grazes the rim. */
  readonly playRimGraze: () => void;
  /**
   * Fires the dramatic ignition boom/whoosh, ember shower, and golden-crimson fire bed surge.
   * Practice hits (`warmPulse = true`) cool back to the active mode after 0.62s; real hits hold
   * warm for up to 0.9s to bridge rim impact into the sustained `burning` stage (or cool back if
   * `burning` does not follow).
   */
  readonly playIgnite: (warmPulse: boolean) => void;
  /** Tears down listeners, timers, and closes the underlying `AudioContext`. */
  readonly dispose: () => void;
};

type AudioContextConstructor = new () => AudioContext;

const getAudioContextConstructor = (): AudioContextConstructor | undefined =>
  typeof window !== 'undefined' && typeof window.AudioContext === 'function'
    ? window.AudioContext
    : undefined;

/** iPhone, iPad or iPod, including iPadOS in desktop mode (which reports itself as a Mac). */
export const isIosDevice = (
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
): boolean =>
  /iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);

type AudioSessionLike = {
  type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
};

/**
 * Sets Safari's W3C Audio Session type (`playback` while audible so explicit "Sound on? Yes" taps
 * play on iPhone even with the physical silent switch enabled; `ambient` once muted).
 */
const setIosAudioSessionType = (type: 'playback' | 'ambient'): void => {
  if (typeof navigator === 'undefined') {
    return;
  }
  const session = (navigator as Navigator & { readonly audioSession?: AudioSessionLike })
    .audioSession;
  if (session === undefined) {
    return;
  }
  try {
    session.type = type;
  } catch {
    // Ignore read-only or unsupported audioSession implementations.
  }
};

/** Fast deterministic PRNG so pre-computed noise loops stay consistent and lightweight. */
const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/**
 * Folds an extra `fadeLength` continuation tail back onto the start of `out` so wrapping from
 * `out[out.length - 1]` to `out[0]` stays continuous sample-for-sample with zero seam jump.
 */
const foldSeamlessLoop = (raw: Float32Array, out: Float32Array, scale: number): void => {
  const len = out.length;
  const fade = Math.min(raw.length - len, Math.floor(len / 8));
  for (let i = 0; i < len; i += 1) {
    out[i] = (raw[i] ?? 0) * scale;
  }
  for (let i = 0; i < fade; i += 1) {
    const t = i / fade;
    const head = (raw[i] ?? 0) * scale;
    const tail = (raw[len + i] ?? 0) * scale;
    out[i] = tail * (1 - t) + head * t;
  }
};

const createNoiseBuffers = (ctx: AudioContext) => {
  const sr = ctx.sampleRate;
  const rng = mulberry32(0x60b1e7);
  const longFrames = Math.floor(sr * 6);
  const fadeFrames = Math.floor(sr * 0.04);
  const totalFrames = longFrames + fadeFrames;
  const shortFrames = Math.floor(sr * 2);

  const brown = ctx.createBuffer(2, longFrames, sr);
  const pink = ctx.createBuffer(2, longFrames, sr);
  const white = ctx.createBuffer(2, shortFrames, sr);
  const scratch = new Float32Array(totalFrames);

  for (let ch = 0; ch < 2; ch += 1) {
    let last = 0;
    let dcPrevIn = 0;
    let dcPrevOut = 0;
    const dcR = 0.9975;
    let bPeak = 0;
    for (let i = 0; i < totalFrames; i += 1) {
      const w = rng() * 2 - 1;
      last = (last + 0.024 * w) / 1.024;
      const hp = last - dcPrevIn + dcR * dcPrevOut;
      dcPrevIn = last;
      dcPrevOut = hp;
      scratch[i] = hp;
      const abs = Math.abs(hp);
      if (abs > bPeak) {
        bPeak = abs;
      }
    }
    foldSeamlessLoop(scratch, brown.getChannelData(ch), bPeak > 0 ? 0.85 / bPeak : 1);

    // Paul Kellet 7-stage accurate pink-noise filter (1/f spectrum, natural warmth).
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let pPeak = 0;
    for (let i = 0; i < totalFrames; i += 1) {
      const w = rng() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
      scratch[i] = sample;
      const abs = Math.abs(sample);
      if (abs > pPeak) {
        pPeak = abs;
      }
    }
    foldSeamlessLoop(scratch, pink.getChannelData(ch), pPeak > 0 ? 0.82 / pPeak : 1);

    const wOut = white.getChannelData(ch);
    for (let i = 0; i < shortFrames; i += 1) {
      wOut[i] = rng() * 2 - 1;
    }
  }

  return { brown, pink, white };
};

type FireGraph = {
  readonly ctx: AudioContext;
  readonly masterGain: GainNode;
  readonly bgmGain: GainNode;
  readonly bgmDuckGain: GainNode;
  readonly sfxGain: GainNode;
  readonly bedGain: GainNode;
  readonly rumbleFilter: BiquadFilterNode;
  readonly rumbleGain: GainNode;
  readonly lapFilter: BiquadFilterNode;
  readonly lapGain: GainNode;
  readonly bodyFilterL: BiquadFilterNode;
  readonly bodyFilterR: BiquadFilterNode;
  readonly bodyGain: GainNode;
  readonly airFilter: BiquadFilterNode;
  readonly airGain: GainNode;
  readonly cavityGain: GainNode;
  readonly oneshotBus: GainNode;
  readonly brown: AudioBuffer;
  readonly pink: AudioBuffer;
  readonly white: AudioBuffer;
};

const smoothParam = (param: AudioParam, value: number, now: number, tau: number): void => {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, tau);
};

const createPanNode = (ctx: AudioContext, pan: number): AudioNode => {
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    return panner;
  }
  return ctx.createGain();
};

const buildGraph = (ctx: AudioContext, initial: FireProfile): FireGraph => {
  const { brown, pink, white } = createNoiseBuffers(ctx);

  const masterGain = ctx.createGain();
  masterGain.gain.value = 1;

  // Gentle glue compressor prevents clipping when BGM, burning roar, and ignition coincide.
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 16;
  compressor.ratio.value = 3.5;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.18;

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  // BGM chain
  const bgmGain = ctx.createGain();
  bgmGain.gain.value = 0;
  const bgmDuckGain = ctx.createGain();
  bgmDuckGain.gain.value = 1;
  bgmGain.connect(bgmDuckGain);
  bgmDuckGain.connect(compressor);

  // SFX chain with soft high-shelf warmth so noise never sounds harsh or static-like.
  const sfxGain = ctx.createGain();
  sfxGain.gain.value = 0;
  const sfxWarmth = ctx.createBiquadFilter();
  sfxWarmth.type = 'highshelf';
  sfxWarmth.frequency.value = 4200;
  sfxWarmth.gain.value = -4.5;
  sfxGain.connect(sfxWarmth);
  sfxWarmth.connect(compressor);

  const bedGain = ctx.createGain();
  bedGain.gain.value = initial.bedGain;
  bedGain.connect(sfxGain);

  const oneshotBus = ctx.createGain();
  oneshotBus.gain.value = 0.62;
  oneshotBus.connect(sfxGain);

  const startLoop = (buffer: AudioBuffer, offset: number): AudioBufferSourceNode => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start(0, offset % buffer.duration);
    return src;
  };

  // Layer 1: deep stone-hall crucible rumble (stereo brown noise + dual slow breathing LFOs).
  const rumbleSrc = startLoop(brown, 0);
  const rumbleFilter = ctx.createBiquadFilter();
  rumbleFilter.type = 'lowpass';
  rumbleFilter.frequency.value = initial.rumbleHz;
  rumbleFilter.Q.value = 1.15;
  const rumbleMod = ctx.createGain();
  rumbleMod.gain.value = 1;
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.value = initial.rumbleGain;
  rumbleSrc.connect(rumbleFilter);
  rumbleFilter.connect(rumbleMod);
  rumbleMod.connect(rumbleGain);
  rumbleGain.connect(bedGain);

  const lfoSlow = ctx.createOscillator();
  lfoSlow.type = 'sine';
  lfoSlow.frequency.value = 0.37;
  const lfoSlowFreqAmt = ctx.createGain();
  lfoSlowFreqAmt.gain.value = 18;
  const lfoSlowGainAmt = ctx.createGain();
  lfoSlowGainAmt.gain.value = 0.14;
  lfoSlow.connect(lfoSlowFreqAmt);
  lfoSlowFreqAmt.connect(rumbleFilter.frequency);
  lfoSlow.connect(lfoSlowGainAmt);
  lfoSlowGainAmt.connect(rumbleMod.gain);
  lfoSlow.start();

  const lfoMid = ctx.createOscillator();
  lfoMid.type = 'sine';
  lfoMid.frequency.value = 0.83;
  const lfoMidFreqAmt = ctx.createGain();
  lfoMidFreqAmt.gain.value = 11;
  const lfoMidGainAmt = ctx.createGain();
  lfoMidGainAmt.gain.value = 0.09;
  lfoMid.connect(lfoMidFreqAmt);
  lfoMidFreqAmt.connect(rumbleFilter.frequency);
  lfoMid.connect(lfoMidGainAmt);
  lfoMidGainAmt.connect(rumbleMod.gain);
  lfoMid.start();

  // Layer 2: living flame-tongue lapping flutter (offset brown noise + irregular 3.6/5.9 Hz LFO).
  const lapSrc = startLoop(brown, 2.13);
  const lapFilter = ctx.createBiquadFilter();
  lapFilter.type = 'bandpass';
  lapFilter.frequency.value = initial.lapHz;
  lapFilter.Q.value = 1.25;
  const lapFlutter = ctx.createGain();
  lapFlutter.gain.value = 1;
  const lapGain = ctx.createGain();
  lapGain.gain.value = initial.lapGain;
  lapSrc.connect(lapFilter);
  lapFilter.connect(lapFlutter);
  lapFlutter.connect(lapGain);
  lapGain.connect(bedGain);

  const lfoLapA = ctx.createOscillator();
  lfoLapA.type = 'sine';
  lfoLapA.frequency.value = 3.6;
  const lfoLapAAmt = ctx.createGain();
  lfoLapAAmt.gain.value = 0.24;
  lfoLapA.connect(lfoLapAAmt);
  lfoLapAAmt.connect(lapFlutter.gain);
  lfoLapA.start();

  const lfoLapB = ctx.createOscillator();
  lfoLapB.type = 'sine';
  lfoLapB.frequency.value = 5.9;
  const lfoLapBAmt = ctx.createGain();
  lfoLapBAmt.gain.value = 0.16;
  lfoLapB.connect(lfoLapBAmt);
  lfoLapBAmt.connect(lapFlutter.gain);
  lfoLapB.start();

  // Layer 3: wide stereo roaring flame body (pink noise split L/R with slightly offset centres).
  const bodySrc = startLoop(pink, 0.71);
  const splitter = ctx.createChannelSplitter(2);
  const bodyFilterL = ctx.createBiquadFilter();
  bodyFilterL.type = 'bandpass';
  bodyFilterL.frequency.value = initial.bodyHz;
  bodyFilterL.Q.value = initial.bodyQ;
  const bodyFilterR = ctx.createBiquadFilter();
  bodyFilterR.type = 'bandpass';
  bodyFilterR.frequency.value = initial.bodyHz * 1.11;
  bodyFilterR.Q.value = initial.bodyQ;
  const merger = ctx.createChannelMerger(2);
  const bodyMod = ctx.createGain();
  bodyMod.gain.value = 1;
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = initial.bodyGain;

  bodySrc.connect(splitter);
  splitter.connect(bodyFilterL, 0);
  splitter.connect(bodyFilterR, 1);
  bodyFilterL.connect(merger, 0, 0);
  bodyFilterR.connect(merger, 0, 1);
  merger.connect(bodyMod);
  bodyMod.connect(bodyGain);
  bodyGain.connect(bedGain);

  const lfoBody = ctx.createOscillator();
  lfoBody.type = 'sine';
  lfoBody.frequency.value = 1.41;
  const lfoBodyAmt = ctx.createGain();
  lfoBodyAmt.gain.value = 32;
  const lfoBodyGainAmt = ctx.createGain();
  lfoBodyGainAmt.gain.value = 0.12;
  lfoBody.connect(lfoBodyAmt);
  lfoBodyAmt.connect(bodyFilterL.frequency);
  lfoBodyAmt.connect(bodyFilterR.frequency);
  lfoBody.connect(lfoBodyGainAmt);
  lfoBodyGainAmt.connect(bodyMod.gain);
  lfoBody.start();

  // Layer 4: upper torch air (cool ethereal cobalt whisper -> fierce crimson rush).
  const airSrc = startLoop(pink, 3.47);
  const airFilter = ctx.createBiquadFilter();
  airFilter.type = 'bandpass';
  airFilter.frequency.value = initial.airHz;
  airFilter.Q.value = initial.airQ;
  const airGain = ctx.createGain();
  airGain.gain.value = initial.airGain;
  airSrc.connect(airFilter);
  airFilter.connect(airGain);
  airGain.connect(bedGain);

  const lfoAir = ctx.createOscillator();
  lfoAir.type = 'sine';
  lfoAir.frequency.value = 2.17;
  const lfoAirAmt = ctx.createGain();
  lfoAirAmt.gain.value = 75;
  lfoAir.connect(lfoAirAmt);
  lfoAirAmt.connect(airFilter.frequency);
  lfoAir.start();

  // Layer 5: whisper-quiet wooden chalice cavity resonance on airflow (no raw sine drone).
  const cavityGain = ctx.createGain();
  cavityGain.gain.value = initial.cavityGain;
  cavityGain.connect(bedGain);
  for (const hz of [185, 277.2]) {
    const res = ctx.createBiquadFilter();
    res.type = 'bandpass';
    res.frequency.value = hz;
    res.Q.value = 9.5;
    airSrc.connect(res);
    res.connect(cavityGain);
  }

  return {
    ctx,
    masterGain,
    bgmGain,
    bgmDuckGain,
    sfxGain,
    bedGain,
    rumbleFilter,
    rumbleGain,
    lapFilter,
    lapGain,
    bodyFilterL,
    bodyFilterR,
    bodyGain,
    airFilter,
    airGain,
    cavityGain,
    oneshotBus,
    brown,
    pink,
    white,
  };
};

export const createGobletAudio = (bgmUrl: string): GobletAudio => {
  let graph: FireGraph | undefined;
  let disposed = false;
  let mode: FireMode = 'arrival';
  let bgmMuted = true;
  let sfxMuted = true;
  let warmPulseActive = false;
  let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

  let bgmBuffer: AudioBuffer | undefined;
  let bgmLoadPromise: Promise<AudioBuffer | undefined> | undefined;
  let bgmSource: AudioBufferSourceNode | undefined;
  let bgmStartedAt = 0;
  let bgmOffset = 0;
  let bgmGeneration = 0;

  let bgmStopTimer: ReturnType<typeof setTimeout> | undefined;
  let suspendTimer: ReturnType<typeof setTimeout> | undefined;
  let warmPulseTimer: ReturnType<typeof setTimeout> | undefined;
  let crackleTimer: ReturnType<typeof setTimeout> | undefined;
  let gestureResumeAttached = false;
  let waitingForGesture = false;

  const rng = mulberry32(0xf14e5f);

  const clearTimer = (timer: ReturnType<typeof setTimeout> | undefined): undefined => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    return undefined;
  };

  const activeProfile = (): FireProfile =>
    warmPulseActive ? FIRE_PROFILES.burning : FIRE_PROFILES[mode];

  const applyProfile = (profile: FireProfile, tau: number): void => {
    if (graph === undefined) {
      return;
    }
    const now = graph.ctx.currentTime;
    smoothParam(graph.bedGain.gain, profile.bedGain, now, tau);
    smoothParam(graph.rumbleFilter.frequency, profile.rumbleHz, now, tau);
    smoothParam(graph.rumbleGain.gain, profile.rumbleGain, now, tau);
    smoothParam(graph.lapFilter.frequency, profile.lapHz, now, tau);
    smoothParam(graph.lapGain.gain, profile.lapGain, now, tau);
    smoothParam(graph.bodyFilterL.frequency, profile.bodyHz, now, tau);
    smoothParam(graph.bodyFilterR.frequency, profile.bodyHz * 1.11, now, tau);
    smoothParam(graph.bodyFilterL.Q, profile.bodyQ, now, tau);
    smoothParam(graph.bodyFilterR.Q, profile.bodyQ, now, tau);
    smoothParam(graph.bodyGain.gain, profile.bodyGain, now, tau);
    smoothParam(graph.airFilter.frequency, profile.airHz, now, tau);
    smoothParam(graph.airFilter.Q, profile.airQ, now, tau);
    smoothParam(graph.airGain.gain, profile.airGain, now, tau);
    smoothParam(graph.cavityGain.gain, profile.cavityGain, now, tau);
  };

  const scheduleCrackleAt = (
    g: FireGraph,
    when: number,
    gainScale: number,
    panSpread = 0.38,
    minHz = 2200,
    maxHz = 6200,
  ): void => {
    const src = g.ctx.createBufferSource();
    src.buffer = g.white;
    const offset = rng() * Math.max(0.1, g.white.duration - 0.05);
    const dur = 0.005 + rng() * 0.015;

    const filter = g.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = minHz + rng() * (maxHz - minHz);
    filter.Q.value = 2.6 + rng() * 3.4;

    // Power-law dynamics: many delicate micro-ticks, occasional crisp loud pops.
    const amp = (0.14 + rng() ** 2.35 * 0.86) * gainScale;
    const env = g.ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(amp, when + 0.0005);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    const pan = createPanNode(g.ctx, (rng() * 2 - 1) * panSpread);
    src.connect(filter);
    filter.connect(env);
    env.connect(pan);
    pan.connect(g.oneshotBus);
    src.start(when, offset, dur + 0.004);

    // Occasional warm wood / parchment blister pop tucked softly beneath the sharp snap.
    if (rng() < 0.28) {
      const osc = g.ctx.createOscillator();
      osc.type = 'triangle';
      const startHz = 560 + rng() * 720;
      const popDur = 0.01 + rng() * 0.01;
      osc.frequency.setValueAtTime(startHz, when);
      osc.frequency.exponentialRampToValueAtTime(startHz * 0.3, when + popDur);

      const popEnv = g.ctx.createGain();
      popEnv.gain.setValueAtTime(0.0001, when);
      popEnv.gain.linearRampToValueAtTime(amp * 0.26, when + 0.0008);
      popEnv.gain.exponentialRampToValueAtTime(0.0001, when + popDur);

      osc.connect(popEnv);
      popEnv.connect(pan);
      osc.start(when);
      osc.stop(when + popDur + 0.003);
    }
  };

  const stopCrackles = (): void => {
    crackleTimer = clearTimer(crackleTimer);
  };

  const pumpCrackles = (): void => {
    crackleTimer = undefined;
    if (disposed || sfxMuted || hidden || graph === undefined) {
      return;
    }
    const g = graph;
    const profile = activeProfile();
    const windowS = 0.14;
    const now = g.ctx.currentTime;

    if (g.ctx.state === 'running') {
      const expected = profile.cracklesPerSec * windowS;
      const baseCount = Math.floor(expected);
      const count = baseCount + (rng() < expected - baseCount ? 1 : 0);
      for (let i = 0; i < count; i += 1) {
        const at = now + 0.015 + rng() * windowS;
        scheduleCrackleAt(g, at, profile.crackleGain);
        if (rng() < profile.sizzleChance) {
          const cluster = 1 + Math.floor(rng() * 3);
          for (let j = 1; j <= cluster; j += 1) {
            scheduleCrackleAt(
              g,
              at + j * (0.008 + rng() * 0.018),
              profile.crackleGain * (0.55 + rng() * 0.35),
              0.46,
              2800,
              6800,
            );
          }
        }
      }
    }

    const nextMs = Math.round(95 + rng() * 65);
    crackleTimer = setTimeout(pumpCrackles, nextMs);
  };

  const syncCrackles = (): void => {
    if (disposed || sfxMuted || hidden || graph === undefined) {
      stopCrackles();
      return;
    }
    if (crackleTimer === undefined) {
      crackleTimer = setTimeout(pumpCrackles, 40);
    }
  };

  const stopBgmSourceNow = (): void => {
    if (bgmSource === undefined) {
      return;
    }
    const src = bgmSource;
    bgmSource = undefined;
    if (graph !== undefined && bgmBuffer !== undefined) {
      const { loopStart, loopEnd } = computeLoopBounds(bgmBuffer.duration);
      const loopLen = loopEnd - loopStart;
      if (loopLen > 0) {
        const elapsed = Math.max(0, graph.ctx.currentTime - bgmStartedAt);
        bgmOffset = (bgmOffset + elapsed) % loopLen;
      }
    }
    try {
      src.stop();
      src.disconnect();
    } catch {
      // Source may already be stopped on rapid teardown.
    }
  };

  const startBgmFromBuffer = (buffer: AudioBuffer, gen: number): void => {
    if (disposed || bgmMuted || hidden || graph === undefined || gen !== bgmGeneration) {
      return;
    }
    bgmStopTimer = clearTimer(bgmStopTimer);
    if (bgmSource !== undefined) {
      smoothParam(graph.bgmGain.gain, BGM_TARGET_GAIN, graph.ctx.currentTime, UNMUTE_RAMP_S / 3);
      return;
    }
    const { loopStart, loopEnd } = computeLoopBounds(buffer.duration);
    const loopLen = Math.max(0.01, loopEnd - loopStart);
    const startOffset = loopStart + (bgmOffset % loopLen);

    const src = graph.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = loopStart;
    src.loopEnd = loopEnd;
    src.connect(graph.bgmGain);

    const now = graph.ctx.currentTime;
    graph.bgmGain.gain.cancelScheduledValues(now);
    graph.bgmGain.gain.setValueAtTime(Math.max(0, graph.bgmGain.gain.value), now);
    graph.bgmGain.gain.setTargetAtTime(BGM_TARGET_GAIN, now, UNMUTE_RAMP_S / 3);

    bgmStartedAt = now;
    bgmSource = src;
    src.start(now, startOffset);
  };

  const ensureBgmPlaying = (): void => {
    if (disposed || bgmMuted || hidden || graph === undefined) {
      return;
    }
    const gen = ++bgmGeneration;
    if (bgmBuffer !== undefined) {
      startBgmFromBuffer(bgmBuffer, gen);
      return;
    }
    if (bgmLoadPromise === undefined) {
      const ctx = graph.ctx;
      bgmLoadPromise = fetch(bgmUrl)
        .then(response => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          return response.arrayBuffer();
        })
        .then(bytes => ctx.decodeAudioData(bytes))
        .then(decoded => {
          bgmBuffer = decoded;
          return decoded;
        })
        .catch(() => {
          bgmLoadPromise = undefined;
          return undefined;
        });
    }
    void bgmLoadPromise.then(decoded => {
      if (decoded !== undefined) {
        startBgmFromBuffer(decoded, gen);
      }
    });
  };

  const fadeOutBgm = (): void => {
    bgmGeneration += 1;
    bgmStopTimer = clearTimer(bgmStopTimer);
    if (graph === undefined) {
      return;
    }
    smoothParam(graph.bgmGain.gain, 0, graph.ctx.currentTime, MUTE_RAMP_S / 3);
    if (bgmSource !== undefined) {
      bgmStopTimer = setTimeout(() => {
        bgmStopTimer = undefined;
        if (bgmMuted || hidden || disposed) {
          stopBgmSourceNow();
        }
      }, STOP_AFTER_FADE_MS);
    }
  };

  const shouldBeAudible = (): boolean => !disposed && !hidden && (!bgmMuted || !sfxMuted);

  const disarmGestureResume = (): void => {
    if (!gestureResumeAttached || typeof window === 'undefined') {
      return;
    }
    gestureResumeAttached = false;
    window.removeEventListener?.('pointerdown', onGestureResume, true);
    window.removeEventListener?.('keydown', onGestureResume, true);
  };

  const armGestureResume = (): void => {
    if (gestureResumeAttached || !shouldBeAudible() || typeof window === 'undefined') {
      return;
    }
    if (typeof window.addEventListener !== 'function') {
      return;
    }
    gestureResumeAttached = true;
    window.addEventListener('pointerdown', onGestureResume, { capture: true, passive: true });
    window.addEventListener('keydown', onGestureResume, { capture: true, passive: true });
  };

  const resumeContext = (g: FireGraph, fromGesture = false): void => {
    suspendTimer = clearTimer(suspendTimer);
    if (fromGesture) {
      waitingForGesture = false;
    }
    if (g.ctx.state === 'closed') {
      return;
    }
    // Call `resume()` unconditionally while live so a queued `suspend()` or iOS Safari's
    // `'interrupted'` state cannot strand playback silently.
    void g.ctx
      .resume()
      .then(() => {
        if (disposed || graph !== g || !shouldBeAudible()) {
          return;
        }
        if (g.ctx.state === 'running') {
          waitingForGesture = false;
          disarmGestureResume();
          syncCrackles();
          return;
        }
        waitingForGesture = true;
        armGestureResume();
      })
      .catch(() => {
        if (!disposed && graph === g && shouldBeAudible()) {
          waitingForGesture = true;
          armGestureResume();
        }
      });
  };

  function onGestureResume(): void {
    disarmGestureResume();
    if (graph !== undefined && shouldBeAudible()) {
      resumeContext(graph, true);
    }
  }

  const onContextStateChange = (): void => {
    if (graph === undefined || !shouldBeAudible()) {
      return;
    }
    if (graph.ctx.state === 'running') {
      waitingForGesture = false;
      disarmGestureResume();
      syncCrackles();
      return;
    }
    if (graph.ctx.state !== 'closed' && !waitingForGesture) {
      resumeContext(graph);
    }
  };

  const scheduleSuspendIfSilent = (): void => {
    suspendTimer = clearTimer(suspendTimer);
    if (graph === undefined || shouldBeAudible()) {
      return;
    }
    disarmGestureResume();
    waitingForGesture = false;
    suspendTimer = setTimeout(() => {
      suspendTimer = undefined;
      if (graph !== undefined && !disposed && (hidden || (bgmMuted && sfxMuted))) {
        void graph.ctx.suspend().catch(() => {});
      }
    }, SUSPEND_AFTER_FADE_MS);
  };

  const ensureGraph = (): FireGraph | undefined => {
    if (disposed) {
      return undefined;
    }
    if (graph !== undefined) {
      return graph;
    }
    const Ctor = getAudioContextConstructor();
    if (Ctor === undefined) {
      return undefined;
    }
    try {
      const ctx = new Ctor();
      ctx.addEventListener?.('statechange', onContextStateChange);
      graph = buildGraph(ctx, activeProfile());
      return graph;
    } catch {
      return undefined;
    }
  };

  const syncDuck = (ducked: boolean): void => {
    if (graph === undefined) {
      return;
    }
    const now = graph.ctx.currentTime;
    smoothParam(graph.bgmDuckGain.gain, ducked ? BGM_DUCK_GAIN : 1, now, ducked ? 0.08 : 0.36);
  };

  const playEmberSettle = (g: FireGraph): void => {
    const now = g.ctx.currentTime;
    for (let i = 0; i < 6; i += 1) {
      scheduleCrackleAt(
        g,
        now + 0.06 + i * 0.11 + rng() * 0.04,
        0.095 * (1 - i * 0.1),
        0.52,
        3000,
        6800,
      );
    }
  };

  const onVisibilityChange = (): void => {
    hidden = document.visibilityState === 'hidden';
    if (graph === undefined || disposed) {
      return;
    }
    const now = graph.ctx.currentTime;
    if (hidden) {
      smoothParam(graph.masterGain.gain, 0, now, 0.04);
      stopCrackles();
      scheduleSuspendIfSilent();
      return;
    }
    if (!bgmMuted || !sfxMuted) {
      resumeContext(graph);
      smoothParam(graph.masterGain.gain, 1, now, 0.06);
      if (!bgmMuted) {
        ensureBgmPlaying();
      }
      syncCrackles();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    setMuted: (nextBgmMuted, nextSfxMuted) => {
      if (disposed) {
        return;
      }
      bgmMuted = nextBgmMuted;
      sfxMuted = nextSfxMuted;

      if (bgmMuted && sfxMuted) {
        setIosAudioSessionType('ambient');
        if (graph !== undefined) {
          fadeOutBgm();
          smoothParam(graph.sfxGain.gain, 0, graph.ctx.currentTime, MUTE_RAMP_S / 3);
          stopCrackles();
          scheduleSuspendIfSilent();
        }
        return;
      }

      setIosAudioSessionType('playback');
      const g = ensureGraph();
      if (g === undefined) {
        return;
      }
      if (!hidden) {
        resumeContext(g, true);
        smoothParam(g.masterGain.gain, 1, g.ctx.currentTime, 0.05);
      }

      if (bgmMuted) {
        fadeOutBgm();
      } else {
        ensureBgmPlaying();
      }

      if (sfxMuted) {
        smoothParam(g.sfxGain.gain, 0, g.ctx.currentTime, MUTE_RAMP_S / 3);
        syncDuck(false);
        stopCrackles();
      } else {
        applyProfile(activeProfile(), 0.12);
        smoothParam(g.sfxGain.gain, SFX_TARGET_GAIN, g.ctx.currentTime, UNMUTE_RAMP_S / 3);
        if (mode === 'burning' || warmPulseActive) {
          syncDuck(true);
        }
        syncCrackles();
      }
    },

    setMode: nextMode => {
      const prevMode = mode;
      mode = nextMode;
      if (disposed || graph === undefined) {
        return;
      }
      if (nextMode === 'burning') {
        warmPulseTimer = clearTimer(warmPulseTimer);
        warmPulseActive = false;
        applyProfile(FIRE_PROFILES.burning, 0.16);
        if (!sfxMuted) {
          syncDuck(true);
        }
        return;
      }
      if (prevMode === 'burning' && nextMode === 'receipt') {
        warmPulseTimer = clearTimer(warmPulseTimer);
        warmPulseActive = false;
        applyProfile(FIRE_PROFILES.receipt, 0.48);
        syncDuck(false);
        if (!sfxMuted && !hidden && graph.ctx.state === 'running') {
          playEmberSettle(graph);
        }
        return;
      }
      if (prevMode === 'burning') {
        syncDuck(false);
      }
      if (!warmPulseActive) {
        const tau = nextMode === 'aiming' ? 0.22 : 0.34;
        applyProfile(FIRE_PROFILES[nextMode], tau);
      }
    },

    playThrow: () => {
      if (disposed || sfxMuted || hidden || graph === undefined || graph.ctx.state !== 'running') {
        return;
      }
      const g = graph;
      const now = g.ctx.currentTime;
      const dur = 0.17;

      const src = g.ctx.createBufferSource();
      src.buffer = g.pink;
      const offset = rng() * Math.max(0.1, g.pink.duration - dur - 0.05);

      const bp = g.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.45;
      bp.frequency.setValueAtTime(480, now);
      bp.frequency.exponentialRampToValueAtTime(1420, now + 0.065);
      bp.frequency.exponentialRampToValueAtTime(420, now + dur);

      const env = g.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.14, now + 0.032);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(bp);
      bp.connect(env);
      env.connect(g.oneshotBus);
      src.start(now, offset, dur + 0.02);

      // Tiny crisp folded-parchment snap on finger release.
      scheduleCrackleAt(g, now + 0.005, 0.075, 0.12, 1600, 3200);
    },

    playRimGraze: () => {
      if (disposed || sfxMuted || hidden || graph === undefined || graph.ctx.state !== 'running') {
        return;
      }
      const g = graph;
      const now = g.ctx.currentTime;

      // Hollow carved-wood rim knock.
      for (const spec of [
        { hz: 285, q: 6.5, amp: 0.24, dur: 0.075 },
        { hz: 690, q: 8, amp: 0.14, dur: 0.05 },
      ]) {
        const src = g.ctx.createBufferSource();
        src.buffer = g.white;
        const filter = g.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = spec.hz * (0.94 + rng() * 0.12);
        filter.Q.value = spec.q;

        const env = g.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(spec.amp, now + 0.002);
        env.gain.exponentialRampToValueAtTime(0.0001, now + spec.dur);

        src.connect(filter);
        filter.connect(env);
        env.connect(g.oneshotBus);
        src.start(now, rng() * 1.4, spec.dur + 0.01);
      }

      // Two brief cobalt sparks kicked off the lip.
      scheduleCrackleAt(g, now + 0.012, 0.15, 0.42, 3400, 6200);
      scheduleCrackleAt(g, now + 0.048, 0.11, 0.42, 3800, 6600);
    },

    playIgnite: warmPulse => {
      if (disposed || graph === undefined) {
        return;
      }
      const g = graph;

      // Drive the continuous fire bed into a golden-crimson surge synced with `gobletEngine.ts`.
      warmPulseActive = true;
      warmPulseTimer = clearTimer(warmPulseTimer);
      applyProfile(FIRE_PROFILES.burning, 0.11);
      const holdMs = warmPulse ? PRACTICE_WARM_HOLD_MS : REAL_IGNITE_HOLD_MS;
      if (!sfxMuted) {
        syncDuck(true);
      }

      warmPulseTimer = setTimeout(() => {
        warmPulseTimer = undefined;
        warmPulseActive = false;
        if (disposed || graph === undefined) {
          return;
        }
        if (mode !== 'burning') {
          applyProfile(FIRE_PROFILES[mode], 0.45);
          syncDuck(false);
        }
      }, holdMs);

      if (sfxMuted || hidden || g.ctx.state !== 'running') {
        return;
      }

      const now = g.ctx.currentTime;

      // 1. Deep crucible furnace thump.
      const sub = g.ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(118, now);
      sub.frequency.exponentialRampToValueAtTime(38, now + 0.28);
      const subEnv = g.ctx.createGain();
      subEnv.gain.setValueAtTime(0.0001, now);
      subEnv.gain.linearRampToValueAtTime(0.28, now + 0.014);
      subEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      sub.connect(subEnv);
      subEnv.connect(g.oneshotBus);
      sub.start(now);
      sub.stop(now + 0.36);

      // Low-end air displacement punch.
      const punch = g.ctx.createBufferSource();
      punch.buffer = g.brown;
      const punchLp = g.ctx.createBiquadFilter();
      punchLp.type = 'lowpass';
      punchLp.frequency.setValueAtTime(240, now);
      punchLp.frequency.exponentialRampToValueAtTime(75, now + 0.42);
      const punchEnv = g.ctx.createGain();
      punchEnv.gain.setValueAtTime(0.0001, now);
      punchEnv.gain.linearRampToValueAtTime(0.42, now + 0.03);
      punchEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
      punch.connect(punchLp);
      punchLp.connect(punchEnv);
      punchEnv.connect(g.oneshotBus);
      punch.start(now, rng() * 4.5, 0.52);

      // 2. Dual sweeping flame-ignition whooshes (warm lower roar + bright flare rush).
      const sweeps = [
        { from: 170, peak: 720, to: 260, peakAt: 0.14, dur: 0.72, q: 0.85, amp: 0.42, pan: -0.14 },
        { from: 480, peak: 1980, to: 680, peakAt: 0.11, dur: 0.56, q: 1.05, amp: 0.24, pan: 0.14 },
      ] as const;
      for (const sw of sweeps) {
        const src = g.ctx.createBufferSource();
        src.buffer = g.pink;
        const bp = g.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = sw.q;
        bp.frequency.setValueAtTime(sw.from, now);
        bp.frequency.exponentialRampToValueAtTime(sw.peak, now + sw.peakAt);
        bp.frequency.exponentialRampToValueAtTime(sw.to, now + sw.dur);

        const env = g.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(sw.amp, now + 0.055);
        env.gain.exponentialRampToValueAtTime(0.0001, now + sw.dur);

        const pan = createPanNode(g.ctx, sw.pan);
        src.connect(bp);
        bp.connect(env);
        env.connect(pan);
        pan.connect(g.oneshotBus);
        src.start(now, rng() * 4.5, sw.dur + 0.04);
      }

      // 3. Subtle magical cobalt-to-gold flare swell (filtered noise resonance, brief & warm).
      for (const hz of [369.99, 554.37]) {
        const src = g.ctx.createBufferSource();
        src.buffer = g.pink;
        const res = g.ctx.createBiquadFilter();
        res.type = 'bandpass';
        res.frequency.setValueAtTime(hz, now);
        res.frequency.exponentialRampToValueAtTime(hz * 1.12, now + 0.36);
        res.Q.value = 11;
        const env = g.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.065, now + 0.06);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
        src.connect(res);
        res.connect(env);
        env.connect(g.oneshotBus);
        src.start(now, rng() * 4.5, 0.48);
      }

      // 4. Staggered burst of golden ember crackles and sparks across the stereo field.
      for (let i = 0; i < 9; i += 1) {
        const at = now + 0.02 + i * 0.046 + rng() * 0.025;
        scheduleCrackleAt(g, at, 0.28 * (1 - i * 0.06), 0.56, 2400, 6800);
      }
    },

    dispose: () => {
      disposed = true;
      setIosAudioSessionType('ambient');
      bgmGeneration += 1;
      bgmStopTimer = clearTimer(bgmStopTimer);
      suspendTimer = clearTimer(suspendTimer);
      warmPulseTimer = clearTimer(warmPulseTimer);
      disarmGestureResume();
      stopCrackles();
      stopBgmSourceNow();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (graph !== undefined) {
        const ctx = graph.ctx;
        graph = undefined;
        ctx.removeEventListener?.('statechange', onContextStateChange);
        void ctx.close().catch(() => {});
      }
    },
  };
};

export const gobletAudio = createGobletAudio(bgmAssetUrl);

if (import.meta.hot !== undefined) {
  import.meta.hot.dispose(() => gobletAudio.dispose());
}
