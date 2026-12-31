// Official FTC BIOBUZZ field sounds from the GEARS match timer
// (https://www.gears.org.in/timers/ftc.html) plus small WebAudio fallback cues.
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sounds = new Map<string, HTMLAudioElement>();
  private resumeOnUnpause: HTMLAudioElement[] = [];
  private simPaused = false;
  private countdownClipStarted = false;
  enabled = true;
  volume = 0.5;

  private static readonly SOUND_FILES: Record<string, string> = {
    countdown: 'countdown.mp3',        // "This match begins in 3, 2, 1, GO"
    charge: 'charge.mp3',              // Cavalry Charge at AUTO start
    autoEnd: 'endauto.mp3',            // Buzzer x3 at AUTO end
    pickUp: 'controllers.mp3',         // "Drivers, pick up your controllers"
    countdown321: '3-2-1.mp3',         // transition 3-2-1
    teleopStart: 'firebell.mp3',       // 3 bells at TELEOP start
    chime: 'windchimes.mp3',           // FLOWER ownership unlocked at 1:00
    final20: 'whistle.mp3',            // final 20 seconds
    matchEnd: 'endmatch.mp3',          // 3-second end buzzer
    abort: 'foghorn.mp3',              // match stopped/aborted
  };

  private ensureMatchSounds(): void {
    if (!this.enabled || this.sounds.size > 0) return;
    for (const [key, file] of Object.entries(AudioManager.SOUND_FILES)) {
      try {
        const el = new Audio(`./audio/sounds/${file}`);
        el.preload = 'auto';
        el.volume = this.volume;
        el.load();
        this.sounds.set(key, el);
      } catch {
        /* skip unavailable sound */
      }
    }
  }

  private playMatchSound(key: string): boolean {
    if (!this.enabled) return false;
    this.ensureMatchSounds();
    const el = this.sounds.get(key);
    if (!el) return false;
    try {
      el.volume = this.volume;
      el.currentTime = 0;
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      for (const el of this.sounds.values()) {
        if (!el.paused && !el.ended && !this.resumeOnUnpause.includes(el)) this.resumeOnUnpause.push(el);
        el.pause();
      }
      return;
    }
    this.ensure();
    this.ensureMatchSounds();
    if (this.simPaused) return;
    const resume = this.resumeOnUnpause;
    this.resumeOnUnpause = [];
    for (const el of resume) {
      if (el.paused && !el.ended) {
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      }
    }
  }

  setPaused(paused: boolean): void {
    if (paused === this.simPaused) return;
    this.simPaused = paused;
    if (paused) {
      this.resumeOnUnpause = [];
      for (const el of this.sounds.values()) {
        if (!el.paused && !el.ended) {
          this.resumeOnUnpause.push(el);
          el.pause();
        }
      }
    } else if (this.enabled) {
      const resume = this.resumeOnUnpause;
      this.resumeOnUnpause = [];
      for (const el of resume) {
        if (el.paused && !el.ended) {
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => undefined);
        }
      }
    }
  }

  stopMatchTimer(): void {
    this.countdownClipStarted = false;
    this.resumeOnUnpause = [];
    for (const el of this.sounds.values()) {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        /* ignore seek error before metadata loads */
      }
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
    this.ensureMatchSounds();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
    for (const el of this.sounds.values()) el.volume = v;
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
        const n = Number(detail ?? '0');
        if (!this.countdownClipStarted && n >= 5) {
          // Full official pre-match clip: "This match begins in 3, 2, 1, GO".
          this.countdownClipStarted = true;
          if (this.playMatchSound('countdown')) break;
        }
        if (this.countdownClipStarted) break;
        if (n > 0) {
          const high = n === 1;
          this.tone(high ? 880 : 660, 0, high ? 0.28 : 0.16, 'square', 0.18);
        }
        break;
      }
      case 'go':
        if (this.playMatchSound('charge')) break;
        this.tone(1320, 0, 0.42, 'square', 0.2);
        this.tone(1320, 0.02, 0.42, 'triangle', 0.15);
        break;
      case 'auto-end':
        // Table 9-1: buzzer x3, then transition starts with "Drivers, pick up your controllers".
        if (this.playMatchSound('autoEnd')) this.playMatchSound('pickUp');
        else {
          this.tone(420, 0, 0.75, 'sawtooth', 0.22, 260);
          this.tone(310, 0.04, 0.75, 'square', 0.12);
        }
        break;
      case 'transition-tick':
        // Transition cue at 0:03 remaining in the 8-second transition.
        if (detail === '3' && this.playMatchSound('countdown321')) break;
        break;
      case 'teleop-start':
        if (this.playMatchSound('teleopStart')) break;
        this.tone(784, 0, 0.28, 'triangle', 0.22);
        this.tone(1175, 0.15, 0.55, 'triangle', 0.24);
        this.tone(1175, 0.15, 0.55, 'sine', 0.12);
        break;
      case 'flower-unlock':
        if (this.playMatchSound('chime')) break;
        this.tone(659, 0, 0.16, 'sine', 0.2);
        this.tone(784, 0.12, 0.16, 'sine', 0.2);
        this.tone(988, 0.24, 0.16, 'sine', 0.2);
        this.tone(1319, 0.36, 0.45, 'sine', 0.22);
        break;
      case 'final-20':
        if (this.playMatchSound('final20')) break;
        this.tone(1480, 0, 0.22, 'triangle', 0.2, 1560);
        this.tone(1480, 0.3, 0.22, 'triangle', 0.2, 1560);
        break;
      case 'match-end':
        if (this.playMatchSound('matchEnd')) break;
        this.tone(240, 0, 1.3, 'sawtooth', 0.25, 170);
        this.tone(180, 0.05, 1.3, 'square', 0.12, 130);
        break;
      case 'match-abort':
        if (this.playMatchSound('abort')) break;
        this.tone(140, 0, 0.9, 'sawtooth', 0.2, 90);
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
