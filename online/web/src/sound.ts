// Synthesized wooden chess audio effects using Web Audio API (zero external assets).

const MUTE_STORAGE_KEY = 'apexchess_web_muted';

class ChessSoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;

  constructor() {
    try {
      this.muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore storage errors in private browsing
    }
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private woodThock(offsetSec: number, pitchHz: number, gainPeak: number, durationSec: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + offsetSec;

    // Warm wooden body resonance
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(48, pitchHz * 0.45), now + durationSec);

    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(gainPeak, now + 0.005);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);

    // Subtle crisp wooden click transient via filtered noise
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * 0.028));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const decay = 1 - i / bufferSize;
      data[i] = (Math.random() * 2 - 1) * decay * decay;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(pitchHz * 5.2, now);
    filter.Q.setValueAtTime(1.6, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(gainPeak * 0.65, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
  }

  public playMove(): void {
    if (this.muted) return;
    this.woodThock(0, 185, 0.24, 0.058);
  }

  public playCapture(): void {
    if (this.muted) return;
    this.woodThock(0, 240, 0.32, 0.075);
    this.woodThock(0.014, 130, 0.22, 0.065);
  }

  public playCastle(): void {
    if (this.muted) return;
    this.woodThock(0, 175, 0.24, 0.055);
    this.woodThock(0.075, 205, 0.22, 0.055);
  }

  public playCheck(): void {
    if (this.muted) return;
    this.woodThock(0, 210, 0.26, 0.065);
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + 0.02;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playGameStart(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const notes = [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    });
  }

  public playGameEnd(result: 'win' | 'loss' | 'draw'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const notes =
      result === 'win'
        ? [523.25, 659.25, 783.99]
        : result === 'draw'
          ? [440, 440]
          : [440, 349.23, 293.66];
    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    });
  }
}

export const soundEngine = new ChessSoundEngine();
