// Keyboard, physical gamepad (Gamepad API) and on-screen virtual controller input.
// Produces the FTC-style InputState (gamepad1/gamepad2) consumed by the OpMode hosts.
import { GamepadInput, InputState, emptyGamepad, emptyInput } from '../runtime/ftc/hosts';

type KeyMap = {
  leftStickX: number;
  leftStickY: number;
  rightStickX: number;
  rightStickY: number;
  leftTrigger: number;
  rightTrigger: number;
  buttons: Set<string>;
};

const KEY_BITS = [
  'a', 'b', 'x', 'y', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right',
  'left_bumper', 'right_bumper', 'back', 'start', 'guide', 'left_stick_button', 'right_stick_button',
] as const;
type BitName = (typeof KEY_BITS)[number];

const KEYBOARD_MAP: Record<string, { stick?: 'lx' | 'ly' | 'rx' | 'ry'; value?: number; trigger?: 'lt' | 'rt'; button?: BitName }> = {
  KeyW: { stick: 'ly', value: -1 },
  KeyS: { stick: 'ly', value: 1 },
  KeyA: { stick: 'lx', value: -1 },
  KeyD: { stick: 'lx', value: 1 },
  ArrowLeft: { stick: 'rx', value: -1 },
  ArrowRight: { stick: 'rx', value: 1 },
  ArrowUp: { button: 'dpad_up' },
  ArrowDown: { button: 'dpad_down' },
  ShiftLeft: { trigger: 'rt' },
  ShiftRight: { trigger: 'rt' },
  ControlLeft: { trigger: 'lt' },
  ControlRight: { trigger: 'lt' },
  Space: { button: 'a' },
  KeyF: { button: 'b' },
  KeyR: { button: 'x' },
  KeyG: { button: 'y' },
  KeyQ: { button: 'left_bumper' },
  KeyE: { button: 'right_bumper' },
  KeyZ: { button: 'dpad_left' },
  KeyC: { button: 'dpad_right' },
  KeyX: { trigger: 'lt' }, // alternate intake reverse (Ctrl+W would close the browser tab)
  Tab: { button: 'back' },
  Enter: { button: 'start' },
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('.cm-editor')) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export class InputManager {
  private keysDown = new Set<string>();
  private virtualButtons = new Set<BitName>();
  private virtualSticks = { lx: 0, ly: 0, rx: 0, ry: 0 };
  private virtualTriggers = { lt: 0, rt: 0 };
  private state: InputState = emptyInput();
  gamepadConnected = false;
  gamepadName = '';
  private listeners: Array<(e: KeyboardEvent) => void> = [];

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    // let the Ctrl key itself through as the left trigger, but ignore Ctrl/Alt/Meta shortcuts
    const isCtrlKey = e.code === 'ControlLeft' || e.code === 'ControlRight';
    if ((e.ctrlKey || e.metaKey || e.altKey) && !isCtrlKey) return;
    if (KEYBOARD_MAP[e.code]) {
      this.keysDown.add(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    }
    for (const l of this.listeners) l(e);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (this.keysDown.has(e.code)) {
      this.keysDown.delete(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    }
  };

  private onBlur = () => {
    this.keysDown.clear();
  };

  private onGamepadConnected = (e: Event) => {
    const ge = e as GamepadEvent;
    this.gamepadConnected = true;
    this.gamepadName = ge.gamepad?.id || 'Gamepad';
  };

  private onGamepadDisconnected = () => {
    this.gamepadConnected = false;
    this.gamepadName = '';
  };

  onKey(cb: (e: KeyboardEvent) => void): void {
    this.listeners.push(cb);
  }

  /** Bind an on-screen virtual controller button to a gamepad bit. */
  bindVirtualButton(el: HTMLElement, button: BitName): void {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.add('pressed');
      this.virtualButtons.add(button);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const up = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.remove('pressed');
      this.virtualButtons.delete(button);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', (e) => {
      if (e.buttons === 0) {
        el.classList.remove('pressed');
        this.virtualButtons.delete(button);
      }
    });
  }

  bindVirtualTrigger(el: HTMLElement, trigger: 'lt' | 'rt'): void {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.add('pressed');
      this.virtualTriggers[trigger] = 1;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const up = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.remove('pressed');
      this.virtualTriggers[trigger] = 0;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', () => {
      this.virtualTriggers[trigger] = 0;
      el.classList.remove('pressed');
    });
  }

  bindVirtualStick(el: HTMLElement, stick: 'lx' | 'ly' | 'rx' | 'ry', value: number): void {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.add('pressed');
      this.virtualSticks[stick] = value;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const up = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.remove('pressed');
      this.virtualSticks[stick] = 0;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', () => {
      this.virtualSticks[stick] = 0;
      el.classList.remove('pressed');
    });
  }

  setVirtualStick(stick: 'lx' | 'ly' | 'rx' | 'ry', value: number): void {
    this.virtualSticks[stick] = value;
  }

  poll(): InputState {
    const state = emptyInput();
    const gp = state.gamepad1;

    // ---- keyboard ----
    const kb = this.emptyKeys();
    for (const code of this.keysDown) {
      const m = KEYBOARD_MAP[code];
      if (!m) continue;
      if (m.stick && m.value !== undefined) kb[m.stick] = m.value;
      if (m.trigger) kb[m.trigger] = 1;
      if (m.button) kb.buttons.add(m.button);
    }
    // ---- virtual ----
    for (const b of this.virtualButtons) kb.buttons.add(b);
    if (this.virtualSticks.lx !== 0 && kb.lx === 0) kb.lx = this.virtualSticks.lx;
    if (this.virtualSticks.ly !== 0 && kb.ly === 0) kb.ly = this.virtualSticks.ly;
    if (this.virtualSticks.rx !== 0 && kb.rx === 0) kb.rx = this.virtualSticks.rx;
    if (this.virtualSticks.ry !== 0 && kb.ry === 0) kb.ry = this.virtualSticks.ry;
    if (this.virtualTriggers.lt > kb.lt) kb.lt = this.virtualTriggers.lt;
    if (this.virtualTriggers.rt > kb.rt) kb.rt = this.virtualTriggers.rt;

    gp.left_stick_x = kb.lx;
    gp.left_stick_y = kb.ly;
    gp.right_stick_x = kb.rx;
    gp.right_stick_y = kb.ry;
    gp.left_trigger = kb.lt;
    gp.right_trigger = kb.rt;
    for (const b of kb.buttons) (gp as unknown as Record<string, boolean>)[b] = true;

    // ---- physical gamepad ----
    let pads: Gamepad[] = [];
    try {
      pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter((p): p is Gamepad => !!p && p.connected) : [];
    } catch {
      pads = [];
    }
    if (pads.length > 0) {
      const pad = pads[0];
      this.gamepadConnected = true;
      this.gamepadName = pad.id;
      const ax = pad.axes;
      const dz = (v: number) => (Math.abs(v) < 0.08 ? 0 : v);
      gp.left_stick_x = Math.abs(dz(ax[0] ?? 0)) > Math.abs(gp.left_stick_x) ? dz(ax[0] ?? 0) : gp.left_stick_x;
      gp.left_stick_y = Math.abs(dz(ax[1] ?? 0)) > Math.abs(gp.left_stick_y) ? dz(ax[1] ?? 0) : gp.left_stick_y;
      gp.right_stick_x = Math.abs(dz(ax[2] ?? 0)) > Math.abs(gp.right_stick_x) ? dz(ax[2] ?? 0) : gp.right_stick_x;
      gp.right_stick_y = Math.abs(dz(ax[3] ?? 0)) > Math.abs(gp.right_stick_y) ? dz(ax[3] ?? 0) : gp.right_stick_y;
      const btns = pad.buttons;
      const pressed = (i: number) => !!btns[i] && (btns[i].pressed || btns[i].value > 0.5);
      if (pressed(0)) gp.a = true;
      if (pressed(1)) gp.b = true;
      if (pressed(2)) gp.x = true;
      if (pressed(3)) gp.y = true;
      if (pressed(4)) gp.left_bumper = true;
      if (pressed(5)) gp.right_bumper = true;
      if (pressed(8)) gp.back = true;
      if (pressed(9)) gp.start = true;
      if (pressed(10)) gp.left_stick_button = true;
      if (pressed(11)) gp.right_stick_button = true;
      if (pressed(12)) gp.dpad_up = true;
      if (pressed(13)) gp.dpad_down = true;
      if (pressed(14)) gp.dpad_left = true;
      if (pressed(15)) gp.dpad_right = true;
      if (pressed(16)) gp.guide = true;
      // triggers: some pads expose as buttons 6/7, others as axes 4/5
      const ltBtn = btns[6]?.value ?? 0;
      const rtBtn = btns[7]?.value ?? 0;
      const ltAxis = ax[4] ?? 0;
      const rtAxis = ax[5] ?? 0;
      const lt = Math.max(ltBtn, ltAxis, pressed(6) ? 1 : 0);
      const rt = Math.max(rtBtn, rtAxis, pressed(7) ? 1 : 0);
      if (lt > gp.left_trigger) gp.left_trigger = Math.min(1, lt);
      if (rt > gp.right_trigger) gp.right_trigger = Math.min(1, rt);
    } else {
      this.gamepadConnected = false;
    }

    this.state = state;
    return state;
  }

  getState(): InputState {
    return this.state;
  }

  private emptyKeys() {
    return {
      lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0,
      buttons: new Set<BitName>(),
    };
  }
}

/** Apply simple deadzone + clamp helper for UI displays. */
export function summarizeInput(gp: GamepadInput): string {
  const bits = KEY_BITS.filter((b) => (gp as unknown as Record<string, boolean>)[b]);
  return `${gp.left_stick_x.toFixed(1)},${gp.left_stick_y.toFixed(1)} | ${gp.right_stick_x.toFixed(1)},${gp.right_stick_y.toFixed(1)} | RT ${gp.right_trigger.toFixed(1)} LT ${gp.left_trigger.toFixed(1)}${bits.length ? ' | ' + bits.join(' ') : ''}`;
}
