// Shot and match logging for calibration / tuning.
// Records are kept in memory for the browser session and exported as CSV.
import type { Alliance } from './config';
import type { BallKind } from './world';

export type ShotOutcome = 'PENDING' | 'SCORED' | 'BOUNCED_OUT' | 'WRONG_CELL' | 'MISSED';

export interface ShotRecord {
  id: number;
  /** reset/run number this shot belongs to */
  run: number;
  /** ball id in the world, used to follow the shot to its outcome */
  ballId: number;
  /** match elapsed time (or sandbox sim time) at launch, seconds */
  t: number;
  /** internal sim time at launch, used for flight time */
  launchSimT: number;
  phase: string;
  kind: BallKind;
  /** own alliance HIVE that was being aimed at */
  targetHive: Alliance;
  /** horizontal distance from muzzle to the middle of the up-facing CELL opening, m */
  distanceM: number;
  rpm: number;
  hoodDeg: number;
  /** actual exit speed after the launch error model, m/s */
  speedMps: number;
  /** departure velocity bearing minus bearing to the target opening centre, deg */
  aimErrorDeg: number;
  /** random scatter applied at launch */
  yawScatterDeg: number;
  hoodScatterDeg: number;
  rpmScatter: number;
  /** exit-speed scale error, % */
  speedScatterPct: number;
  robotSpeedMps: number;
  /** planner make-probability estimate at the launch pose (0..1), or null if unavailable */
  predictedChance: number | null;
  outcome: ShotOutcome;
  landedHive: Alliance | null;
  flightTimeS: number | null;
}

export interface MatchRecord {
  id: number;
  run: number;
  alliance: Alliance;
  start: string;
  autoPts: number;
  teleopPts: number;
  totalPts: number;
  autoLeave: boolean;
  autoPark: boolean;
  teleopPark: boolean;
  tips: number;
  fouls: number;
  foulPts: number;
  cellElements: number;
  gardenElements: number;
  flowerOwnedPts: number;
  flowerBottomPts: number;
  shots: number;
  scoredShots: number;
  accuracyPct: number;
  /** mean predicted make chance for the run, % (0 when no predicted shots) */
  avgPredictedPct: number;
  /** Brier score of predicted chance vs scored/not scored (lower is better), or null */
  brierScore: number | null;
  swarmRp: boolean;
  pollinator1Rp: boolean;
  pollinator2Rp: boolean;
}

function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map(csvCell).join(',');
}

const SHOT_HEADER = [
  'run',
  'shot',
  't_s',
  'phase',
  'ball',
  'target_hive',
  'distance_m',
  'rpm',
  'hood_deg',
  'speed_mps',
  'aim_error_deg',
  'yaw_scatter_deg',
  'hood_scatter_deg',
  'rpm_scatter',
  'speed_scatter_pct',
  'robot_speed_mps',
  'predicted_chance',
  'outcome',
  'landed_hive',
  'flight_time_s',
];

/** Round for readable CSV without losing useful precision. */
function r(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

export function shotLogToCSV(records: ShotRecord[]): string {
  const lines = [csvRow(SHOT_HEADER)];
  for (const s of records) {
    lines.push(
      csvRow([
        s.run,
        s.id,
        r(s.t, 3),
        s.phase,
        s.kind,
        s.targetHive,
        r(s.distanceM, 3),
        r(s.rpm, 1),
        r(s.hoodDeg, 2),
        r(s.speedMps, 3),
        r(s.aimErrorDeg, 3),
        r(s.yawScatterDeg, 3),
        r(s.hoodScatterDeg, 3),
        r(s.rpmScatter, 2),
        r(s.speedScatterPct, 3),
        r(s.robotSpeedMps, 3),
        s.predictedChance === null ? '' : r(s.predictedChance, 4),
        s.outcome,
        s.landedHive ?? '',
        s.flightTimeS === null ? '' : r(s.flightTimeS, 3),
      ])
    );
  }
  return lines.join('\n') + '\n';
}

const MATCH_HEADER = [
  'run',
  'match',
  'alliance',
  'start',
  'auto_pts',
  'teleop_pts',
  'total_pts',
  'auto_leave',
  'auto_park',
  'teleop_park',
  'tips',
  'fouls',
  'foul_pts_against',
  'cell_elements',
  'garden_elements',
  'flower_owned_pts',
  'flower_bottom_pts',
  'shots',
  'shots_scored',
  'shot_accuracy_pct',
  'avg_predicted_pct',
  'brier_score',
  'swarm_rp',
  'pollinator1_rp',
  'pollinator2_rp',
];

export function matchLogToCSV(records: MatchRecord[]): string {
  const lines = [csvRow(MATCH_HEADER)];
  for (const m of records) {
    lines.push(
      csvRow([
        m.run,
        m.id,
        m.alliance,
        m.start,
        m.autoPts,
        m.teleopPts,
        m.totalPts,
        m.autoLeave,
        m.autoPark,
        m.teleopPark,
        m.tips,
        m.fouls,
        m.foulPts,
        m.cellElements,
        m.gardenElements,
        m.flowerOwnedPts,
        m.flowerBottomPts,
        m.shots,
        m.scoredShots,
        r(m.accuracyPct, 1),
        r(m.avgPredictedPct, 1),
        m.brierScore === null ? '' : r(m.brierScore, 4),
        m.swarmRp,
        m.pollinator1Rp,
        m.pollinator2Rp,
      ])
    );
  }
  return lines.join('\n') + '\n';
}

export interface CalibrationBucket {
  label: string;
  n: number;
  predictedPct: number;
  actualPct: number;
}

export interface ShotCalibration {
  /** resolved shots that have a predicted chance */
  n: number;
  /** mean predicted make chance, % */
  predictedPct: number;
  /** actual make rate (SCORED / n), % */
  actualPct: number;
  /** Brier score: mean((predicted - scored)^2), lower is better */
  brier: number;
  byDistance: CalibrationBucket[];
  byRpm: CalibrationBucket[];
}

function bucketStats(label: string, rows: ShotRecord[]): CalibrationBucket {
  let sumP = 0;
  let hits = 0;
  for (const s of rows) {
    sumP += s.predictedChance ?? 0;
    if (s.outcome === 'SCORED') hits++;
  }
  const n = rows.length;
  return {
    label,
    n,
    predictedPct: n ? (sumP / n) * 100 : 0,
    actualPct: n ? (hits / n) * 100 : 0,
  };
}

/**
 * Predicted-vs-actual calibration over resolved shots that carry a prediction.
 * Pending shots are ignored; BOUNCED_OUT / MISSED / WRONG_CELL all count as a miss.
 */
export function shotCalibration(records: ShotRecord[]): ShotCalibration {
  const done = records.filter((s) => s.outcome !== 'PENDING' && s.predictedChance !== null);
  const n = done.length;
  let sumP = 0;
  let hits = 0;
  let brierSum = 0;
  for (const s of done) {
    const p = s.predictedChance ?? 0;
    const y = s.outcome === 'SCORED' ? 1 : 0;
    sumP += p;
    hits += y;
    brierSum += (p - y) * (p - y);
  }
  const distBins: Array<{ label: string; test: (s: ShotRecord) => boolean }> = [
    { label: 'Dist < 1.2 m', test: (s) => s.distanceM < 1.2 },
    { label: 'Dist 1.2–1.8 m', test: (s) => s.distanceM >= 1.2 && s.distanceM < 1.8 },
    { label: 'Dist ≥ 1.8 m', test: (s) => s.distanceM >= 1.8 },
  ];
  const rpmBins: Array<{ label: string; test: (s: ShotRecord) => boolean }> = [
    { label: 'RPM < 3000', test: (s) => s.rpm < 3000 },
    { label: 'RPM 3000–4000', test: (s) => s.rpm >= 3000 && s.rpm < 4000 },
    { label: 'RPM ≥ 4000', test: (s) => s.rpm >= 4000 },
  ];
  return {
    n,
    predictedPct: n ? (sumP / n) * 100 : 0,
    actualPct: n ? (hits / n) * 100 : 0,
    brier: n ? brierSum / n : 0,
    byDistance: distBins.map((b) => bucketStats(b.label, done.filter(b.test))).filter((b) => b.n > 0),
    byRpm: rpmBins.map((b) => bucketStats(b.label, done.filter(b.test))).filter((b) => b.n > 0),
  };
}

export function shotStats(records: ShotRecord[]): { shots: number; scored: number; bouncedOut: number; missed: number; wrongCell: number; pending: number; accuracyPct: number } {
  let scored = 0;
  let bouncedOut = 0;
  let missed = 0;
  let wrongCell = 0;
  let pending = 0;
  for (const s of records) {
    if (s.outcome === 'SCORED') scored++;
    else if (s.outcome === 'BOUNCED_OUT') bouncedOut++;
    else if (s.outcome === 'MISSED') missed++;
    else if (s.outcome === 'WRONG_CELL') wrongCell++;
    else pending++;
  }
  const shots = records.length;
  return {
    shots,
    scored,
    bouncedOut,
    missed,
    wrongCell,
    pending,
    accuracyPct: shots ? (scored / shots) * 100 : 0,
  };
}
