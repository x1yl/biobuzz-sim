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
        m.swarmRp,
        m.pollinator1Rp,
        m.pollinator2Rp,
      ])
    );
  }
  return lines.join('\n') + '\n';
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
