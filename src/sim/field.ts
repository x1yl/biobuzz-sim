import { IN, FIELD_SIZE, HALF_FIELD, FIELD_WALL_HALF, TILE_SIZE, WALL_HEIGHT, Alliance } from './config';

// All coordinates are field-centred metres. +x = audience right, +y = away from audience, +z = up.
// Manual (mx,my) inches with origin at audience-left corner convert as: x=(mx-72)*IN, y=(my-72)*IN.

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FlowerDef {
  id: string;
  wall: 'top' | 'right' | 'bottom' | 'left';
  /** point on the inner wall surface where the flower is mounted */
  wallX: number;
  wallY: number;
  /** axis position (slightly inside the field) */
  x: number;
  y: number;
  /** inward normal (towards field centre) */
  nx: number;
  ny: number;
  radius: number;
  depth: number;
  bottomIdM: number; // bottom ring ID radius (2.79 in / 2)
  topZ: number; // top ring height above tiles
  catchRadius(b: { r: number }): number; // max centre offset that still drops through top opening
}

export interface HiveDef {
  color: Alliance;
  x: number;
  upYInitial: number; // +1 upper cell is up at match start, -1 lower cell
  tagUpFar: number[]; // april tag ids on far cell
  tagUpNear: number[]; // ids on audience-side cell
}

const r = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });
const manual = (x: number, y: number) => ({ x: (x - 72) * IN, y: (y - 72) * IN });

// FLOWER top-opening axes in field-centred metres, measured from the official field CAD
// (field-cad-step.step: Flower Assembly <1..4>, e.g. top flower axis at CAD X=-594.2 mm,
// Z=-1728.25 mm -> sim (-0.5942, +1.72825) with sim x = CAD X and sim y = -CAD Z).
function flowerCadAxis(id: 'top' | 'right' | 'bottom' | 'left'): { x: number; y: number } {
  switch (id) {
    case 'top':
      return { x: -0.5942, y: 1.72825 };
    case 'right':
      return { x: 1.72825, y: 0.5942 };
    case 'bottom':
      return { x: 0.5942, y: -1.72825 };
    case 'left':
      return { x: -1.72825, y: -0.5942 };
  }
}

export const field = {
  half: HALF_FIELD,
  size: FIELD_SIZE,
  wallHeight: WALL_HEIGHT,
  tile: TILE_SIZE,
  // ---- flowers (measured from Manual Fig 9-2 / 9-12) ----
  flowerRadius: 0.062, // cage radius
  flowerAxisInset: 0.057, // axis distance from inner wall face
  flowerTopHeightM: 21.5 * IN,
  flowerBackstopHeightM: 1.25 * IN,
  flowerBottomHeightM: 3.55 * IN, // top of retrieval opening
  flowerMiddleHeightM: 4.65 * IN, // middle ring centre (CAD ring spans ~3.8..5.4 in)
  flowerScoringBottomM: 5.43 * IN, // top of middle ring = bottom of scoring volume (CAD)
  flowerTopOpeningRadiusM: 0.0508, // 4 in diameter
  flowers: [
    { id: 'top', wall: 'top', ...flowerCadAxis('top'), nx: 0, ny: -1 },
    { id: 'right', wall: 'right', ...flowerCadAxis('right'), nx: -1, ny: 0 },
    { id: 'bottom', wall: 'bottom', ...flowerCadAxis('bottom'), nx: 0, ny: 1 },
    { id: 'left', wall: 'left', ...flowerCadAxis('left'), nx: 1, ny: 0 },
  ].map((f) => {
    const wallPoint = manual(f.wall === 'top' ? 48 : f.wall === 'bottom' ? 96 : f.wall === 'left' ? 0 : 144,
      f.wall === 'top' ? 144 : f.wall === 'bottom' ? 0 : f.wall === 'left' ? 48 : 96);
    const axis = { x: f.x, y: f.y };
    return {
      id: f.id,
      wall: f.wall,
      wallX: f.wall === 'left' ? -HALF_FIELD : f.wall === 'right' ? HALF_FIELD : wallPoint.x,
      wallY: f.wall === 'bottom' ? -HALF_FIELD : f.wall === 'top' ? HALF_FIELD : wallPoint.y,
      x: axis.x,
      y: axis.y,
      nx: f.nx,
      ny: f.ny,
      radius: 0.062,
      depth: 0.062,
      bottomIdM: 2.79 * IN * 0.5,
      topZ: 21.5 * IN,
      // 4 in diameter top opening: a sphere of radius r can only pass if its centre is
      // within (opening radius - r) of the opening axis.
      catchRadius: (b: { r: number }) => Math.max(0, 0.0508 - b.r),
    } as FlowerDef;
  }),

  // ---- zones (manual inches -> centred metres) ----
  loadingZones: {
    // CAD red tape: outer edge y 0.6072..1.1836 m (22.69 in), inner vertical tape edge
    // x -1.5012 m (11 in from the glass at -1.7929 m); LOADING ZONE includes the tape.
    red: r(-FIELD_WALL_HALF, 0.6072, -1.5012, 1.1836),
    blue: r(1.5012, -1.1836, FIELD_WALL_HALF, -0.6072),
  } as Record<Alliance, Rect>,
  gardens: {
    // 23 in x 2 in tape bands in opposite corners (measured from the field CAD gaffer tape:
    // red band x -1.7806..-1.2042 m, y -1.7806..-1.7298 m; blue mirrored in top-right)
    red: r(-1.7806, -1.7806, -1.2042, -1.7298),
    blue: r(1.2042, 1.7298, 1.7806, 1.7806),
  } as Record<Alliance, Rect>,
  allianceAreas: {
    // outside the field, for rendering only
    red: { mx0: -97, my0: 20, mx1: 0, my1: 121 },
    blue: { mx0: 144, my0: 20, mx1: 241, my1: 121 },
  },

  // ---- HIVE (manual Fig 9-8..9-11) ----
  hive: {
    centerX: 0,
    centerY: 0,
    pivotHeightM: 43.95 * IN,
    frameHalfWidthM: (49.46 * IN) / 2,
    frameHalfDepthM: (38.95 * IN) / 2,
    hiveOffsetX: (25.5 * IN) / 2, // centre-to-centre 25.5 in
    cellOffsetY: 15.44 * IN, // cell centres at y = +-15.44 in
    cellOpeningZ: 59.55 * IN, // average height of upward-facing CELL opening rim
    cellHalfWidthX: 10 * IN, // 20 in wide
    cellHalfDepthY: 6.05 * IN, // 12.1 in projected opening depth
    cellHeightM: 12.04 * IN,
    cellBoxHalfX: 10 * IN,
    cellBoxHalfY: 7 * IN,
    cellBoxHalfZ: 6.02 * IN,
    tipThresholdDefault: 3,
    initialStagedNectar: 3,
  },
  hiveDefs: [
    { color: 'red', x: -(25.5 * IN) / 2, upYInitial: -1, tagUpFar: [30, 31, 32, 33], tagUpNear: [34, 35, 36, 37] },
    { color: 'blue', x: +(25.5 * IN) / 2, upYInitial: +1, tagUpFar: [42, 43, 44, 45], tagUpNear: [38, 39, 40, 41] },
  ] as HiveDef[],

  // starting presets (centred metres, heading rad). Robots touch the wall with their rear,
  // stay on their own half, outside the LOADING ZONE and clear of FLOWERS.
  // Robot geometry: rear extent 0.181 m behind the rotation centre = exactly flush with wall.
  starts: [
    // primary (index 0) matches the autonomous default for each alliance
    { id: 'Red • Left wall mid', alliance: 'red' as Alliance, x: -FIELD_WALL_HALF + 0.181, y: 0.25, headingDeg: 0 },
    { id: 'Red • Bottom wall mid', alliance: 'red' as Alliance, x: -0.65, y: -FIELD_WALL_HALF + 0.181, headingDeg: 90 },
    { id: 'Red • Top wall mid', alliance: 'red' as Alliance, x: -0.30, y: FIELD_WALL_HALF - 0.181, headingDeg: -90 },
    { id: 'Red • Left wall upper', alliance: 'red' as Alliance, x: -FIELD_WALL_HALF + 0.181, y: 1.40, headingDeg: 0 },
    { id: 'Blue • Right wall mid', alliance: 'blue' as Alliance, x: FIELD_WALL_HALF - 0.181, y: -0.25, headingDeg: 180 },
    { id: 'Blue • Top wall mid', alliance: 'blue' as Alliance, x: 0.65, y: FIELD_WALL_HALF - 0.181, headingDeg: -90 },
    { id: 'Blue • Bottom wall mid', alliance: 'blue' as Alliance, x: 0.30, y: -FIELD_WALL_HALF + 0.181, headingDeg: 90 },
    { id: 'Blue • Right wall lower', alliance: 'blue' as Alliance, x: FIELD_WALL_HALF - 0.181, y: -1.40, headingDeg: 180 },
  ],
  // sandbox-only practice poses (not legal match starts)
  practiceStarts: [
    { id: 'Practice • left of HIVE facing it (red side)', alliance: 'red' as Alliance, x: -1.1, y: -0.95, headingDeg: 38 },
    { id: 'Practice • right of HIVE facing it (blue side)', alliance: 'blue' as Alliance, x: 1.1, y: 0.95, headingDeg: -142 },
  ],
};

/**
 * Bottom-to-top centre heights of a vertical stack of spheres resting in a FLOWER
 * (first ball rests on the tile, each next ball rests on the one below it).
 * Order matches the supplied radii array (bottom -> top).
 */
export function flowerStackHeights(radii: number[]): number[] {
  const out: number[] = [];
  let base = 0;
  for (const r of radii) {
    const c = base + r;
    out.push(c);
    base = c + r;
  }
  return out;
}

export function rectContains(r: Rect, x: number, y: number, margin = 0): boolean {
  return x >= r.x0 - margin && x <= r.x1 + margin && y >= r.y0 - margin && y <= r.y1 + margin;
}

export function rectOverlapsCircle(r: Rect, cx: number, cy: number, cr: number): boolean {
  const nx = Math.max(r.x0, Math.min(cx, r.x1));
  const ny = Math.max(r.y0, Math.min(cy, r.y1));
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy <= cr * cr;
}

/** Grid location of the 4 flower axis positions */
export const FLOWER_AXES = field.flowers.map((f) => ({ id: f.id, x: f.x, y: f.y }));

/** Static colliders for the hive frame legs: line segments (x0,y0)-(x1,y1) at floor up to top, radius */
export interface SegmentCollider {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
  /** leg radius at height h (slanted legs get thinner projection handled by caller) */
  kind: 'hive-leg';
}
export const hiveLegs: SegmentCollider[] = [];
for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    // slanted legs from base to apex (x=+-apex, y=0, z=pivot), measured from field-CAD:
    // foot-bar centre x ~= 0.603 m at the floor, apex x ~= +-25.5in/2 at the pivot.
    hiveLegs.push({
      x0: sx * 0.603,
      y0: sy * field.hive.frameHalfDepthM,
      x1: sx * field.hive.hiveOffsetX,
      y1: 0,
      r: 0.022,
      kind: 'hive-leg',
    });
  }
}

/**
 * Continuous A-frame sheet-metal feet on the floor (CAD `am-5878 Sheet Metal Foot Bar`):
 * solid bars running along the field depth at x = +-0.603 m, spanning y = +-0.4946 m.
 * Returned as a row of overlapping circles so the existing circle-vs-robot-rectangle
 * collision resolver blocks driving through the gap between the front/back legs.
 */
export function hiveFootBarPositions(): { x: number; y: number; r: number }[] {
  const out: { x: number; y: number; r: number }[] = [];
  const barX = 0.603; // CAD x 577.8..628.3 mm -> centre 603 mm, half-width 25 mm
  const barR = 0.025;
  const yHalf = 0.4946; // CAD z +-494.6 mm
  const step = 0.03;
  for (const sx of [-1, 1]) {
    for (let y = -(yHalf - barR); y <= yHalf - barR + 1e-6; y += step) {
      out.push({ x: sx * barX, y, r: barR });
    }
  }
  return out;
}

/** leg footprint at given height z from floor */
export function hiveLegPositionsAtHeight(z: number): { x: number; y: number; r: number }[] {
  const h = field.hive;
  const t = Math.max(0, Math.min(1, z / h.pivotHeightM));
  const baseX = 0.603;
  const apexX = h.hiveOffsetX;
  const x = baseX + (apexX - baseX) * t;
  const out: { x: number; y: number; r: number }[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      out.push({ x: sx * x, y: sy * h.frameHalfDepthM * (1 - t), r: 0.028 });
    }
  }
  return out;
}

export function formatInches(m: number): string {
  return (m / IN).toFixed(1) + ' in';
}

/** Legal match start presets for an alliance. */
export function startsFor(alliance: Alliance): { id: string; alliance: Alliance; x: number; y: number; headingDeg: number }[] {
  return field.starts.filter((s) => s.alliance === alliance);
}
