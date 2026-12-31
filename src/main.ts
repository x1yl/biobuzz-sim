import './style.css';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { defaultTunables } from './sim/config';
import { DriverStation, SourceFile } from './runtime/ftc/runtime';
import { DEFAULT_SOURCES } from './runtime/ftc/samples';
import { SimView } from './render/view';
import { InputManager } from './ui/input';
import { AudioManager } from './ui/audio';
import { App } from './ui/app';

const STORAGE_KEY = 'biobuzz-sim-sources-v5';
const FIXED_DT = 1 / 60;

function loadSources(): SourceFile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((f) => f && typeof f.id === 'string' && typeof f.name === 'string' && typeof f.source === 'string')) {
        // always guarantee core samples exist by id if missing
        const list: SourceFile[] = parsed.map((f) => ({ id: f.id, name: f.name, source: f.source }));
        for (const def of DEFAULT_SOURCES) {
          if (def.id === 'teleop' || def.id === 'auto' || def.id === 'autoblue') {
            if (!list.some((f) => f.id === def.id)) list.unshift({ ...def });
          }
        }
        return list;
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_SOURCES.map((s) => ({ ...s }));
}

function setLoading(pct: number, detail: string): void {
  const bar = document.getElementById('loading-progress');
  if (bar) bar.style.width = `${Math.max(5, Math.min(100, pct))}%`;
  let det = document.querySelector('.loading-detail') as HTMLElement | null;
  if (!det) {
    det = document.createElement('div');
    det.className = 'loading-detail';
    document.querySelector('.loading-box')?.appendChild(det);
  }
  det.textContent = detail;
}

function hideLoading(): void {
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.add('done');
  window.setTimeout(() => el.remove(), 600);
}

function boot(): void {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const tunables = defaultTunables();
  const sources = loadSources();
  const ds = new DriverStation(tunables);
  ds.setSources(sources);
  ds.resetMatch({ alliance: 'red', startIndex: 0 });

  const view = new SimView(canvas, tunables, ds.world);
  const input = new InputManager();
  const audio = new AudioManager();
  const app = new App(ds, view, input, audio);
  (window as any).__sim = { ds, view, input, audio, app, tunables };

  // Load CAD meshes (GLB built offline by tools/build_cad.py). Fall back to box model if missing.
  setLoading(18, 'Loading CAD assemblies…');
  const loader = new GLTFLoader();
  const loadOne = (url: string) =>
    loader.loadAsync(url).then((g) => g.scene).catch((err) => {
      console.warn('CAD load failed:', url, err);
      return null;
    });
  Promise.all([
    loadOne('./models/robot_static.glb'),
    loadOne('./models/robot_wheels.glb'),
    loadOne('./models/robot_turret.glb'),
    loadOne('./models/robot_arm.glb'),
    loadOne('./models/robot_hood.glb'),
    loadOne('./models/field_core.glb'),
    loadOne('./models/flower.glb'),
    loadOne('./models/hive_red.glb'),
    loadOne('./models/hive_blue.glb'),
    loadOne('./models/pollen.glb'),
    loadOne('./models/nectar_red.glb'),
    loadOne('./models/nectar_blue.glb'),
  ]).then(([staticScene, wheelsScene, turretScene, armScene, hoodScene, fieldCore, flower, hiveRed, hiveBlue, ballPollen, ballNectarRed, ballNectarBlue]) => {
    setLoading(80, 'Preparing field…');
    if (fieldCore || flower || hiveRed || hiveBlue) {
      view.setFieldCadAssets({
        core: fieldCore,
        flower,
        hives: { red: hiveRed, blue: hiveBlue },
      });
    }
    if (ballPollen || ballNectarRed || ballNectarBlue) {
      view.setBallAssets({ pollen: ballPollen, nectarRed: ballNectarRed, nectarBlue: ballNectarBlue });
    }
    const any = !!(staticScene || wheelsScene || turretScene);
    if (any) {
      view.setCadAssets({ staticScene, wheelsScene, turretScene, armScene, hoodScene, full: true });
    } else {
      tunables.view.modelMode = 'box';
      app.syncFlagsPublic();
    }
    setLoading(100, 'Ready');
    window.setTimeout(hideLoading, 250);
  });

  // also hide loader after a safety timeout even if something stalls
  window.setTimeout(() => {
    if (document.getElementById('loading')) hideLoading();
  }, 12000);

  let last = performance.now();
  let acc = 0;
  let frame = (now: number) => {
    const elapsed = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    ds.input = input.poll();
    audio.setPaused(ds.paused);
    if (!ds.paused) acc += elapsed;
    let steps = 0;
    while (acc >= FIXED_DT && steps < 6) {
      ds.fixedStep(FIXED_DT);
      acc -= FIXED_DT;
      steps++;
    }
    if (steps === 6) acc = 0;
    for (const cue of ds.takeCues()) audio.playCue(cue.name, cue.detail);
    app.frame(elapsed * 1000);
    view.renderFrame(Math.max(0.001, elapsed), ds.world, view.flags);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
