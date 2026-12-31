// Small WebAudio cue synth for match sounds (countdown, buzzer, bells, unlock chime, etc.).
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  enabled = true;
  volume = 0.5;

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
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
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
        this.tone(1320, 0, 0.42, 'square', 0.2);
        this.tone(1320, 0.02, 0.42, 'triangle', 0.15);
        break;
      case 'auto-end':
        // FTC style end-of-period buzzer
        this.tone(420, 0, 0.75, 'sawtooth', 0.22, 260);
        this.tone(310, 0.04, 0.75, 'square', 0.12);
        break;
      case 'transition-tick':
        this.tone(740, 0, 0.08, 'square', 0.12);
        break;
      case 'teleop-start': {
        // two rising bells
        this.tone(784, 0, 0.28, 'triangle', 0.22);
        this.tone(1175, 0.15, 0.55, 'triangle', 0.24);
        this.tone(1175, 0.15, 0.55, 'sine', 0.12);
        break;
      }
      case 'flower-unlock': {
        this.tone(659, 0, 0.16, 'sine', 0.2);
        this.tone(784, 0.12, 0.16, 'sine', 0.2);
        this.tone(988, 0.24, 0.16, 'sine', 0.2);
        this.tone(1319, 0.36, 0.45, 'sine', 0.22);
        break;
      }
      case 'final-20': {
        this.tone(1480, 0, 0.22, 'triangle', 0.2, 1560);
        this.tone(1480, 0.3, 0.22, 'triangle', 0.2, 1560);
        break;
      }
      case 'match-end':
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
