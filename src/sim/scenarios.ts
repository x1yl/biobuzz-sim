// Scripted regression scenarios run against the built-in sample OpModes and default tunables.
// These are deterministic checks for the simulator itself (physics, scoring, sensors, logs and
// the sample Java OpModes), separate from the user's live editing session / match state.
import { cloneTunables, defaultTunables } from './config';
import { DriverStation } from '../runtime/ftc/runtime';
import { DEFAULT_SOURCES } from '../runtime/ftc/samples';
import { emptyInput } from '../runtime/ftc/hosts';
import { shotStats, shotLogToCSV, matchLogToCSV } from './shotLog';

export interface ScenarioResult {
  id: string;
  name: string;
  pass: boolean;
  detail: string;
  ms: number;
}

export interface ScenarioRunResult {
  pass: boolean;
  detail: string;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  run: () => ScenarioRunResult;
}

function makeDS(): DriverStation {
  const ds = new DriverStation(cloneTunables(defaultTunables()));
  ds.setSources(DEFAULT_SOURCES.map((s) => ({ ...s })));
  ds.resetMatch({ alliance: 'red', startIndex: 0 });
  const auto = ds.opmodes.find((o) => o.kind === 'auto' && o.className === 'ByteKnightsAuto');
  const teleop = ds.opmodes.find((o) => o.kind === 'teleop' && o.className === 'ByteKnightsTeleOp');
  if (auto) ds.selectedAuto = { fileId: auto.fileId, className: auto.className };
  if (teleop) {
    ds.selectedTeleop = { fileId: teleop.fileId, className: teleop.className };
    ds.selectedSandbox = { fileId: teleop.fileId, className: teleop.className };
  }
  return ds;
}

const SCENARIOS: Scenario[] = [
  {
    id: 'auto-red',
    name: 'Auto sample (Red left wall)',
    description: 'ByteKnightsAuto runs the default Red start, scores in AUTO, and logs predicted make chances.',
    run: () => {
      const ds = makeDS();
      const init = ds.initAuto();
      if (!init.ok) return { pass: false, detail: `INIT failed: ${init.error}` };
      const start = ds.startMatch();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.countdownLeft = 0; // skip pre-start countdown for test speed
      let steps = 0;
      while (ds.matchState !== 'transition' && steps < 60 * 40) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      for (let i = 0; i < 90; i++) ds.fixedStep(1 / 60); // let AUTO shots settle
      const w = ds.world;
      const snap = w.autoSnapshot;
      const shots = w.shotLog.filter((r) => r.phase === 'auto');
      const stats = shotStats(shots);
      const withPred = shots.filter((r) => r.predictedChance !== null).length;
      const csvOk = shots.length === 0 || shotLogToCSV(shots).startsWith('run,shot,t_s,phase,');
      const autoPts = snap?.auto.total ?? 0;
      const ok = !!snap && shots.length >= 4 && stats.accuracyPct >= 50 && withPred === shots.length && csvOk && autoPts >= 20;
      return {
        pass: ok,
        detail: `state=${ds.matchState} autoPts=${autoPts} shots=${stats.shots} scored=${stats.scored} accuracy=${stats.accuracyPct.toFixed(0)}% predicted=${withPred}/${shots.length}`,
      };
    },
  },
  {
    id: 'hive-tip',
    name: 'HIVE TIP flips up CELL',
    description: 'Tipping a HIVE swaps its raised CELL side after the 0.45 s pivot animation.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      const before = w.hives.red.upSide;
      w.startTip('red');
      for (let i = 0; i < 90; i++) ds.fixedStep(1 / 60);
      const after = w.hives.red.upSide;
      const up = w.hiveSolids.up.red;
      const tipped = w.hives.red.tipCount;
      const ok = before !== after && tipped === 1 && !!up && up.cell.raised;
      return { pass: ok, detail: `upSide ${before} -> ${after}; tipCount=${tipped}; raised=${up?.cell.raised}` };
    },
  },
  {
    id: 'limelight-glitches',
    name: 'Limelight realistic glitches',
    description: 'Realistic Limelight produces dropouts, tag-ID misreads and wrong-CELL detections.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      const r = w.robot;
      r.servos.flower.pos = w.t.flowerArm.midPos; // lower arm clears the camera
      r.x = -1.1;
      r.y = 0.2;
      r.heading = -0.35;
      w.t.failures.limelightRealistic = true;
      w.t.sensors.llLatencyS = 0;
      w.t.sensors.llTargetSmoothing = 0;
      w.t.sensors.llDropoutRatePerS = 2;
      w.t.sensors.llMisreadRatePerS = 3;
      w.t.sensors.llWrongCellRatePerS = 3;
      w.t.sensors.llDropoutS = 0.1;
      w.t.sensors.llGlitchHoldS = 0.1;
      let valid = 0;
      let invalid = 0;
      const tids = new Set<number>();
      const cells = new Set<string>();
      for (let i = 0; i < 600; i++) {
        (w as any).stepLimelight(1 / 60);
        const ll = w.ll;
        if (ll.tv) {
          valid++;
          tids.add(ll.tid);
          cells.add(`${ll.hiveColor}:${ll.targetKind}`);
        } else {
          invalid++;
        }
      }
      const ok = valid > 0 && invalid > 0 && tids.size >= 2 && cells.size >= 2;
      return {
        pass: ok,
        detail: `valid=${valid} invalid=${invalid} tagIds=${tids.size} cells=${[...cells].join(',') || 'none'}`,
      };
    },
  },
  {
    id: 'match-log',
    name: 'Match log + CSV export helpers',
    description: 'An accelerated match records a MatchRecord and both CSV builders emit headers/rows.',
    run: () => {
      const ds = makeDS();
      const start = ds.startMatch();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.countdownLeft = 0;
      for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
      ds.autoLeft = 0.3;
      let steps = 0;
      while (ds.matchState === 'auto' && steps < 600) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      ds.transitionLeft = 0.3;
      steps = 0;
      while (ds.matchState === 'transition' && steps < 600) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      ds.teleopLeft = 0.5;
      steps = 0;
      while (ds.matchState !== 'ended' && steps < 600) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      steps = 0;
      while (ds.world.finalScore === null && steps < 1200) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      const log = ds.world.matchLog;
      const rec = log[log.length - 1];
      const mCsv = rec ? matchLogToCSV([rec]) : '';
      const sCsv = shotLogToCSV(ds.world.shotLog);
      const ok = !!rec && mCsv.startsWith('run,match,alliance,start,') && mCsv.includes('brier_score') && sCsv.startsWith('run,shot,t_s,phase,');
      return {
        pass: ok,
        detail: rec ? `matches=${log.length} pts=${rec.totalPts} shots=${rec.shots} csv(rows)=${mCsv.trim().split('\n').length}` : 'no MatchRecord recorded',
      };
    },
  },
  {
    id: 'teleop-chance-gate',
    name: 'TeleOp shot-chance gate',
    description: 'TeleOp initializes, runs, and reports ShotChance/Feed telemetry (gate holds when prediction is low).',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      ds.sandboxLoad('pollen', 4);
      const init = ds.initSandboxOpMode();
      if (!init.ok) return { pass: false, detail: `INIT failed: ${init.error}` };
      const start = ds.startSandbox();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.input = emptyInput();
      const tap = (btn: 'a' | 'b' | 'x' | 'y' | 'left_bumper' | 'right_bumper') => {
        ds.input = emptyInput();
        (ds.input.gamepad1 as any)[btn] = true;
        ds.fixedStep(1 / 60);
        ds.input = emptyInput();
        for (let i = 0; i < 12; i++) ds.fixedStep(1 / 60);
      };
      for (let i = 0; i < 12; i++) ds.fixedStep(1 / 60);
      tap('b'); // arm to DRIVE (clears camera)
      tap('x'); // auto-aim on
      tap('y'); // shooters on
      for (let i = 0; i < 60; i++) ds.fixedStep(1 / 60);
      tap('a'); // request feed
      for (let i = 0; i < 90; i++) ds.fixedStep(1 / 60);
      const run = ds.findSandboxRun();
      const lines = ds.telemetryLines().join('\n');
      const ok = !!run && !run.error && run.status === 'running' && /ShotChance:/.test(lines) && /Feed:/.test(lines);
      return {
        pass: ok,
        detail: run ? `status=${run.status}${run.error ? ' error=' + run.error : ''} shots=${ds.world.shotLog.length} gateTelemetry=${/ShotChance:/.test(lines) && /Feed:/.test(lines)}` : 'no run',
      };
    },
  },
];

export function listScenarios(): { id: string; name: string; description: string }[] {
  return SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description }));
}

export function runAllScenarios(): ScenarioResult[] {
  const out: ScenarioResult[] = [];
  for (const sc of SCENARIOS) {
    const t0 = performance.now();
    try {
      const r = sc.run();
      out.push({ id: sc.id, name: sc.name, pass: r.pass, detail: r.detail, ms: Math.round((performance.now() - t0) * 10) / 10 });
    } catch (e: any) {
      out.push({ id: sc.id, name: sc.name, pass: false, detail: `Exception: ${e?.message ?? e}`, ms: Math.round((performance.now() - t0) * 10) / 10 });
    }
  }
  return out;
}
