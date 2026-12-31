// Scripted regression scenarios run against the built-in sample OpModes and default tunables.
// These are deterministic checks for the simulator itself (physics, scoring, sensors, logs and
// the sample Java OpModes), separate from the user's live editing session / match state.
import { cloneTunables, defaultTunables, IN } from './config';
import { DEG } from './math';
import { field } from './field';
import { shotChanceForLaunch } from './plannerChance';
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

function makeDS(alliance: 'red' | 'blue' = 'red', autoClass = 'ByteKnightsAuto', startIndex = 0): DriverStation {
  const ds = new DriverStation(cloneTunables(defaultTunables()));
  ds.setSources(DEFAULT_SOURCES.map((s) => ({ ...s })));
  ds.resetMatch({ alliance, startIndex });
  const auto = ds.opmodes.find((o) => o.kind === 'auto' && o.className === autoClass);
  const teleop = ds.opmodes.find((o) => o.kind === 'teleop' && o.className === 'ByteKnightsTeleOp');
  if (auto) ds.selectedAuto = { fileId: auto.fileId, className: auto.className };
  if (teleop) {
    ds.selectedTeleop = { fileId: teleop.fileId, className: teleop.className };
    ds.selectedSandbox = { fileId: teleop.fileId, className: teleop.className };
  }
  return ds;
}

function advanceQuickMatchToTeleop(ds: DriverStation, teleopLeft = 120): boolean {
  const start = ds.startMatch();
  if (!start.ok) return false;
  ds.countdownLeft = 0;
  for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
  ds.autoLeft = 0.15;
  let steps = 0;
  while (ds.matchState === 'auto' && steps < 600) {
    ds.fixedStep(1 / 60);
    steps++;
  }
  ds.transitionLeft = 0.15;
  steps = 0;
  while (ds.matchState === 'transition' && steps < 600) {
    ds.fixedStep(1 / 60);
    steps++;
  }
  ds.teleopLeft = teleopLeft;
  return ds.matchState === 'teleop';
}

function finishTeleopAndSettle(ds: DriverStation, teleopLeft = 0.15): boolean {
  ds.teleopLeft = teleopLeft;
  let steps = 0;
  while (ds.matchState === 'teleop' && steps < 600) {
    ds.fixedStep(1 / 60);
    steps++;
  }
  steps = 0;
  while (ds.world.finalScore === null && steps < 1800) {
    ds.fixedStep(1 / 60);
    steps++;
  }
  return ds.matchState === 'ended' && ds.world.finalScore !== null;
}

function runAutoScenario(alliance: 'red' | 'blue', autoClass: string): ScenarioRunResult {
  const ds = makeDS(alliance, autoClass, 0);
  const init = ds.initAuto();
  if (!init.ok) return { pass: false, detail: `INIT failed: ${init.error}` };
  const start = ds.startMatch();
  if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
  ds.countdownLeft = 0; // skip pre-start countdown for test speed
  const w = ds.world;
  const launchSide = new Map<number, string>();
  let seen = w.shotLog.length;
  let steps = 0;
  while (ds.matchState !== 'transition' && steps < 60 * 40) {
    ds.fixedStep(1 / 60);
    if (w.shotLog.length > seen) {
      for (let i = seen; i < w.shotLog.length; i++) {
        const rec = w.shotLog[i];
        launchSide.set(rec.id, w.hives[alliance].upSide);
      }
      seen = w.shotLog.length;
    }
    steps++;
  }
  for (let i = 0; i < 90; i++) ds.fixedStep(1 / 60); // let AUTO shots settle
  const snap = w.autoSnapshot;
  const shots = w.shotLog.filter((r) => r.phase === 'auto' && r.run === w.runIndex);
  const stats = shotStats(shots);
  const withPred = shots.filter((r) => r.predictedChance !== null).length;
  const farScored = shots.filter((r) => launchSide.get(r.id) === 'far' && r.outcome === 'SCORED').length;
  const csvOk = shots.length === 0 || shotLogToCSV(shots).startsWith('run,shot,t_s,phase,');
  const autoPts = snap?.auto.total ?? 0;
  const g407 = w.fouls.filter((f) => f.rule === 'G407').length;
  const ok = !!snap && shots.length >= 4 && stats.accuracyPct >= 50 && withPred === shots.length && csvOk && autoPts >= 20 && g407 === 0;
  return {
    pass: ok,
    detail: `state=${ds.matchState} autoPts=${autoPts} shots=${stats.shots} scored=${stats.scored} accuracy=${stats.accuracyPct.toFixed(0)}% predicted=${withPred}/${shots.length} farCellScored=${farScored} g407=${g407}`,
  };
}

const SCENARIOS: Scenario[] = [
  {
    id: 'auto-red',
    name: 'Auto sample (Red left wall)',
    description: 'ByteKnightsAuto runs the default Red start, scores near + tipped far CELL, and logs predicted make chances.',
    run: () => runAutoScenario('red', 'ByteKnightsAuto'),
  },
  {
    id: 'auto-blue',
    name: 'Auto sample (Blue right wall)',
    description: 'ByteKnightsAutoBlue runs the mirrored Blue start, scores near + tipped far CELL, and logs predicted chances.',
    run: () => runAutoScenario('blue', 'ByteKnightsAutoBlue'),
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
    id: 'moving-shot',
    name: 'Actual-state predictor (moving vs still)',
    description: 'shotChanceForLaunch rates a stationary shot high and drops the chance when robot velocity carries the ball off target.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      const t = w.t;
      const r = w.robot;
      w.teleportRobot(-55 * IN, -45 * IN, 35);
      const up = w.hiveSolids.up.red;
      const TW = 6.2 * IN;
      const tx = up.M0[0] + up.wH[0] * TW;
      const ty = up.M0[1] + up.wH[1] * TW;
      const heading = r.heading;
      const hoodDeg = 63.05;
      const hoodRad = hoodDeg * DEG;
      const dirX = Math.cos(heading);
      const dirY = Math.sin(heading);
      const muzzleF = t.turret.axisFwdM + t.shooter.exitRadiusM * Math.sin(hoodRad);
      const mx = r.x + dirX * muzzleF - dirY * t.turret.axisLeftM;
      const my = r.y + dirY * muzzleF + dirX * t.turret.axisLeftM;
      const mz = t.shooter.exitAxleHeightM - t.shooter.exitRadiusM * Math.cos(hoodRad);
      const yaw = Math.atan2(ty - my, tx - mx);
      const base = { kind: 'pollen' as const, mx, my, mz, yaw, hoodDeg, rpm: 3800, mismatch: 0, diffSign: 1, samples: 200 };
      const still = shotChanceForLaunch(t, { ...base, rvx: 0, rvy: 0 }, up);
      const moving = shotChanceForLaunch(t, { ...base, rvx: -1.2, rvy: 0.9 }, up);
      const ok = still.samples > 0 && still.chance >= 0.8 && moving.chance < 0.5;
      return { pass: ok, detail: `still=${(still.chance * 100).toFixed(0)}% moving=${(moving.chance * 100).toFixed(0)}%` };
    },
  },
  {
    id: 'g407-overcap',
    name: 'G407 over-capacity warning + major foul',
    description: 'Controlling >4 elements in a match logs a G407 verbal warning and at most one major foul.',
    run: () => {
      const ds = makeDS();
      if (!advanceQuickMatchToTeleop(ds)) return { pass: false, detail: 'did not reach TELEOP' };
      const w = ds.world;
      w.sandboxLoadMagazine('pollen', 5);
      for (let i = 0; i < 100; i++) ds.fixedStep(1 / 60);
      const warned = w.events.some((e) => e.severity === 'warn' && e.msg.includes('G407 VERBAL WARNING'));
      const g407 = w.fouls.filter((f) => f.rule === 'G407');
      const ok = warned && g407.length === 1 && g407[0].type === 'major';
      return { pass: ok, detail: `warned=${warned} G407Fouls=${g407.length}${g407[0] ? ' ' + g407[0].type : ''}` };
    },
  },
  {
    id: 'g410-early-nectar',
    name: 'G410 early NECTAR major foul',
    description: 'NECTAR entering a FLOWER with more than 60 s left logs a G410 major foul and still scores.',
    run: () => {
      const ds = makeDS();
      if (!advanceQuickMatchToTeleop(ds, 120)) return { pass: false, detail: 'did not reach TELEOP' };
      const w = ds.world;
      const flowerId = field.flowers[0].id;
      for (let i = 0; i < 3; i++) {
        const p = w.spawnFreeBall('pollen', 0, 0, 0.2);
        (w as any).ballIntoFlower(p, flowerId);
      }
      const b = w.spawnFreeBall('nectarRed', 0, 0, 0.2);
      (w as any).ballIntoFlower(b, flowerId);
      const g410 = w.fouls.filter((f) => f.rule === 'G410');
      const score = w.computeScore();
      const flower = score.flowers.find((f) => f.id === flowerId);
      const scored = b.state === 'flower' && !!flower && flower.balls >= 4;
      const ok = g410.length === 1 && g410[0].type === 'major' && scored;
      return { pass: ok, detail: `G410Fouls=${g410.length}${g410[0] ? ' ' + g410[0].type : ''} flowerState=${b.state} flowerBalls=${flower?.balls ?? 0} flowerPts=${score.teleop.flowerOwned + score.teleop.flowerBottom}` };
    },
  },
  {
    id: 'teleop-scoring-shot',
    name: 'TeleOp gate fires + scores from a shooting spot',
    description: 'Sandbox ByteKnightsTeleOp at the Red audience-side spot locks, passes the chance gate, fires and scores.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      w.teleportRobot(-55 * IN, -45 * IN, 35);
      ds.sandboxLoad('pollen', 4);
      const init = ds.initSandboxOpMode();
      if (!init.ok) return { pass: false, detail: `INIT failed: ${init.error}` };
      const start = ds.startSandbox();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.input = emptyInput();
      const tap = (btn: 'a' | 'b' | 'x' | 'y') => {
        ds.input = emptyInput();
        (ds.input.gamepad1 as any)[btn] = true;
        ds.fixedStep(1 / 60);
        ds.input = emptyInput();
        for (let i = 0; i < 12; i++) ds.fixedStep(1 / 60);
      };
      for (let i = 0; i < 12; i++) ds.fixedStep(1 / 60);
      // TeleOp now starts with auto-aim ON and the arm already in DRIVE/SHOOT pose.
      const startedReady = /AUTO-AIM/.test(ds.telemetryLines().join('\n')) && /Arm: DRIVE/.test(ds.telemetryLines().join('\n'));
      tap('y'); // flywheels on
      for (let i = 0; i < 70; i++) ds.fixedStep(1 / 60);
      tap('a'); // request feed
      for (let i = 0; i < 180; i++) ds.fixedStep(1 / 60);
      const run = ds.findSandboxRun();
      const shots = w.shotLog;
      const stats = shotStats(shots);
      const gated = shots.some((r) => r.predictedChance !== null && r.predictedChance >= 0.7);
      const ok = !!run && !run.error && startedReady && shots.length >= 1 && stats.scored >= 1 && gated;
      return {
        pass: ok,
        detail: `status=${run?.status ?? 'none'}${run?.error ? ' error=' + run.error : ''} startedAutoAim=${startedReady} shots=${stats.shots} scored=${stats.scored} gated=${gated}`,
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
      // TeleOp starts with auto-aim ON and arm DRIVE; no B/X taps needed.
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
  {
    id: 'g402-auto-midfield',
    name: 'G402 AUTO cross-midfield major foul',
    description: 'Entering the opposing half during AUTO logs one G402 major foul (20 points to opponent) and never adds to own score.',
    run: () => {
      const ds = makeDS();
      const start = ds.startMatch();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.countdownLeft = 0;
      for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
      const w = ds.world;
      w.teleportRobot(0.25, 0, 0); // +x is the Blue half; Red is not allowed here in AUTO
      for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
      const first = w.computeScore();
      const f1 = w.fouls.filter((f) => f.rule === 'G402');
      w.teleportRobot(-0.25, 0, 0);
      for (let i = 0; i < 3; i++) ds.fixedStep(1 / 60);
      w.teleportRobot(0.3, 0.1, 0);
      for (let i = 0; i < 3; i++) ds.fixedStep(1 / 60);
      const f2 = w.fouls.filter((f) => f.rule === 'G402');
      const ownTotal = first.auto.total + first.teleop.total;
      const ok =
        ds.matchState === 'auto' && f1.length === 1 && f1[0].type === 'major' && f1[0].points === 20 &&
        first.foulPointsToOpponent === 20 && first.matchTotal === ownTotal && f2.length === 1;
      return {
        pass: ok,
        detail: `state=${ds.matchState} G402fouls=${f2.length}${f1[0] ? ` ${f1[0].type} +${f1[0].points}` : ''} own=${first.matchTotal} oppFoulPts=${first.foulPointsToOpponent}`,
      };
    },
  },
  {
    id: 'sandbox-no-fouls',
    name: 'Sandbox rule warnings do not become fouls',
    description: 'Over-capacity in sandbox logs the verbal warning and a sandbox no-penalty note without adding any foul.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      w.sandboxClearMagazine();
      w.sandboxLoadMagazine('pollen', 5);
      for (let i = 0; i < 100; i++) ds.fixedStep(1 / 60);
      const warned = w.events.some((e) => e.severity === 'warn' && e.msg.includes('G407 VERBAL WARNING'));
      const noPenalty = w.events.some((e) => e.severity === 'warn' && e.msg.includes('sandbox — no penalty'));
      const score = w.computeScore();
      const ok = warned && noPenalty && w.fouls.length === 0 && score.foulPointsToOpponent === 0;
      return {
        pass: ok,
        detail: `warned=${warned} noPenaltyNote=${noPenalty} fouls=${w.fouls.length} foulPts=${score.foulPointsToOpponent}`,
      };
    },
  },
  {
    id: 'g407-boundary',
    name: 'G407 exact capacity boundary (4 legal, 5 foul)',
    description: 'Holding exactly 4 elements stays legal; adding a 5th triggers the warning and one major G407 foul.',
    run: () => {
      const ds = makeDS();
      if (!advanceQuickMatchToTeleop(ds)) return { pass: false, detail: 'did not reach TELEOP' };
      const w = ds.world;
      w.sandboxClearMagazine();
      w.sandboxLoadMagazine('pollen', 4);
      for (let i = 0; i < 100; i++) ds.fixedStep(1 / 60);
      const warn4 = w.events.some((e) => e.msg.includes('G407 VERBAL WARNING'));
      const fouls4 = w.fouls.filter((f) => f.rule === 'G407').length;
      w.sandboxClearMagazine();
      w.sandboxLoadMagazine('pollen', 5);
      for (let i = 0; i < 100; i++) ds.fixedStep(1 / 60);
      const g407 = w.fouls.filter((f) => f.rule === 'G407');
      const ok = !warn4 && fouls4 === 0 && g407.length === 1 && g407[0].type === 'major';
      return {
        pass: ok,
        detail: `at4: warn=${warn4} fouls=${fouls4}; at5: fouls=${g407.length}${g407[0] ? ' ' + g407[0].type : ''}`,
      };
    },
  },
  {
    id: 'nectar-unlock-window',
    name: 'NECTAR unlock by HIVE TIP + final 60 s window',
    description: 'NECTAR stays locked early, one entry unlocks per HIVE TIP, all remaining entries unlock in the last 60 s, and late NECTAR does not draw G410.',
    run: () => {
      const ds = makeDS();
      if (!advanceQuickMatchToTeleop(ds, 120)) return { pass: false, detail: 'did not reach TELEOP' };
      const w = ds.world;
      const locked = w.nectarAllowedReason();
      const earlyEnter = w.enterNectar();
      w.startTip('red');
      for (let i = 0; i < 30; i++) ds.fixedStep(1 / 60);
      const tipCount = w.hives.red.tipCount;
      const unlocked = w.nectarAllowedReason();
      const first = w.enterNectar();
      const secondEarly = w.enterNectar();
      ds.teleopLeft = 30;
      ds.fixedStep(1 / 60);
      const late = w.nectarAllowedReason();
      const third = w.enterNectar();
      const b = w.spawnFreeBall('nectarRed', 0, 0, 0.2);
      (w as any).ballIntoFlower(b, field.flowers[0].id);
      const g410 = w.fouls.filter((f) => f.rule === 'G410').length;
      const ok =
        !locked.ok && !earlyEnter && tipCount === 1 && unlocked.ok && first && !secondEarly &&
        late.ok && late.reason.includes('Last 60 s') && third && g410 === 0;
      return {
        pass: ok,
        detail: `locked=${!locked.ok} tip=${tipCount} first=${first} secondEarly=${secondEarly} lateOpen=${late.ok} lateReason="${late.reason}" G410=${g410}`,
      };
    },
  },
  {
    id: 'flower-ownership-bottom',
    name: 'FLOWER bottom NECTAR bonus + ownership',
    description: 'Bottom-most qualifying NECTAR earns +5 for its alliance; top-most qualifying NECTAR owns the FLOWER and 2 pts per qualifying element.',
    run: () => {
      const ds = makeDS();
      ds.enterSandbox();
      const w = ds.world;
      const fid = field.flowers[0].id;
      w.flowers[fid] = [];
      const add = (kind: 'pollen' | 'nectarRed' | 'nectarBlue') => {
        const b = w.spawnFreeBall(kind, 0, 0, 0.2);
        (w as any).ballIntoFlower(b, fid);
      };
      add('pollen');
      add('pollen');
      add('pollen');
      add('nectarRed');
      const before = w.computeScore().flowers.find((f) => f.id === fid);
      add('nectarBlue');
      const after = w.computeScore().flowers.find((f) => f.id === fid);
      const ok =
        !!before && !!after && before.owner === 'red' && before.bottomNectar === 'red' &&
        before.nectarOwn === 1 && before.nectarEnemy === 0 && before.balls >= 3 &&
        before.bottomBonus === 5 && before.ownedPoints === before.balls * 2 &&
        after.owner === 'blue' && after.bottomNectar === 'red' && after.nectarOwn === 1 &&
        after.nectarEnemy === 1 && after.ownedPoints === 0 && after.bottomBonus === 5 && after.balls >= before.balls;
      return {
        pass: ok,
        detail: before && after
          ? `redTop: owner=${before.owner} balls=${before.balls} own=${before.ownedPoints} bottom=${before.bottomBonus}; blueTop: owner=${after.owner} balls=${after.balls} own=${after.ownedPoints} bottom=${after.bottomBonus}`
          : 'flower not scored',
      };
    },
  },
  {
    id: 'leave-park-awards',
    name: 'AUTO LEAVE + PARK and TELEOP PARK awards',
    description: 'A robot clear of the wall in its LOADING ZONE earns AUTO LEAVE +3, AUTO PARK +5, and TELEOP PARK +5 with matching final record.',
    run: () => {
      const ds = makeDS();
      const start = ds.startMatch();
      if (!start.ok) return { pass: false, detail: `START failed: ${start.error}` };
      ds.countdownLeft = 0;
      for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
      const w = ds.world;
      // Red loading zone centre area, turned 90 deg so the chassis is clear of the glass.
      w.teleportRobot(-1.55, 0.895, 90);
      for (let i = 0; i < 5; i++) ds.fixedStep(1 / 60);
      const clearOfWall = !w.robot.touchingWall;
      const inZone = w.robotOverlapsRect(field.loadingZones.red);
      ds.autoLeft = 0.15;
      let steps = 0;
      while (ds.matchState === 'auto' && steps < 600) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      const snap = w.autoSnapshot;
      ds.transitionLeft = 0.15;
      steps = 0;
      while (ds.matchState === 'transition' && steps < 600) {
        ds.fixedStep(1 / 60);
        steps++;
      }
      const reachedTeleop = ds.matchState === 'teleop';
      const settled = reachedTeleop && finishTeleopAndSettle(ds, 0.15);
      const final = w.finalScore;
      const rec = w.matchLog[w.matchLog.length - 1];
      const autoOk = !!snap && snap.auto.leave === 3 && snap.auto.park === 5 && snap.auto.total === 8;
      const finalOk = !!final && !!rec && final.teleop.park === 5 &&
        rec.autoPts === final.auto.total && rec.teleopPts === final.teleop.total && rec.totalPts === final.matchTotal &&
        rec.autoLeave && rec.autoPark && rec.teleopPark;
      const ok = clearOfWall && inZone && autoOk && settled && finalOk;
      return {
        pass: ok,
        detail: `clearWall=${clearOfWall} inZone=${inZone} auto=${snap?.auto.total ?? 'none'}(leave=${snap?.auto.leave ?? '-'} park=${snap?.auto.park ?? '-'}) telePark=${final?.teleop.park ?? '-'} matchTotal=${final?.matchTotal ?? '-'} recordMatch=${finalOk}`,
      };
    },
  },
  {
    id: 'match-final-record',
    name: 'Match end settlement, foul points & MatchRecord consistency',
    description: 'Fouls add points only to the opponent, a late CELL element scores, and the final settled MatchRecord matches computeScore().',
    run: () => {
      const ds = makeDS();
      if (!advanceQuickMatchToTeleop(ds, 30)) return { pass: false, detail: 'did not reach TELEOP' };
      const w = ds.world;
      const base = w.computeScore();
      const ownBefore = base.matchTotal;
      w.addFoul('TEST-MAJOR', 'scenario major foul', 'major', 0);
      w.addFoul('TEST-MINOR', 'scenario minor foul', 'minor', 0);
      const afterFoul = w.computeScore();
      const foulOk =
        afterFoul.fouls.length === 2 && afterFoul.foulPointsToOpponent === 25 &&
        afterFoul.matchTotal === ownBefore && afterFoul.matchTotal === afterFoul.auto.total + afterFoul.teleop.total;
      const b = w.spawnFreeBall('pollen', 0, 0, 0.2);
      (w as any).ballIntoCell(b, 'red', w.hives.red.upSide);
      const afterCell = w.computeScore();
      const cellDelta = afterCell.teleop.cell - base.teleop.cell;
      const settled = finishTeleopAndSettle(ds, 0.15);
      const final = w.finalScore;
      const rec = w.matchLog[w.matchLog.length - 1];
      const recOk =
        settled && ds.matchState === 'ended' && !!final && !!rec &&
        final.matchTotal === final.auto.total + final.teleop.total &&
        rec.totalPts === final.matchTotal && rec.autoPts === final.auto.total && rec.teleopPts === final.teleop.total &&
        rec.fouls === final.fouls.length && rec.foulPts === final.foulPointsToOpponent &&
        rec.cellElements === final.cellCount && rec.gardenElements === final.gardenCount &&
        rec.fouls === 2 && rec.foulPts === 25;
      const ok = foulOk && cellDelta === 2 && recOk;
      return {
        pass: ok,
        detail: foulOk && final && rec
          ? `fouls=${rec.fouls} (+${rec.foulPts} opponent) cellDelta=+${cellDelta} final=${final.matchTotal} record=${rec.totalPts} phase=${ds.matchState}`
          : `foulOk=${foulOk} cellDelta=${cellDelta} settled=${settled} finalScore=${!!final} record=${!!rec} phase=${ds.matchState}`,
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
