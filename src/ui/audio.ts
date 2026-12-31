// Small WebAudio cue synth for match sounds (countdown, buzzer, bells, unlock chime, etc.).
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private matchTimer: HTMLAudioElement | null = null;
  private matchTimerActive = false;
  enabled = true;
  volume = 0.5;

  // Official FTC BIOBUZZ match-timer recording (Nov 19 scorekeeper update).
  // Source timing: 0.8 s = match/AUTO start, 30.8 s = AUTO end + transition cues,
  // 38.85 s = TELEOP start, 98.95 s = 1:00 remaining, 138.95 s = 0:20 remaining,
  // 159.0 s = end-of-match buzzer + post-match audio.
  private ensureMatchTimer(): HTMLAudioElement | null {
    if (!this.enabled) return null;
    if (!this.matchTimer) {
      try {
        const a = new Audio('./audio/biobuzz-match-timer.mp3');
        a.preload = 'auto';
        a.volume = this.volume;
        this.matchTimer = a;
      } catch {
        return null;
      }
    }
    return this.matchTimer;
  }

  private playMatchTimerAt(sourceTimeS: number): boolean {
    const a = this.ensureMatchTimer();
    if (!a) return false;
    try {
      if (Math.abs(a.currentTime - sourceTimeS) > 0.35 || a.paused) {
        a.currentTime = sourceTimeS;
      }
      a.volume = this.volume;
      this.matchTimerActive = true;
      const p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // If the browser blocks playback, fall back to synthesized cues next time.
          this.matchTimerActive = false;
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      if (this.matchTimer) this.matchTimer.pause();
      return;
    }
    this.ensure();
    this.ensureMatchTimer();
    if (this.matchTimerActive && this.matchTimer && this.matchTimer.paused && !this.matchTimer.ended) {
      void this.matchTimer.play().catch(() => undefined);
    }
  }

  setPaused(paused: boolean): void {
    const a = this.matchTimer;
    if (!a || !this.matchTimerActive) return;
    if (paused) {
      a.pause();
    } else if (this.enabled && a.paused && !a.ended) {
      void a.play().catch(() => undefined);
    }
  }

  stopMatchTimer(): void {
    this.matchTimerActive = false;
    const a = this.matchTimer;
    if (!a) return;
    a.pause();
    try {
      a.currentTime = 0;
    } catch {
      // ignore seek error before metadata loads
    }
  }

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      try {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  unlock(): void {
    this.ensure();
    this.ensureMatchTimer();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
    if (this.matchTimer) this.matchTimer.volume = v;
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.25, endFreq?: number): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.02, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  playCue(name: string, detail?: string): void {
    switch (name) {
      case 'countdown': {
        const high = detail === '1';
        this.tone(high ? 880 : 660, 0, high ? 0.28 : 0.16, 'square', 0.18);
        break;
      }
      case 'go':
        // Start the official match-timer recording at match start (source 0.8 s).
        if (this.playMatchTimerAt(0.8)) break;
        this.tone(1320, 0, 0.42, 'square', 0.2);
        this.tone(1320, 0.02, 0.42, 'triangle', 0.15);
        break;
      case 'auto-end':
        // Official track already contains the AUTO-end + 8 s transition countdown cues.
        if (this.playMatchTimerAt(30.8)) break;
        // FTC style end-of-period buzzer (fallback)
        this.tone(420, 0, 0.75, 'sawtooth', 0.22, 260);
        this.tone(310, 0.04, 0.75, 'square', 0.12);
        break;
      case 'transition-tick':
        if (this.matchTimerActive) break;
        this.tone(740, 0, 0.08, 'square', 0.12);
        break;
      case 'teleop-start': {
        if (this.playMatchTimerAt(38.85)) break;
        // two rising bells (fallback)
        this.tone(784, 0, 0.28, 'triangle', 0.22);
        this.tone(1175, 0.15, 0.55, 'triangle', 0.24);
        this.tone(1175, 0.15, 0.55, 'sine', 0.12);
        break;
      }
      case 'flower-unlock': {
        if (this.playMatchTimerAt(98.95)) break;
        this.tone(659, 0, 0.16, 'sine', 0.2);
        this.tone(784, 0.12, 0.16, 'sine', 0.2);
        this.tone(988, 0.24, 0.16, 'sine', 0.2);
        this.tone(1319, 0.36, 0.45, 'sine', 0.22);
        break;
      }
      case 'final-20': {
        if (this.playMatchTimerAt(138.95)) break;
        this.tone(1480, 0, 0.22, 'triangle', 0.2, 1560);
        this.tone(1480, 0.3, 0.22, 'triangle', 0.2, 1560);
        break;
      }
      case 'match-end':
        if (this.playMatchTimerAt(159.0)) break;
        this.tone(240, 0, 1.3, 'sawtooth', 0.25, 170);
        this.tone(180, 0.05, 1.3, 'square', 0.12, 130);
        break;
      default:
        break;
    }
  }

  playEvent(severity: string, type: string, msg: string): void {
    if (!this.enabled) return;
    if (type === 'score' && msg.includes('HIVE TIP')) {
      this.tone(523, 0, 0.12, 'triangle', 0.2);
      this.tone(784, 0.08, 0.18, 'triangle', 0.2);
      this.tone(1046, 0.17, 0.35, 'triangle', 0.18);
    } else if (type === 'score' || type === 'nectar') {
      this.tone(880, 0, 0.1, 'sine', 0.14);
      this.tone(1175, 0.08, 0.2, 'sine', 0.14);
    } else if (severity === 'error') {
      this.tone(200, 0, 0.35, 'square', 0.2, 140);
    } else if (severity === 'warn' && type === 'shooter') {
      this.tone(300, 0, 0.1, 'square', 0.1);
    } else if (type === 'shooter' && msg.startsWith('LAUNCH')) {
      this.tone(160, 0, 0.09, 'triangle', 0.12, 90);
    } else if (type === 'flower-arm') {
      this.tone(420, 0, 0.06, 'sine', 0.08);
    }
  }
}
