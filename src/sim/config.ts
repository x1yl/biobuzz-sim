// Central configuration for the BIOBUZZ simulator.
// All physical values are SI (metres, kilograms, seconds, radians) unless a name ends in _in / Deg / Rpm.
// Robot geometry was measured from the ByteKnights V4 STEP assemblies; game rules from BIOBUZZ TU15 manual.

export const IN = 0.0254;
export const FT = 0.3048;
export const GRAVITY = 9.80665;
export const FIELD_SIZE = 144 * IN; // 3.6576 m nominal (manual 144 in)
export const HALF_FIELD = FIELD_SIZE / 2;
// Inner face of the perimeter wall in the official field CAD (CAD X/Z = +-1792.9 mm).
// Robot/ball physics and legal starts use the CAD glass/tile boundary so they line up visually.
export const FIELD_WALL_HALF = 1.7929;
// Pedro Pathing field frame (see https://pedropathing.com/docs/pathing/reference/coordinates):
// origin at the bottom-left corner, 0..141.5 in on both axes, +x right, +y up,
// heading 0 deg = +x and positive CCW (90 = +y, 180 = -x, 270 = -y).
// Internal physics stays field-centred; convert only at the Pinpoint / Pedro / ShotPredictor boundary.
export const PEDRO_FIELD_IN = 141.5;
export const PEDRO_HALF_IN = PEDRO_FIELD_IN / 2; // 70.75 in
export const WALL_HEIGHT = 12 * IN; // FTC perimeter wall ~12 in
export const TILE_SIZE = 24 * IN;

export type Alliance = 'red' | 'blue';

export interface Tunables {
  // ---------------- Robot / drivetrain (from CAD) ----------------
  robot: {
    massKg: number;
    yawInertia: number; // kg m^2
    // CAD: wheel axles at x=+-137mm, y=83/315mm, z=52mm, centre y=199mm
    wheelBaseM: number; // front-rear axle distance = 0.232 m
    trackWidthM: number; // left-right axle distance: CAD 280 mm (cadder confirmation)
    wheelRadiusM: number; // 0.052 m (104 mm mecanum)
    wheelWidthM: number; // 0.0378 m
    bodyFrontM: number; // 0.236 m ahead of rotation centre (cad y=-37)
    bodyRearM: number; // -0.198 m -> CAD/start overall length 434 mm (front 236 + rear 198)
    bodyHalfWidthM: number; // 0.1715 m -> 343 mm overall width (cadder 342..344 mm)
    bodyHeightM: number; // main frame height
    topHeightM: number; // 0.442 m start height including flower arm (cadder 442 mm)
    comForwardM: number; // centre of mass offset (forward +)
    // 4x goBILDA 5000-0002-0001 12VDC motors (6000 rpm @ 12V, 0.1442 N·m stall) with
    // 9T pinion -> 108T hub-mount gear on each wheel = 12:1 reduction -> 500 rpm free at wheel.
    freeWheelRpm: number;
    stallTorqueNm: number; // at the wheel (motor stall torque * 12:1)
    brakeTorqueNm: number; // zero-power brake friction
    rollingResistance: number;
    lateralGrip: number; // mecanum lateral force coefficient (0..1 of traction)
    rollerEfficiency: number; // mecanum strafe efficiency
    tractionCoeff: number; // tyre-tile friction coefficient
    nominalVoltage: number;
    batteryResistance: number;
  };
  // ---------------- Intake ----------------
  intake: {
    motorRpm: number; // roller free speed
    intakeTimeS: number; // time to pull one ball in
    captureFwdM: number; // intake mouth ahead of centre
    frontRollerAheadM: number; // R1 front roller centre ahead of drive centre (CAD 199 mm)
    pathWidthM: number; // 76 mm single-file opening (CAD)
    sensorAheadM: number; // colour sensor 90 mm behind front roller = 109 mm ahead of centre (CAD)
    sensorLeftM: number; // 48 mm right of centre (CAD)
    sensorHeightM: number; // 67 mm high (CAD)
    sensorThresholdMm: number; // active below this distance (GUESS 30..40 mm)
    captureHalfWidthM: number;
    captureHeightM: number;
    maxBalls: number; // rules: 4
    sensorDelayS: number; // ball travel from roller to colour sensor
    jamProbability: number; // per second while feeding hard / full
  };
  // ---------------- Shooter ----------------
  // Launch model ported from Raptoria 25068's open-source HIVE Shot Planner
  // (https://github.com/Raptoria25068/hive-shot-planner, MIT): a ball squeezed between
  // the flywheel and hood leaves at kv * (post-dip) wheel surface speed with backspin.
  shooter: {
    flywheelDiameterM: number;
    flywheelInertia: number; // kg m^2 per flywheel (rotor + wheel)
    // planner "Motor": a goBILDA 6000 rpm / REV HD Hex 6000 rpm preset, or custom raw values
    motorPreset: 'gobilda' | 'rev' | 'custom';
    motorFreeRpm: number; // per flywheel motor max rpm (custom)
    motorStallTorqueNm: number; // (custom)
    motorCount: number; // planner "motors": motors on the wheel (1-4)
    gearRatio: number; // planner "gear": wheel turns per motor turn
    maxTargetRpm: number;
    grip: number; // ball grip / speed passed to ball, GUESS 0.6..1.0 (cadder 0.8)
    driveEff: number; // legacy planner eff (kept for HIVE Shot Planner parity)
    secondWheelRatio: number; // planner topRatio: 0 = plain hood, 1 = second wheel at same speed
    compressionM: number; // ball squeeze: ~3 mm with 2 mm hood strip (cadder CAD estimate)
    wheelShare: number; // share of squeeze the flywheel tread takes (planner wheelShare)
    gripOnsetM: number; // squeeze at which slip mostly stops (planner gripOnset)
    spinDir: 'back' | 'top'; // flywheel under the ball = backspin, over = topspin
    launchAngleMinDeg: number; // lowest usable hood angle (CAD pose ~60; use 62)
    launchAngleMaxDeg: number; // highest usable hood angle (83)
    feedIntervalS: number; // minimum time between balls released when gate open
    feedDelayS: number; // gate open + transfer -> ball reaches launch wheel (cadder 0.12 GUESS)
    minLaunchRpm: number; // below this a fed ball dribbles / jams
    dragCd: number; // aerodynamic drag coefficient Cd (planner cd)
    liftCoef: number; // spin lift coefficient (planner lift; 0 = no lift)
    airDensity: number; // kg/m^3
    restitution: number; // coefficient of restitution on HIVE/CELL panels (planner cor)
    friction: number; // ball<->HIVE friction (planner mu)
    ballMassKg: number; // POLLEN 0.055 lb = 24.948 g (am-5851)
    ballRadiusM: number; // 2.8 in diameter -> 0.03556 m (CAD: 71.12 mm)
    nectarMassKg: number; // NECTAR 0.091 lb = 41.277 g (am-5852)
    nectarRadiusM: number; // 3.6 in -> 0.04572 m (CAD: 91.95 mm)
    gravityScale: number;
    exitAxleHeightM: number; // CAD exit formula: height=349 - 70.5*cos(angle) mm
    exitRadiusM: number; // CAD 70.5 mm from launch axle to exit point
    kickerRatio: number; // 2x 32 mm kicker wheels belted 1:2 to launch wheel (MATH)
    spinUpBonusTorque: number; // feed-forward torque at 12V
    sagEnabled: boolean; // planner "sag": false removes the one-ball flywheel energy dip
    recoverRateRpmPerS: number; // planner "recover": 0 = use motor physics; >0 linear rpm/s recovery
    // planner "How far off things get" (19 shots in 20 inside each ±): live launch errors
    eHoodDeg: number; // hood angle ±
    eHeadDeg: number; // aim heading ±
    eRpm: number; // flywheel speed ± rpm
    eSpdPct: number; // ball-to-ball speed ± %
    eAeroPct: number; // drag & lift uncertainty ± % (used by the planner chance estimate)
  };
  // ---------------- Turret (servo) ----------------
  turret: {
    // Servo command 0..1 maps linearly to -rangeRightDeg .. +rangeLeftDeg (servo travel).
    // Mechanical hard stops sit inside the servo range, so unclamped commands hit the stops.
    cmdMinDeg: number; // angle at setPosition(0)
    cmdMaxDeg: number; // angle at setPosition(1)
    minDeg: number; // hard stop right: -76
    maxDeg: number; // hard stop left: +174
    safeMarginDeg: number;
    slewRateDegPerS: number; // max servo speed
    stallImpactDeg: number; // how far past the stop the servo tries to push before faulting
    stallTimeToFaultS: number; // sustained push at stop before wire/servo damage
    axisFwdM: number; // turret axis in robot frame
    axisLeftM: number;
    axisHeightM: number;
    inertia: number; // turret + shooter yaw inertia (servo-limited anyway)
  };
  // ---------------- Servos (hood / gate / flower arm) ----------------
  servos: {
    hoodSlewPerS: number; // position units per second (0..1)
    gateSlewPerS: number;
    flowerSlewPerS: number;
    hoodSafeMin: number;
    hoodSafeMax: number;
  };
  gate: {
    closedPos: number;
    openPos: number;
    feedOpenThreshold: number; // gate counts as open above this position
    closedDeg: number; // CAD flat plate closed 0 deg
    openDeg: number; // CAD open 40 deg (never past this in normal use)
    stopDeg: number; // hard stop ~43 deg
  };
  flowerArm: {
    stowedPos: number; // up ~80 deg
    midPos: number; // driving/shooting ~73 deg
    scoopPos: number; // down ~0 deg
    upAngleDeg: number;
    driveAngleDeg: number;
    downAngleDeg: number;
    scoopReachM: number; // blade tip 165 mm ahead of front roller
    scoopHalfWidthM: number; // blade width 316 mm
    scoopTimePerBallS: number; // hold-down drop rate UNKNOWN; GUESS
    bladePeakHeightM: number;
    bladeDownHeightM: number;
    bladeDepthM: number;
    bladeFrontFaceDeg: number;
    robotFlowerClearanceM: number; // robot body ~39 mm from flower fully in
    sideToleranceM: number; // lateral alignment tolerance to catch the blade (GUESS 40 mm)
    bladeStickProbability: number; // GUESS chance of blade sticking on approach
    dropRollMinM: number;
    dropRollMaxM: number;
  };
  // ---------------- Sensors ----------------
  sensors: {
    // Limelight 3A (CAD Camera assembly; mounted on the turret unless cameraOnTurret is false)
    cameraOnTurret: boolean;
    cameraFwdM: number;
    cameraLeftM: number;
    cameraHeightM: number;
    cameraPitchDeg: number; // up positive
    llFovHdeg: number;
    llFovVdeg: number;
    llMaxRangeM: number;
    llLatencyS: number;
    llBearingNoiseDeg: number;
    llDistNoiseM: number;
    llTargetSmoothing: number; // 0 = raw, higher = internal average
    llDropoutRatePerS: number; // realistic mode: expected target-dropout events per second
    llDropoutS: number; // realistic mode: duration of each dropout
    llMisreadRatePerS: number; // realistic mode: wrong tag-ID events per second
    llWrongCellRatePerS: number; // realistic mode: wrong-CELL detections per second
    llGlitchHoldS: number; // realistic mode: how long a misread / wrong-CELL reading persists
    llDisabled: boolean;
    // goBILDA Pinpoint V2 odometry pods (3110-0001-0002 4-Bar Pod, 32 mm wheel)
    podWheelDiameterM: number;
    podFwdOffsetM: number;
    podSideOffsetM: number;
    odomNoisePerM: number; // random walk per metre travelled
    odomSlipDuringAccel: number; // extra slip factor under high accel
    pinpointEnabled: boolean;
    // IMU in Control Hub
    imuDriftDegPerS: number;
    imuNoiseDeg: number;
  };
  // ---------------- Game ----------------
  game: {
    autoTimeS: number;
    transitionTimeS: number;
    teleopTimeS: number;
    hiveTipThreshold: number; // launched elements needed in upward CELL to tip
    hiveTipAngleDeg: number; // landing tolerance bonus
    flowerTopHeightM: number; // 21.5 in
    flowerMiddleHeightM: number; // scoring volume bottom
    nectarUnlockMinS: number; // 60 s
    countdownS: number; // pre-match countdown before AUTO (5 s matches the official audio clip)
    initialPreload: number; // 4 pollen
    redUpSide: 'aud' | 'far'; // initial raised CELL on the RED HIVE (planner "CELL that's up")
    blueUpSide: 'aud' | 'far'; // initial raised CELL on the BLUE HIVE
    redHiveLiftM: number; // planner "HIVE sits higher by" for the red HIVE
    blueHiveLiftM: number; // same for blue
    tipRule: 'weight' | 'units'; // planner TIP_GRAMS rule (187 g) or legacy weight units
    tipGrams: number; // planner TIP_GRAMS = 187 g
  };
  // ---------------- Planner configuration parity ----------------
  // Settings from the HIVE Shot Planner's "Moving while shooting", "Field" (tolerances),
  // "Match" and burst groups. They drive the planner shot-chance estimate (and burst/field
  // analysis); the live physics always uses the actual robot pose and real velocities.
  planner: {
    ballKind: 'pollen' | 'nectar' | 'both'; // planner "Ball"
    hoodMode: 'range' | 'fixed'; // planner "Hood"
    hoodLoDeg: number; // planner "Lowest angle" (°)
    hoodHiDeg: number; // planner "Highest angle" (°)
    hoodAtDeg: number; // planner fixed "Angle" (°)
    rpmMode: 'range' | 'fixed'; // planner "Flywheel"
    rpmTop: number; // planner "Top speed" (0 = 97% of motor free speed)
    rpmAt: number; // planner fixed "Speed" (rpm)
    speedInS: number; // planner "Driving speed" (in/s)
    rotDegS: number; // planner "Turning speed" (°/s, + = left)
    lead: boolean; // planner "Robot aims ahead"
    dirMode: 'hive' | 'field'; // planner "Direction from"
    dirAngleDeg: number; // planner "Direction" (°)
    eVelInS: number; // speed reading ± in/s
    eRotDegS: number; // turn reading ± °/s
    eTimeMs: number; // release time ± ms
    ePosIn: number; // robot position tolerance ± in
    eFieldIn: number; // HIVE position tolerance ± in
    burstN: number; // planner "Balls in a row" (1-4)
    burstGapS: number; // planner "Time between balls" (s)
    reloadS: number; // planner match estimate: time to pick up balls (s)
    driveSpeedInS: number; // planner match estimate: average driving speed (in/s)
    robotSizeIn: number; // planner "Robot size" (one side of square, in)
  };
  // ---------------- Failure modes / realism ----------------
  failures: {
    enforceTurretStops: boolean;
    turretStallDamage: boolean;
    shooterJam: boolean;
    intakeJam: boolean;
    overCapacity: boolean;
    brownout: boolean;
    collisionDamage: boolean;
    ballBounce: boolean;
    odometryRealistic: boolean;
    limelightRealistic: boolean;
  };
  view: {
    modelMode: 'cad' | 'box';
    cameraMode: 'broadcast' | 'follow' | 'orbit' | 'top' | 'driver';
    showDebug: boolean;
    showTrails: boolean;
    showTags: boolean;
    showLimeDebug: boolean;
  };
}

export function defaultTunables(): Tunables {
  return {
    robot: {
      massKg: 12.0, // cadder: mass UNKNOWN; 12 kg is the working GUESS (slider)
      yawInertia: 0.16,
      wheelBaseM: 0.232,
      trackWidthM: 0.280,
      wheelRadiusM: 0.052,
      wheelWidthM: 0.0378,
      bodyFrontM: 0.236,
      bodyRearM: -0.198,
      bodyHalfWidthM: 0.1715,
      bodyHeightM: 0.248,
      topHeightM: 0.442,
      comForwardM: -0.02,
      freeWheelRpm: 500, // 6000 rpm motor / 12:1 gear train
      stallTorqueNm: 1.7304, // 0.1442 N·m × 12:1
      brakeTorqueNm: 0.35,
      rollingResistance: 0.045,
      lateralGrip: 0.82,
      rollerEfficiency: 0.9,
      tractionCoeff: 1.05,
      nominalVoltage: 12.4,
      batteryResistance: 0.035,
    },
    intake: {
      motorRpm: 2000, // 5000 motor 6000 rpm / 3:1 (20T -> 60T GT2) roller speed
      intakeTimeS: 0.22,
      captureFwdM: 0.236, // body front / intake mouth
      frontRollerAheadM: 0.199, // CAD R1 front roller centre ahead of drive centre
      pathWidthM: 0.076, // 76 mm opening: pollen 71.12 mm single file, nectar 91.95 mm cannot enter
      sensorAheadM: 0.109, // 90 mm behind front roller (CAD)
      sensorLeftM: 0.048, // 48 mm right of centre (CAD)
      sensorHeightM: 0.067, // 67 mm high (CAD)
      sensorThresholdMm: 35, // GUESS 30..40 mm threshold for pollen at 14..20 mm
      captureHalfWidthM: 0.136, // CAD intake roller envelope ±136 mm
      captureHeightM: 0.16,
      maxBalls: 4,
      sensorDelayS: 0.16,
      jamProbability: 0.012,
    },
    shooter: {
      flywheelDiameterM: 0.072, // CAD: 3635-0014-0072 72 mm hogback wheel + 72 mm steel discs
      flywheelInertia: 0.00071, // CAD: 5 steel 72 mm discs (0.934 kg) + 2 hogbacks + pulleys/hubs
      motorPreset: 'gobilda', // 2x 5203-2402-0001 6000 rpm, 0.1442 N·m (1:1 Yellow Jacket)
      motorFreeRpm: 6000,
      motorStallTorqueNm: 0.1442,
      motorCount: 2, // left + right launch belts, both 40T -> 40T to the same launch shaft (1:1)
      gearRatio: 1,
      maxTargetRpm: 5820, // 97% of 6000 rpm motor free speed
      grip: 0.8, // cadder GUESS 0.6..1.0 (slider)
      driveEff: 0.8, // legacy planner eff; also gate for old planner path
      secondWheelRatio: 0, // plain hood over the flywheel (kicker is a feed wheel)
      compressionM: 0.003, // ~3 mm squeeze on 71 mm pollen with 2 mm strip
      wheelShare: 0.2,
      gripOnsetM: 0.0003, // 3 mm squeeze is well past onset (old 2 mm onset made grip collapse)
      spinDir: 'top', // CAD: topspin from wheel over ball; curves down sooner
      launchAngleMinDeg: 62, // cadder: CAD lowest pose ~60, usable range 62..83
      launchAngleMaxDeg: 83,
      feedIntervalS: 0.40,
      feedDelayS: 0.12,
      minLaunchRpm: 650,
      dragCd: 0.45,
      liftCoef: 0.10, // cadder shot math: topspin cl ~0.10 pulling down (GUESS/tune)
      airDensity: 1.2,
      restitution: 0.5,
      friction: 0.25,
      ballMassKg: 0.055 * 0.45359237, // 0.024948 kg (AndyMark am-5851, 0.055 lb)
      ballRadiusM: 0.03556,
      nectarMassKg: 0.091 * 0.45359237, // 0.041277 kg (AndyMark am-5852, 0.091 lb)
      nectarRadiusM: 0.04572,
      gravityScale: 1,
      exitAxleHeightM: 0.349, // CAD formula height=349-70.5*cos(angle) mm
      exitRadiusM: 0.0705, // CAD 70.5 mm axle-to-exit radius
      kickerRatio: 0.5, // 2x 32 mm kicker wheels belted half launch speed
      spinUpBonusTorque: 0.16,
      sagEnabled: false, // wheel slowdown/recovery UNKNOWN; false matches cadder MATH table
      recoverRateRpmPerS: 0,
      eHoodDeg: 0.5,
      eHeadDeg: 0.5,
      eRpm: 30,
      eSpdPct: 2,
      eAeroPct: 20,
    },
    turret: {
      // Axon MAX MK2 + 3221-0016-0003 1:3.2 overdrive + 64T -> 3208-0004-0001 2.75:1 turret:
      // 350° servo travel -> 350 * 3.2 / 2.75 = 407.3° turret travel. Mechanical stops (-76°..+174°)
      // sit symmetrically inside that travel (centred on the stop midpoint +49° at servo 0.5).
      cmdMinDeg: -154.6,
      cmdMaxDeg: 252.6,
      minDeg: -76,
      maxDeg: 174,
      safeMarginDeg: 4, // cadder: keep software limits 3..5 deg inside the mechanical stops
      slewRateDegPerS: 250, // loaded GUESS 200..300 deg/s (580 deg/s is MATH no-load)
      stallImpactDeg: 4,
      stallTimeToFaultS: 0.7,
      axisFwdM: -0.04045, // turret centre 40.45 mm behind drive centre (cadder CAD)
      axisLeftM: 0.0,
      axisHeightM: 0.249, // turret ring plane height (CAD)
      inertia: 0.02,
    },
    servos: {
      hoodSlewPerS: 2.5, // full usable hood range ~0.4 s no-load (cadder MATH)
      gateSlewPerS: 5.0, // 0..40 deg in ~0.12 s GUESS (servo alone 0.06 no-load)
      flowerSlewPerS: 2.93, // up -> down ~0.3 s (cadder MATH)
      hoodSafeMin: 0.02, hoodSafeMax: 0.98,
    },
    // Servo positions are UNKNOWN; closedPos/openPos are the tunable endpoint calibration.
    gate: { closedPos: 0.12, openPos: 0.72, feedOpenThreshold: 0.45, closedDeg: 0, openDeg: 40, stopDeg: 43 },
    flowerArm: {
      // One Axon MAX MK2, chain 1:1. CAD angles: up 80 deg, driving/shooting 73 deg, down 0 deg.
      // Servo values/direction are UNKNOWN; these positions are tunable guesses.
      stowedPos: 0.06,
      midPos: 0.14, // driving/shooting pose ~73 deg (out of the way but near raised)
      scoopPos: 0.94, // down ~0 deg: blade below pollen in the FLOWER opening
      upAngleDeg: 80,
      driveAngleDeg: 73,
      downAngleDeg: 0,
      scoopReachM: 0.364, // blade tip 165 mm ahead of front roller (0.199 + 0.165)
      scoopHalfWidthM: 0.158, // CAD blade width 316 mm
      scoopTimePerBallS: 0.45, // hold down: rate UNKNOWN, 0.45 s/ball acceptable GUESS
      bladePeakHeightM: 0.029, // low ramp peak above floor when down
      bladeDownHeightM: 0.014, // bottom face 14 mm above floor when down
      bladeDepthM: 0.050, // blade front-to-back 50 mm
      bladeFrontFaceDeg: 48, // CAD front ramp face
      robotFlowerClearanceM: 0.039, // robot body ~39 mm from flower when blade fully in
      sideToleranceM: 0.040, // GUESS: side tolerance ~40 mm until tested
      bladeStickProbability: 0.08, // GUESS: blade can stick occasionally; back off and re-approach
      dropRollMinM: 0.024, // pollen rolls 24..50 mm back toward intake on tile
      dropRollMaxM: 0.050,
    },
    sensors: {
      cameraOnTurret: true, // LIMELIGHT3A sits in the rotating Shooter/Turret assembly
      cameraFwdM: 0.155, // cadder: Limelight 155 mm ahead of turret centre
      cameraLeftM: 0.0,
      cameraHeightM: 0.280, // cadder: Limelight 280 mm above floor
      cameraPitchDeg: 54.0, // CAD: Limelight occurrence rotated 36 deg about lateral -> lens pitched 54 deg up
      llFovHdeg: 54.5, // Limelight 3A official field of view H:54.5° V:42°
      llFovVdeg: 42,
      llMaxRangeM: 9.0,
      llLatencyS: 0.045,
      llBearingNoiseDeg: 0.35,
      llDistNoiseM: 0.035,
      llTargetSmoothing: 0.35,
      llDropoutRatePerS: 0.25,
      llDropoutS: 0.18,
      llMisreadRatePerS: 0.35,
      llWrongCellRatePerS: 0.10,
      llGlitchHoldS: 0.14,
      llDisabled: false,
      podWheelDiameterM: 0.032, // 3110-0001-0002 4-Bar Odometry Pod (32 mm wheel)
      podFwdOffsetM: 0.1395, // programmer sheet: pinpoint.setOffsets(139.5, 20.0, MM), X = forward wheel
      podSideOffsetM: 0.020, // Y = sideways wheel, 20 mm offset
      odomNoisePerM: 0.004,
      odomSlipDuringAccel: 0.35,
      pinpointEnabled: true,
      imuDriftDegPerS: 0.05,
      imuNoiseDeg: 0.15,
    },
    game: {
      autoTimeS: 30,
      transitionTimeS: 8,
      teleopTimeS: 120,
      hiveTipThreshold: 3,
      hiveTipAngleDeg: 2.5,
      flowerTopHeightM: 21.5 * IN,
      flowerMiddleHeightM: 5.43 * IN, // top of the middle ring (FLOWER scoring-volume bottom)
      nectarUnlockMinS: 60,
      countdownS: 5,
      initialPreload: 4,
      redUpSide: 'aud',
      blueUpSide: 'far',
      redHiveLiftM: 0,
      blueHiveLiftM: 0,
      tipRule: 'weight',
      tipGrams: 187,
    },
    planner: {
      ballKind: 'pollen',
      hoodMode: 'range',
      hoodLoDeg: 62,
      hoodHiDeg: 83,
      hoodAtDeg: 60,
      rpmMode: 'range',
      rpmTop: 0,
      rpmAt: 3000,
      speedInS: 0,
      rotDegS: 0,
      lead: true,
      dirMode: 'hive',
      dirAngleDeg: 90,
      eVelInS: 3,
      eRotDegS: 5,
      eTimeMs: 10,
      ePosIn: 1,
      eFieldIn: 1,
      burstN: 4,
      burstGapS: 0.25,
      reloadS: 3,
      driveSpeedInS: 45,
      robotSizeIn: 18,
    },
    failures: {
      enforceTurretStops: true,
      turretStallDamage: true,
      shooterJam: true,
      intakeJam: true,
      overCapacity: true,
      brownout: true,
      collisionDamage: false,
      ballBounce: true,
      odometryRealistic: true,
      limelightRealistic: true,
    },
    view: {
      modelMode: 'cad',
      cameraMode: 'broadcast',
      showDebug: false,
      showTrails: true,
      showTags: false,
      showLimeDebug: false,
    },
  };
}

export function cloneTunables(t: Tunables): Tunables {
  return JSON.parse(JSON.stringify(t));
}

// Turret servo position <-> angle helpers (degrees, CCW/left positive)
export function turretAngleToPos(angleDeg: number, t: Tunables): number {
  return (angleDeg - t.turret.cmdMinDeg) / (t.turret.cmdMaxDeg - t.turret.cmdMinDeg);
}
export function turretPosToAngle(pos: number, t: Tunables): number {
  return t.turret.cmdMinDeg + pos * (t.turret.cmdMaxDeg - t.turret.cmdMinDeg);
}

// Hood position <-> launch elevation angle
export function hoodPosToAngle(pos: number, t: Tunables): number {
  return t.shooter.launchAngleMinDeg + pos * (t.shooter.launchAngleMaxDeg - t.shooter.launchAngleMinDeg);
}

// Gate servo position <-> plate angle (CAD: flat plate closed 0 deg, open 40 deg, stop ~43 deg)
export function gatePosToDeg(pos: number, t: Tunables): number {
  const g = t.gate;
  const span = Math.max(1e-6, g.openPos - g.closedPos);
  return g.closedDeg + ((pos - g.closedPos) / span) * (g.openDeg - g.closedDeg);
}
export function gateDegToPos(deg: number, t: Tunables): number {
  const g = t.gate;
  return g.closedPos + ((deg - g.closedDeg) / Math.max(1e-6, g.openDeg - g.closedDeg)) * (g.openPos - g.closedPos);
}
export function gateClampPos(pos: number, t: Tunables): number {
  const g = t.gate;
  const lo = g.closedPos;
  const hi = gateDegToPos(g.stopDeg, t);
  return Math.min(Math.max(pos, Math.min(lo, hi)), Math.max(lo, hi));
}
