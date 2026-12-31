// Default Java OpModes shipped with the simulator. They are ordinary editable source files;
// the in-browser interpreter compiles and runs them every match / sandbox run.
import type { SourceFile } from './runtime';

const TELEOP_JAVA = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ColorSensor;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.limelightvision.LLResult;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.util.ElapsedTime;
import com.qualcomm.robotcore.util.Range;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles;

/**
 * ByteKnights V4 2026-27 - BIOBUZZ driver-controlled OpMode.
 *
 * Controls (gamepad1 / keyboard):
 *   Left stick        drive + strafe        (W A S D)
 *   Right stick X     rotate                (Arrow Left / Right)
 *   Right trigger     intake in (stops at 4 elements)  (Left Shift)
 *   Left trigger      intake reverse / out  (Left Ctrl)
 *   A                 toggle magazine gate (feed)      (Space)
 *   B                 cycle flower arm: UP 80 -> DRIVE 73 -> DOWN 0 blade (F)
 *                     (turn intake ON and arm DOWN before driving into a FLOWER)
 *   X                 toggle Limelight auto-aim (starts ON) (R)
 *   Y                 toggle shooter flywheels on/off  (G)
 *   LB / RB           manual turret left / right       (Q / E)
 *   D-pad up / down   manual hood up / down            (Arrow Up / Down)
 *
 * Turret safety: software-limited to -72..+170 deg inside the mechanical stops (-76..+174).
 * Gate: closed 0 deg / open 40 deg (never past 40; servo positions are tunable UNKNOWN values).
 * Feed: gate open + transfer motor (transfer) running. With wheel stopped pollen sticks at kicker.
 */
@TeleOp(name = "ByteKnights TeleOp", group = "Competition")
public class ByteKnightsTeleOp extends LinearOpMode {

    // ---------- Robot constants (reconstructed from CAD) ----------
    static final double TICKS_PER_REV = 28.0;           // goBILDA 5000/5203 encoder counts / motor rev
    static final double SHOOTER_MAX_RPM = 6000.0;       // 5203-2402-0001 flywheel motor free speed
    static final double MAX_BALLS = 4.0;                // G407: max 4 controlled elements

    // Turret: Axon MAX MK2 + 1:3.2 overdrive + 2.75:1 gear-driven turret -> 407.3 deg travel.
    // setPosition 0..1 -> -154.6..+252.6 deg; mechanical stops at -76 / +174 deg.
    static final double TURRET_CMD_MIN_DEG = -154.6;
    static final double TURRET_CMD_MAX_DEG = 252.6;
    static final double TURRET_MIN_DEG = -72.0;         // -76 hard stop + 4 deg margin (cadder 3..5)
    static final double TURRET_MAX_DEG = 170.0;         // +174 hard stop - 4 deg margin

    static final double HOOD_MIN = 0.05;
    static final double HOOD_MAX = 0.95;
    static final double HOOD_LAUNCH_MIN_DEG = 62.0;     // usable lowest hood angle (CAD pose ~60)
    static final double HOOD_LAUNCH_MAX_DEG = 83.0;     // usable highest hood angle
    static final double GATE_CLOSED = 0.12;
    static final double GATE_OPEN = 0.72;               // 40 deg plate; servo values UNKNOWN, tune
    static final double FLOWER_STOW = 0.06;             // UP ~80 deg
    static final double FLOWER_MID = 0.14;              // DRIVE / SHOOT ~73 deg (camera view)
    static final double FLOWER_SCOOP = 0.94;            // DOWN ~0 deg low ramp blade

    // Shooter ballistics from cadder answers: throw 72 mm wheel, top half-speed wheel surface,
    // grip GUESS 0.8 (0.6..1.0), topspin cl 0.10, exit height=349-70.5*cos(hood) mm,
    // exit ahead=70.5*sin(hood) mm from turret centre. Pollen am-5851: r=35.56 mm, 0.055 lb.
    // All shots use the fixed AIM_HOOD_POS = low usable angle 63.05 deg (auto shots are 1.1..1.6 m).
    static final double TARGET_Z = 1.508;               // cadder HIVE opening centre height
    static final double GRAVITY = 9.80665;
    static final double SHOT_MPS_PER_RPM = 0.00148276;
    static final double BALL_RADIUS_M = 0.03556;
    static final double BALL_MASS_KG = 0.055 * 0.45359237;
    static final double EFF_BALL_RADIUS_M = 0.03436;
    static final double DRAG_CD = 0.45;
    static final double LIFT_COEF = 0.10;
    static final double AIR_DENSITY = 1.2;
    static final double EXIT_AXLE_HEIGHT_M = 0.349;
    static final double EXIT_RADIUS_M = 0.0705;
    static final double AIM_HOOD_POS = 0.05;            // 63.05 deg (low end of 62..83 range)
    static final double FIRE_FIRST_S = 0.34;            // gate slew ~0.12 s + feed delay 0.12 s + margin
    static final double FIRE_INTERVAL_S = 0.40;         // feed interval GUESS (launch wheel recovery)
    static final double MANUAL_RPM = 3700.0;
    static final double SHOT_CHANCE_MIN = 0.70;         // only feed when predicted make chance >= this (0..1)

    // Limelight geometry (turret-mounted 155 mm ahead of turret centre, 280 mm high, pitched 54 up)
    static final double LL_PITCH_DEG = 54.0; // CAD: camera pitched 54 deg up
    static final double CAMERA_HEIGHT_M = 0.280;
    static final double TAG_HEIGHT_M = 1.2443;          // CAD: AprilTag cluster on the raised CELL bottom
    static final double AXIS_FWD_M = -0.04045;          // turret centre 40.45 mm behind drive centre
    static final double CAMERA_FWD_M = 0.155;           // camera ahead of turret centre
    static final double OPEN_TAG_DY_M = 0.1026;         // opening centre is farther from mid-field than the tag cluster
    // Pinpoint reports Pedro Pathing field coordinates: origin bottom-left, 0..141.5 in,
    // +x right, +y up, heading CCW (0 = +x). Convert to centred metres for the Limelight math.
    static final double PEDRO_CENTER_IN = 70.75;

    // ---------- Hardware ----------
    private DcMotorEx leftFront, rightFront, leftRear, rightRear;
    private DcMotorEx intake, transfer;
    private DcMotorEx launchLeft, launchRight;
    private Servo turret, hood, gate, flowerArm;
    private ColorSensor pollenSensor;
    private Limelight3A limelight;
    private GoBildaPinpointDriver pinpoint;
    private IMU imu;

    // ---------- Driver state ----------
    private int heldBalls = 0;
    private boolean sensorWasActive = false;
    private boolean gateRequested = false;
    private boolean shooterOn = false;
    private boolean autoAim = false;
    private boolean firing = false;
    private int shotsInBurst = 0;
    private int armState = 0;
    private double turretAngleDeg = 0.0;
    private double hoodPos = 0.65;
    private double targetRpm = 0.0;
    private double trackTheta = 63.05;
    private double trackDist = 2.0;
    private boolean haveLastTarget = false;
    private double lastTargetBearDeg = 0.0;
    private double lastTargetTid = -1.0;
    private double lastTargetRpm = 0.0;
    private double lastTime = 0.0;
    private double shotChance = 0.0;
    private boolean haveChance = false;
    private double prevPxM = 0.0;
    private double prevPyM = 0.0;
    private double prevHeadingDeg = 0.0;
    private boolean havePrevPose = false;
    private boolean prevA = false;
    private boolean prevB = false;
    private boolean prevX = false;
    private boolean prevY = false;
    private final ElapsedTime fireTimer = new ElapsedTime();
    private final ElapsedTime reverseTimer = new ElapsedTime();
    private final ElapsedTime gateTimer = new ElapsedTime();
    private final ElapsedTime chanceTimer = new ElapsedTime();

    private double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private double deadzone(double v, double dz) {
        if (Math.abs(v) < dz) return 0.0;
        return v;
    }

    private double wrapDeg(double a) {
        while (a > 180.0) a = a - 360.0;
        while (a < -180.0) a = a + 360.0;
        return a;
    }

    private double angleToServo(double angleDeg) {
        return clamp((angleDeg - TURRET_CMD_MIN_DEG) / (TURRET_CMD_MAX_DEG - TURRET_CMD_MIN_DEG), 0.0, 1.0);
    }

    /**
     * Flywheel RPM whose arc crosses TARGET_Z (cadder 1.508 m HIVE opening centre) at horizontal
     * distance dist for the fixed 63.05 deg hood pose and CAD muzzle exit geometry. Quartic fitted
     * offline to exact midpoint integration of the sim flight model (Cd 0.45, topspin cl 0.10,
     * grip 0.8, 3 mm squeeze; max error ~26 RPM over 1.0..3.2 m). Loop-free for the 100 Hz loop.
     */
    private double requiredRpm(double dist, double thetaDeg) {
        double d = clamp(dist, 1.0, 3.2);
        double rpm = (((113.4131057 * d - 1090.932562) * d + 3890.219902) * d - 5386.543907) * d + 6304.852428;
        return clamp(rpm, 1000.0, 5600.0);
    }

    /** Camera is ahead of the CAD hood exit by CAMERA_FWD - 70.5*sin(hood) mm. */
    private double camAheadOfMuzzle(double thetaDeg) {
        return CAMERA_FWD_M - EXIT_RADIUS_M * Math.sin(Math.toRadians(thetaDeg));
    }

    private void driveMecanum(double forward, double strafeLeft, double turnCCW) {
        double fl = forward - strafeLeft - turnCCW;
        double fr = forward + strafeLeft + turnCCW;
        double bl = forward + strafeLeft - turnCCW;
        double br = forward - strafeLeft + turnCCW;
        double max = Math.max(Math.max(Math.abs(fl), Math.abs(fr)), Math.max(Math.abs(bl), Math.abs(br)));
        if (max > 1.0) {
            fl = fl / max;
            fr = fr / max;
            bl = bl / max;
            br = br / max;
        }
        leftFront.setPower(fl * 0.90);
        rightFront.setPower(fr * 0.90);
        leftRear.setPower(bl * 0.90);
        rightRear.setPower(br * 0.90);
    }

    @Override
    public void runOpMode() throws InterruptedException {
        // ---------------- INIT: hardware map ----------------
        // Rule 10.3.1: every ROBOT starts the MATCH contacting its 4 pre-loaded POLLEN,
        // which start in the magazine. The color sensor counts every element passing the
        // intake, so seed the counter with the 4 known pre-loads.
        heldBalls = 4;
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
        leftRear = hardwareMap.get(DcMotorEx.class, "leftRear");
        rightRear = hardwareMap.get(DcMotorEx.class, "rightRear");
        intake = hardwareMap.get(DcMotorEx.class, "intake");
        transfer = hardwareMap.get(DcMotorEx.class, "transfer");
        launchLeft = hardwareMap.get(DcMotorEx.class, "launchLeft");
        launchRight = hardwareMap.get(DcMotorEx.class, "launchRight");

        turret = hardwareMap.get(Servo.class, "turret");
        hood = hardwareMap.get(Servo.class, "hood");
        gate = hardwareMap.get(Servo.class, "gate");
        flowerArm = hardwareMap.get(Servo.class, "flowerArm");

        pollenSensor = hardwareMap.get(ColorSensor.class, "pollenSensor");
        limelight = hardwareMap.get(Limelight3A.class, "limelight");
        pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(139.5, 20.0, DistanceUnit.MM);
        imu = hardwareMap.get(IMU.class, "imu");

        // Drive setup
        leftFront.setDirection(DcMotorSimple.Direction.FORWARD);
        rightFront.setDirection(DcMotorSimple.Direction.FORWARD);
        leftRear.setDirection(DcMotorSimple.Direction.FORWARD);
        rightRear.setDirection(DcMotorSimple.Direction.FORWARD);
        leftFront.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        rightFront.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        leftRear.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        rightRear.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        leftFront.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        rightFront.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        leftRear.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        rightRear.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);

        // Intake setup
        intake.setDirection(DcMotorSimple.Direction.FORWARD);
        transfer.setDirection(DcMotorSimple.Direction.FORWARD);
        // Cadder: BRAKE holds pollen when stopped. Left motor = R1-R3 intake, right = R4/R5 transfer.
        intake.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        transfer.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);

        // Shooter flywheel closed-loop velocity
        launchLeft.setDirection(DcMotorSimple.Direction.FORWARD);
        launchRight.setDirection(DcMotorSimple.Direction.FORWARD);
        launchLeft.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        launchRight.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        launchLeft.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        launchRight.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        double shooterKv = 1.0 / ((SHOOTER_MAX_RPM / 60.0) * TICKS_PER_REV);
        // Velocity PIDF: tuned P/I closes the battery-sag / load steady-state droop in ~0.3 s
        // (the raw Kv feedforward alone ran ~100 RPM low and shots fell short of the CELL).
        launchLeft.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, shooterKv);
        launchRight.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, shooterKv);

        // Sensors
        pollenSensor.enableLed(true);
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
            RevHubOrientationOnRobot.LogoFacingDirection.UP,
            RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        limelight.start();
        limelight.setPollRateHz(100);
        pinpoint.update();

        // Safe starting pose. TeleOp arms Limelight auto-aim by default and puts the
        // flower arm in the DRIVE/SHOOT pose (73 deg, clears the turret camera) so the
        // robot is already tracking as soon as TeleOp starts. X still toggles auto-aim.
        autoAim = true;
        armState = 1;
        shooterOn = false;
        gateRequested = false;
        turretAngleDeg = 0.0;
        haveLastTarget = false;
        lastTargetTid = -1.0;
        lastTargetRpm = 0.0;
        hoodPos = AIM_HOOD_POS;
        turret.setPosition(angleToServo(turretAngleDeg));
        hood.setPosition(hoodPos);
        gate.setPosition(GATE_CLOSED);
        flowerArm.setPosition(FLOWER_MID);

        // ---------------- INIT LOOP ----------------
        while (!isStarted() && !isStopRequested()) {
            pinpoint.update();
            telemetry.addLine("ByteKnights V4 | BIOBUZZ TeleOp");
            telemetry.addData("Status", "INITIALIZED - press START");
            telemetry.addData("Held", heldBalls + " / 4");
            telemetry.addData("Auto-aim", "ON at start - arm DRIVE clears Limelight (X toggles)");
            telemetry.addData("Preload", "4 POLLEN - press Y to spin up, A to open gate");
            telemetry.addData("Pose Pedro (in)", String.format("%.1f, %.1f, %.0f deg",
                pinpoint.getPosition().getX(DistanceUnit.INCH),
                pinpoint.getPosition().getY(DistanceUnit.INCH),
                pinpoint.getHeading(AngleUnit.DEGREES)));
            telemetry.addData("Limelight", limelight.getLatestResult().isValid() ? "target visible" : "no target");
            telemetry.update();
            sleep(50);
        }
        waitForStart();

        if (isStopRequested()) return;

        firing = false;
        fireTimer.reset();
        reverseTimer.reset();
        gateTimer.reset();
        chanceTimer.reset();
        shotChance = 0.0;
        haveChance = false;
        havePrevPose = false;
        lastTime = getRuntime();

        // ---------------- MAIN TELEOP LOOP ----------------
        while (opModeIsActive()) {
            double now = getRuntime();
            double dt = now - lastTime;
            lastTime = now;
            if (dt < 0.0) dt = 0.0;
            if (dt > 0.05) dt = 0.05;

            // ===== 1. FIELD-CENTRIC MECANUM DRIVE =====
            // Left stick is interpreted in FIELD axes: push away from the audience
            // (W) to drive toward the far wall, A/D to strafe across the field —
            // the Pinpoint heading rotates that command into robot axes, so the
            // robot drives the same way no matter which direction it is facing.
            double fieldFwd = deadzone(-gamepad1.left_stick_y, 0.06) * 0.90;
            double fieldLeft = deadzone(-gamepad1.left_stick_x, 0.06) * 0.90;
            double turnCCW = deadzone(-gamepad1.right_stick_x, 0.06) * 0.70;
            pinpoint.update();
            double headingDeg = pinpoint.getHeading(AngleUnit.DEGREES);
            double pxIn = pinpoint.getPosition().getX(DistanceUnit.INCH);
            double pyIn = pinpoint.getPosition().getY(DistanceUnit.INCH);
            double pxM = (pxIn - PEDRO_CENTER_IN) * 0.0254;
            double pyM = (pyIn - PEDRO_CENTER_IN) * 0.0254;
            // Field velocity from Pinpoint pose deltas (used by the shot-chance gate).
            double velX = 0.0;
            double velY = 0.0;
            double omegaDegS = 0.0;
            if (havePrevPose && dt > 0.005) {
                velX = (pxM - prevPxM) / dt;
                velY = (pyM - prevPyM) / dt;
                omegaDegS = wrapDeg(headingDeg - prevHeadingDeg) / dt;
            }
            prevPxM = pxM;
            prevPyM = pyM;
            prevHeadingDeg = headingDeg;
            havePrevPose = true;
            double headingRad = Math.toRadians(headingDeg);
            double sinH = Math.sin(headingRad);
            double cosH = Math.cos(headingRad);
            double forward = fieldFwd * sinH - fieldLeft * cosH;
            double strafeLeft = fieldFwd * cosH + fieldLeft * sinH;
            driveMecanum(forward, strafeLeft, turnCCW);

            // ===== 2. POLLEN COLOR SENSOR (counts elements entering magazine) =====
            boolean ballAtSensor = pollenSensor.alpha() > 100;
            String sensorColor = "clear";
            if (ballAtSensor) {
                int cr = pollenSensor.red();
                int cg = pollenSensor.green();
                int cb = pollenSensor.blue();
                if (cr > 150 && cg > 110 && cb < 100) {
                    sensorColor = "POLLEN";
                } else if (cr > 110 && cr > cb * 2) {
                    sensorColor = "RED NECTAR";
                } else if (cb > 120) {
                    sensorColor = "BLUE NECTAR";
                } else {
                    sensorColor = "ELEMENT";
                }
            }
            if (ballAtSensor && !sensorWasActive) {
                heldBalls = heldBalls + 1;
                if (heldBalls > 6) heldBalls = 6;
                sensorWasActive = true;
            } else if (!ballAtSensor) {
                sensorWasActive = false;
            }

            // ===== 3. INTAKE + TRANSFER (auto-stop at the 4-element rule cap) =====
            // Left motor = intake R1-R3; right motor = transfer R4/R5 (same 3:1 gearing).
            // Transfer must also run to feed through the open gate; it is OR-ed in below.
            double intakeCmd = 0.0;
            double transferCmd = 0.0;
            if (gamepad1.right_trigger > 0.25) {
                if (heldBalls < MAX_BALLS) {
                    intakeCmd = 1.0;
                    transferCmd = 1.0;
                }
            } else if (gamepad1.left_trigger > 0.25) {
                intakeCmd = -1.0;
                transferCmd = -1.0;
                if (heldBalls > 0 && reverseTimer.seconds() > 0.40) {
                    heldBalls = heldBalls - 1;
                    reverseTimer.reset();
                }
            }

            // ===== 4. BUTTON TOGGLES (edge detected) =====
            boolean btnA = gamepad1.a;
            boolean btnB = gamepad1.b;
            boolean btnX = gamepad1.x;
            boolean btnY = gamepad1.y;

            if (btnA && !prevA) {
                gateRequested = !gateRequested;
            }
            if (btnB && !prevB) {
                armState = (armState + 1) % 3;
            }
            if (btnX && !prevX) {
                autoAim = !autoAim;
                // Re-acquire from a fresh Limelight fix (don't aim at a stale pre-toggle spot).
                if (autoAim) {
                    haveLastTarget = false;
                    lastTargetTid = -1.0;
                }
            }
            if (btnY && !prevY) {
                shooterOn = !shooterOn;
                if (!shooterOn) gateRequested = false;
            }
            prevA = btnA;
            prevB = btnB;
            prevX = btnX;
            prevY = btnY;

            // Flower arm positions
            double armPos = FLOWER_STOW;
            if (armState == 1) armPos = FLOWER_MID;
            if (armState == 2) armPos = FLOWER_SCOOP;
            flowerArm.setPosition(armPos);

            // ===== 5. TURRET / HOOD / SHOT SOLUTION =====
            boolean haveTarget = false;
            double tx = 0.0;
            double ty = 0.0;
            double tid = 0.0;
            double estDist = 3.0;
            if (autoAim) {
                LLResult res = limelight.getLatestResult();
                if (res != null && res.isValid()) {
                    haveTarget = true;
                    tx = res.getTx();
                    ty = res.getTy();
                    tid = res.getTid();
                    double elevDeg = LL_PITCH_DEG + ty;
                    if (elevDeg > 4.0) {
                        double slope = Math.tan(Math.toRadians(elevDeg));
                        if (slope > 0.02) {
                            estDist = (TAG_HEIGHT_M - CAMERA_HEIGHT_M) / slope;
                        }
                    }
                    estDist = clamp(estDist, 0.8, 4.8);
                }
            }

            if (autoAim && haveTarget) {
                // Limelight reports the AprilTag cluster on the bottom of the raised CELL. The
                // CELL opening centre is ~0.10 m farther from mid-field in y than the tag cluster,
                // so aim at the opening rather than the bare tag. Turret angle is CCW positive;
                // Limelight tx is + right (clockwise), and the camera is turret-mounted.
                double hRad = Math.toRadians(headingDeg);
                double camYaw = hRad + Math.toRadians(turretAngleDeg);
                double camX = pxM + AXIS_FWD_M * Math.cos(hRad) + CAMERA_FWD_M * Math.cos(camYaw);
                double camY = pyM + AXIS_FWD_M * Math.sin(hRad) + CAMERA_FWD_M * Math.sin(camYaw);
                double tagBear = camYaw - Math.toRadians(tx);
                double tagX = camX + estDist * Math.cos(tagBear);
                double tagY = camY + estDist * Math.sin(tagBear);
                double openX = tagX;
                double openY = tagY + (tagY >= 0.0 ? 1.0 : -1.0) * OPEN_TAG_DY_M;
                double distOpen = Math.hypot(openX - camX, openY - camY);

                // Remember the target as a FIELD/world bearing, not a robot-relative angle.
                // When the chassis turns, the desired turret angle = worldBearing - heading,
                // so the turret counter-rotates and stays locked on the HIVE even if the
                // Limelight briefly loses the tag mid-turn (old code fell back to manual and
                // left the turret fixed to the chassis).
                //
                // Limelight readings arrive ~45 ms late. Taking them as an exact current
                // bearing makes fast turns chase stale tx and oscillate, so acquire directly
                // on the first lock and then blend subsequent bearing fixes gently; the
                // heading feedforward above handles the fast gross tracking.
                double measBearDeg = Math.toDegrees(Math.atan2(openY - camY, openX - camX));
                if (!haveLastTarget || tid != lastTargetTid) {
                    lastTargetBearDeg = measBearDeg;
                    lastTargetTid = tid;
                    haveLastTarget = true;
                } else {
                    double bearErr = wrapDeg(measBearDeg - lastTargetBearDeg);
                    double alpha = Math.min(1.0, 4.0 * dt);
                    lastTargetBearDeg = wrapDeg(lastTargetBearDeg + bearErr * alpha);
                }

                // Aero solution for the tilted 30 deg CELL opening at cadder TARGET_Z=1.508 m.
                // CAD hood exit geometry: muzzle is ahead=70.5*sin(hood) mm of turret centre.
                double theta = clamp(HOOD_LAUNCH_MIN_DEG + AIM_HOOD_POS * (HOOD_LAUNCH_MAX_DEG - HOOD_LAUNCH_MIN_DEG), 62.0, 83.0);
                double shotDist = Math.max(0.45, distOpen + camAheadOfMuzzle(theta));
                double rpmNeed = requiredRpm(shotDist, theta);
                lastTargetRpm = rpmNeed;
                hoodPos = AIM_HOOD_POS;
                trackTheta = theta;
                trackDist = shotDist;
            }

            if (autoAim) {
                if (haveLastTarget) {
                    // Field-locked turret: as headingDeg changes the desired relative angle
                    // changes by the opposite amount immediately, then vision refines it.
                    double wantDeg = clamp(wrapDeg(lastTargetBearDeg - headingDeg), TURRET_MIN_DEG, TURRET_MAX_DEG);
                    double maxStep = 240.0 * dt;
                    double step = clamp(wrapDeg(wantDeg - turretAngleDeg), -maxStep, maxStep);
                    turretAngleDeg = clamp(turretAngleDeg + step, TURRET_MIN_DEG, TURRET_MAX_DEG);
                    targetRpm = shooterOn ? lastTargetRpm : 0.0;
                    hoodPos = AIM_HOOD_POS;
                } else {
                    targetRpm = 0.0;
                }
            } else {
                // Manual turret / hood control
                double turretInput = 0.0;
                if (gamepad1.dpad_left || gamepad1.left_bumper) turretInput = turretInput + 1.0;
                if (gamepad1.dpad_right || gamepad1.right_bumper) turretInput = turretInput - 1.0;
                if (turretInput != 0.0) {
                    turretAngleDeg = clamp(turretAngleDeg + turretInput * 130.0 * dt, TURRET_MIN_DEG, TURRET_MAX_DEG);
                }
                if (gamepad1.dpad_up) {
                    hoodPos = clamp(hoodPos + 0.55 * dt, HOOD_MIN, HOOD_MAX);
                }
                if (gamepad1.dpad_down) {
                    hoodPos = clamp(hoodPos - 0.55 * dt, HOOD_MIN, HOOD_MAX);
                }
                targetRpm = shooterOn ? MANUAL_RPM : 0.0;
            }
            turret.setPosition(angleToServo(turretAngleDeg));
            hood.setPosition(hoodPos);

            // ===== 6. FLYWHEEL CLOSED LOOP =====
            if (shooterOn) {
                double targetTps = (targetRpm / 60.0) * TICKS_PER_REV;
                launchLeft.setVelocity(targetTps);
                launchRight.setVelocity(targetTps);
            } else {
                launchLeft.setPower(0.0);
                launchRight.setPower(0.0);
            }
            double rpmL = launchLeft.getVelocity() * 60.0 / TICKS_PER_REV;
            double rpmR = launchRight.getVelocity() * 60.0 / TICKS_PER_REV;
            double rpmAvg = (rpmL + rpmR) / 2.0;

            // ===== 7. GATE + FEED (interlocked on flywheel speed + predicted make chance) =====
            // Gate must be open AND transfer running to advance pollen from the ramp. Pollen
            // waits at the kicker if the launch wheel is not spinning (kicker is belted to it).
            // ShotPredictor is a simulator helper that estimates the make probability for the
            // commanded pose/turret/hood/RPM (same launch-scatter model as the live physics).
            // On the real robot, port this estimate using calibrated constants/log data.
            if (gateRequested && shooterOn && (!haveChance || chanceTimer.seconds() > 0.15)) {
                shotChance = ShotPredictor.chance(pxIn, pyIn, headingDeg, turretAngleDeg, hoodPos, targetRpm, velX, velY, omegaDegS);
                haveChance = true;
                chanceTimer.reset();
            }
            boolean chanceOk = shotChance >= SHOT_CHANCE_MIN;
            boolean ready = shooterOn && gateRequested && heldBalls > 0 && Math.abs(rpmAvg - targetRpm) < 60.0 && chanceOk;
            if (ready) {
                gate.setPosition(GATE_OPEN);
                if (!firing) {
                    firing = true;
                    shotsInBurst = 0;
                    fireTimer.reset();
                    gateTimer.reset();
                }
                // Let the gate swing open before transfer pushes pollen into it (stops roller rub).
                if (gateTimer.seconds() > 0.14) transferCmd = 1.0;
                double waitS = shotsInBurst == 0 ? FIRE_FIRST_S : FIRE_INTERVAL_S;
                if (fireTimer.seconds() >= waitS) {
                    heldBalls = heldBalls - 1;
                    if (heldBalls < 0) heldBalls = 0;
                    shotsInBurst = shotsInBurst + 1;
                    fireTimer.reset();
                    if (heldBalls == 0) gateRequested = false;
                }
            } else {
                gate.setPosition(GATE_CLOSED);
                firing = false;
                shotsInBurst = 0;
            }
            intake.setPower(intakeCmd);
            transfer.setPower(transferCmd);

            // ===== 8. TELEMETRY =====
            pinpoint.update();
            YawPitchRollAngles ypr = imu.getRobotYawPitchRollAngles();
            double px = pinpoint.getPosition().getX(DistanceUnit.INCH);
            double py = pinpoint.getPosition().getY(DistanceUnit.INCH);
            double ph = pinpoint.getHeading(AngleUnit.DEGREES);
            telemetry.addLine("== ByteKnights V4 | BIOBUZZ TeleOp ==");
            telemetry.addData("Pose (Pedro)", String.format("x %.1f  y %.1f in  h %.0f deg", px, py, ph));
            telemetry.addData("IMU", String.format("%.1f deg", ypr.getYaw(AngleUnit.DEGREES)));
            telemetry.addData("Drive", String.format("FIELD-CENTRIC  h %.0f deg", headingDeg));
            telemetry.addData("Held", heldBalls + " / 4");
            telemetry.addData("Sensor", sensorColor);
            telemetry.addData("Intake", String.format("%.2f", intakeCmd));
            telemetry.addData("Flywheel", String.format("%.0f / %.0f rpm  %s", rpmAvg, targetRpm, shooterOn ? "ON" : "OFF"));
            telemetry.addData("Feed", ready ? "FEEDING (gate open + transfer)" : (gateRequested ? (chanceOk ? "waiting (speed/balls)" : String.format("held: chance %.0f%% < %.0f%%", shotChance * 100.0, SHOT_CHANCE_MIN * 100.0)) : "gate closed"));
            telemetry.addData("ShotChance", String.format("%.0f%%  (min %.0f%%)", shotChance * 100.0, SHOT_CHANCE_MIN * 100.0));
            telemetry.addData("Intake/Transfer", String.format("I %.1f  T %.1f", intakeCmd, transferCmd));
            telemetry.addData("Turret", String.format("%.1f deg  %s  (limits -72..170)", turretAngleDeg, autoAim ? "AUTO-AIM" : "manual"));
            telemetry.addData("Hood", String.format("%.2f  (%.1f deg)", hoodPos, HOOD_LAUNCH_MIN_DEG + hoodPos * (HOOD_LAUNCH_MAX_DEG - HOOD_LAUNCH_MIN_DEG)));
            telemetry.addData("Arm", armState == 0 ? "UP 80" : (armState == 1 ? "DRIVE 73" : "DOWN 0 (BLADE)"));
            if (autoAim) {
                telemetry.addData("Limelight", haveTarget ? String.format("LOCK tid %.0f  dist %.2f m", tid, estDist) : (haveLastTarget ? "HOLD last aim (world-locked)" : (armState == 0 ? "blocked: arm UP (lower to DRIVE/DOWN)" : "searching...")));
                telemetry.addData("Shot", String.format("dist %.2f m  angle %.0f deg  rpm %.0f", trackDist, trackTheta, targetRpm));
            } else {
                telemetry.addData("Limelight", "auto-aim off (press X)");
            }
            telemetry.update();
            idle();
        }

        // ---------------- STOP: safe outputs ----------------
        leftFront.setPower(0.0);
        rightFront.setPower(0.0);
        leftRear.setPower(0.0);
        rightRear.setPower(0.0);
        intake.setPower(0.0);
        transfer.setPower(0.0);
        launchLeft.setPower(0.0);
        launchRight.setPower(0.0);
        gate.setPosition(GATE_CLOSED);
    }
}
`;

const AUTO_JAVA = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ColorSensor;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.limelightvision.LLResult;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.util.ElapsedTime;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;

// Pedro Pathing (v2/v3 API compatible): path following, Pose, BezierCurve/BezierLine, PathBuilder
import com.pedropathing.follower.Follower;
import com.pedropathing.geometry.BezierCurve;
import com.pedropathing.geometry.BezierLine;
import com.pedropathing.geometry.Pose;
import com.pedropathing.paths.PathChain;
import org.firstinspires.ftc.teamcode.pedro.Constants;

/**
 * ByteKnights V4 2026-27 - BIOBUZZ RED autonomous (designed for the "Red Left wall mid" start).
 * Uses Pedro Pathing path following (Follower + PathBuilder + BezierCurve/BezierLine).
 *
 * G402: during AUTO the red side is FIELD columns A-C (field x < 70.75 in), blue is D-F (x > 70.75 in).
 * Every waypoint and shot below stays on the RED half (x < 70.75 in) — the robot never
 * crosses mid-field.
 *
 * 1. LEAVE: drive off the perimeter wall (+3)
 * 2. Follow the Pedro path to the audience-side RED shooting spot (15.75, 25.75) in and launch
 *    only the first 3 preloaded POLLEN at the RED HIVE near CELL with Limelight auto-aim. That
 *    CELL already holds 3 staged NECTAR (123.8 g), so 3 POLLEN (74.8 g) reach 198.7 g >= 187 g
 *    and tip the HIVE (+20). Stop after 3 so the tipping HIVE is not hit again while it already
 *    holds nectar; the 4th preload stays in the magazine for the far CELL.
 * 3. Follow the intake path sweeping the 4 POLLEN in the RED GARDEN, drive around the
 *    left/back of the HIVE (all x < 70.75 in) to the far-side RED shooting spot (30.75, 128.75) in,
 *    and launch them at the fresh up (far) CELL.
 * 4. Follow the final path to PARK in the RED LOADING ZONE (+5)
 *
 * Coordinates use the Pedro Pathing field frame (see pedropathing.com/docs/pathing/reference/coordinates):
 * origin at the bottom-left corner, field spans 0..141.5 in on both axes, +x right, +y up,
 * heading in radians CCW from +x (0 deg = +x, 90 deg = +y). The simulator Pinpoint starts at
 * the real field start pose in this frame; on a physical robot replace the starting pose
 * with your hardcoded start Pose, e.g.
 *   follower.setStartingPose(new Pose(7.3, 80.6, Math.toRadians(0)));
 */
@Autonomous(name = "ByteKnights Auto (Red)", group = "Competition", preselectTeleOp = "ByteKnightsTeleOp")
public class ByteKnightsAuto extends LinearOpMode {

    static final double TICKS_PER_REV = 28.0;
    static final double SHOOTER_MAX_RPM = 6000.0;
    static final double TURRET_CMD_MIN_DEG = -154.6;
    static final double TURRET_CMD_MAX_DEG = 252.6;
    static final double TURRET_MIN_DEG = -72.0;
    static final double TURRET_MAX_DEG = 170.0;
    static final double HOOD_MIN = 0.05;
    static final double HOOD_MAX = 0.95;
    static final double HOOD_LAUNCH_MIN_DEG = 62.0;
    static final double HOOD_LAUNCH_MAX_DEG = 83.0;
    static final double GATE_CLOSED = 0.12;
    static final double GATE_OPEN = 0.72;
    static final double FLOWER_STOW = 0.06;
    static final double FLOWER_MID = 0.14;              // DRIVE/SHOOT pose ~73 deg (clears Limelight)

    // Cadder shooter model: 72 mm launch wheel, top half-speed surface + grip 0.8,
    // topspin cl 0.10, CAD hood exit height=349-70.5*cos(hood) mm / ahead=70.5*sin(hood) mm.
    static final double TARGET_Z = 1.508;               // cadder HIVE opening centre height
    static final double GRAVITY = 9.80665;
    static final double SHOT_MPS_PER_RPM = 0.00148276;
    static final double BALL_RADIUS_M = 0.03556;
    static final double BALL_MASS_KG = 0.055 * 0.45359237;
    static final double EFF_BALL_RADIUS_M = 0.03436;
    static final double DRAG_CD = 0.45;
    static final double LIFT_COEF = 0.10;
    static final double AIR_DENSITY = 1.2;
    static final double EXIT_AXLE_HEIGHT_M = 0.349;
    static final double EXIT_RADIUS_M = 0.0705;
    static final double AIM_HOOD_POS = 0.05;            // 63.05 deg, low end of usable hood range
    static final double FIRE_FIRST_S = 0.34;            // gate slew ~0.12 s + feed delay 0.12 s + margin
    static final double FIRE_INTERVAL_S = 0.40;
    static final double SHOT_CHANCE_MIN = 0.70;         // only latch the burst when predicted make chance >= this

    static final double LL_PITCH_DEG = 54.0; // CAD: camera pitched 54 deg up
    static final double CAMERA_HEIGHT_M = 0.280;
    static final double TAG_HEIGHT_M = 1.2443;          // CAD: AprilTag cluster on the raised CELL bottom
    static final double AXIS_FWD_M = -0.04045;
    static final double CAMERA_FWD_M = 0.155;
    static final double OPEN_TAG_DY_M = 0.1026;         // opening centre farther from mid-field than tag cluster
    // Pinpoint/Pedro coordinates: origin bottom-left, 0..141.5 in, +x right, +y up, heading CCW.
    static final double PEDRO_CENTER_IN = 70.75;

    private DcMotorEx leftFront, rightFront, leftRear, rightRear;
    private DcMotorEx intake, transfer;
    private DcMotorEx launchLeft, launchRight;
    private Servo turret, hood, gate, flowerArm;
    private ColorSensor pollenSensor;
    private Limelight3A limelight;
    private GoBildaPinpointDriver pinpoint;
    private Follower follower;
    private double turretAngleDeg = 0.0;
    private int heldBalls = 0;
    private int picked = 0;
    private boolean sensorPrev = false;
    private final ElapsedTime gateTimer = new ElapsedTime();

    private double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private double wrapDeg(double a) {
        while (a > 180.0) a = a - 360.0;
        while (a < -180.0) a = a + 360.0;
        return a;
    }

    private double angleToServo(double angleDeg) {
        return clamp((angleDeg - TURRET_CMD_MIN_DEG) / (TURRET_CMD_MAX_DEG - TURRET_CMD_MIN_DEG), 0.0, 1.0);
    }

    /**
     * Flywheel RPM whose arc crosses TARGET_Z (cadder 1.508 m HIVE opening centre) at horizontal
     * distance dist for the fixed 63.05 deg hood pose and CAD muzzle exit geometry. Quartic fitted
     * offline to exact midpoint integration of the sim flight model (Cd 0.45, topspin cl 0.10,
     * grip 0.8, 3 mm squeeze; max error ~26 RPM over 1.0..3.2 m). Loop-free for the 100 Hz loop.
     */
    private double requiredRpm(double dist, double thetaDeg) {
        double d = clamp(dist, 1.0, 3.2);
        double rpm = (((113.4131057 * d - 1090.932562) * d + 3890.219902) * d - 5386.543907) * d + 6304.852428;
        return clamp(rpm, 1000.0, 5600.0);
    }

    /** Camera is ahead of the CAD hood exit by CAMERA_FWD - 70.5*sin(hood) mm. */
    private double camAheadOfMuzzle(double thetaDeg) {
        return CAMERA_FWD_M - EXIT_RADIUS_M * Math.sin(Math.toRadians(thetaDeg));
    }

    private void driveMecanum(double forward, double strafeLeft, double turnCCW) {
        double fl = forward - strafeLeft - turnCCW;
        double fr = forward + strafeLeft + turnCCW;
        double bl = forward + strafeLeft - turnCCW;
        double br = forward - strafeLeft + turnCCW;
        double max = Math.max(Math.max(Math.abs(fl), Math.abs(fr)), Math.max(Math.abs(bl), Math.abs(br)));
        if (max > 1.0) {
            fl = fl / max;
            fr = fr / max;
            bl = bl / max;
            br = br / max;
        }
        leftFront.setPower(fl);
        rightFront.setPower(fr);
        leftRear.setPower(bl);
        rightRear.setPower(br);
    }

    /** Drive to a Pedro-frame position (inches, origin bottom-left) and heading (deg) using Pinpoint. */
    private void driveTo(double targetXin, double targetYin, double targetHeadingDeg, int timeoutMs) {
        ElapsedTime timer = new ElapsedTime();
        while (opModeIsActive() && timer.milliseconds() < timeoutMs) {
            pinpoint.update();
            double x = pinpoint.getPosition().getX(DistanceUnit.INCH);
            double y = pinpoint.getPosition().getY(DistanceUnit.INCH);
            double hDeg = pinpoint.getHeading(AngleUnit.DEGREES);
            double h = Math.toRadians(hDeg);
            double ex = targetXin - x;
            double ey = targetYin - y;
            double dist = Math.hypot(ex, ey);
            if (dist < 1.1) break;

            double fwdErr = ex * Math.cos(h) + ey * Math.sin(h);
            double leftErr = -ex * Math.sin(h) + ey * Math.cos(h);
            double mag = Math.hypot(fwdErr, leftErr);
            double speed = clamp(dist * 0.032, 0.16, 0.82);
            double fwd = 0.0;
            double left = 0.0;
            if (mag > 0.001) {
                fwd = fwdErr / mag * speed;
                left = leftErr / mag * speed;
            }
            double herr = wrapDeg(targetHeadingDeg - hDeg);
            double turn = clamp(herr * 0.035, -0.55, 0.55);
            driveMecanum(fwd, left, turn);
            telemetry.addData("driveTo", String.format("%.1f, %.1f -> %.1f, %.1f  dist %.1f in", x, y, targetXin, targetYin, dist));
            telemetry.update();
            idle();
        }
        driveMecanum(0.0, 0.0, 0.0);
        sleep(80);
    }

    /** Drive to a Pedro-frame position (inches, origin bottom-left) at a held heading with the intake
     *  running, slowly enough that every loose element along the sweep passes through the rollers. */
    private void driveToIntake(double targetXin, double targetYin, double targetHeadingDeg, int timeoutMs) {
        ElapsedTime timer = new ElapsedTime();
        while (opModeIsActive() && timer.milliseconds() < timeoutMs) {
            pinpoint.update();
            double x = pinpoint.getPosition().getX(DistanceUnit.INCH);
            double y = pinpoint.getPosition().getY(DistanceUnit.INCH);
            double hDeg = pinpoint.getHeading(AngleUnit.DEGREES);
            double h = Math.toRadians(hDeg);
            double ex = targetXin - x;
            double ey = targetYin - y;
            double dist = Math.hypot(ex, ey);
            if (dist < 0.9) break;
            double fwdErr = ex * Math.cos(h) + ey * Math.sin(h);
            double leftErr = -ex * Math.sin(h) + ey * Math.cos(h);
            double mag = Math.hypot(fwdErr, leftErr);
            double speed = clamp(dist * 0.022, 0.10, 0.24);
            double fwd = 0.0;
            double left = 0.0;
            if (mag > 0.001) {
                fwd = fwdErr / mag * speed;
                left = leftErr / mag * speed;
            }
            double herr = wrapDeg(targetHeadingDeg - hDeg);
            double turn = clamp(herr * 0.035, -0.35, 0.35);
            driveMecanum(fwd, left, turn);
            intake.setPower(1.0);
            transfer.setPower(1.0);
            telemetry.addData("sweep", String.format("%.1f, %.1f -> %.1f, %.1f  dist %.1f in", x, y, targetXin, targetYin, dist));
            telemetry.update();
            idle();
        }
        driveMecanum(0.0, 0.0, 0.0);
        intake.setPower(1.0);
        transfer.setPower(1.0);
        sleep(300);
        intake.setPower(0.0);
        transfer.setPower(0.0);
        sleep(80);
    }

    /** Follow a Pedro PathChain to completion while keeping telemetry updated. */
    private void followPathWait(PathChain chain, int timeoutMs) {
        ElapsedTime timer = new ElapsedTime();
        follower.followPath(chain, true);
        while (opModeIsActive() && follower.isBusy() && timer.milliseconds() < timeoutMs) {
            follower.update();
            Pose p = follower.getPose();
            telemetry.addData("Pedro path", String.format("%.1f, %.1f in  %.0f deg", p.getX(), p.getY(), Math.toDegrees(p.getHeading())));
            telemetry.update();
            idle();
        }
        follower.update();
    }

    /** Follow a Pedro PathChain with the intake running (garden sweep), stopping at 4 held pollen total. */
    private void followPathIntake(PathChain chain, int timeoutMs) {
        ElapsedTime timer = new ElapsedTime();
        picked = 0;
        sensorPrev = pollenSensor.alpha() > 100;
        follower.followPath(chain, true);
        if (heldBalls < 4) {
            intake.setPower(1.0);
            transfer.setPower(1.0);
        }
        while (opModeIsActive() && follower.isBusy() && timer.milliseconds() < timeoutMs) {
            follower.update();
            boolean sensorNow = pollenSensor.alpha() > 100;
            if (sensorNow && !sensorPrev && heldBalls < 4) {
                picked = picked + 1;
                heldBalls = heldBalls + 1;
            }
            sensorPrev = sensorNow;
            if (heldBalls >= 4) {
                intake.setPower(0.0);
                transfer.setPower(0.0);
            } else {
                intake.setPower(1.0);
                transfer.setPower(1.0);
            }
            Pose p = follower.getPose();
            telemetry.addData("Pedro sweep", String.format("%.1f, %.1f in  %.0f deg  held %d / 4", p.getX(), p.getY(), Math.toDegrees(p.getHeading()), heldBalls));
            telemetry.update();
            idle();
        }
        follower.update();
        if (heldBalls < 4) {
            intake.setPower(1.0);
            transfer.setPower(1.0);
            sleep(300);
        }
        intake.setPower(0.0);
        transfer.setPower(0.0);
        sleep(80);
    }

    /** Launch n held elements at the up-facing CELL using Limelight auto-aim + ballistic solver. */
    private void shootBalls(int toShoot, int timeoutMs) {
        ElapsedTime timer = new ElapsedTime();
        ElapsedTime feedTimer = new ElapsedTime();
        boolean firing = false;
        int fed = 0;
        double rpmAvg = 0.0;
        double prevLoopS = timer.seconds();
        gate.setPosition(GATE_CLOSED);
        transfer.setPower(0.0);
        while (opModeIsActive() && toShoot > 0 && timer.milliseconds() < timeoutMs) {
            double nowS = timer.seconds();
            double dtLoop = clamp(nowS - prevLoopS, 0.0, 0.05);
            prevLoopS = nowS;
            LLResult res = limelight.getLatestResult();
            boolean valid = res != null && res.isValid();
            if (!valid) {
                // keep the chassis still while the Limelight searches for the up-facing CELL
                driveMecanum(0.0, 0.0, 0.0);
                telemetry.addData("shoot", "searching for Limelight target...");
                telemetry.update();
                idle();
                continue;
            }
            double tx = res.getTx();
            double ty = res.getTy();
            double elevDeg = LL_PITCH_DEG + ty;
            double dist = 3.0;
            if (elevDeg > 4.0) {
                double slope = Math.tan(Math.toRadians(elevDeg));
                if (slope > 0.02) dist = (TAG_HEIGHT_M - CAMERA_HEIGHT_M) / slope;
            }
            dist = clamp(dist, 0.8, 4.8);

            // Aim the turret at the middle of the raised CELL opening, not the bare tag
            // cluster: the opening centre sits ~0.10 m farther from mid-field in y than the
            // tag cluster on the CELL bottom. Camera is turret-mounted (tx + = right).
            pinpoint.update();
            double pxIn = pinpoint.getPosition().getX(DistanceUnit.INCH);
            double pyIn = pinpoint.getPosition().getY(DistanceUnit.INCH);
            double hDeg = pinpoint.getHeading(AngleUnit.DEGREES);
            double hRad = Math.toRadians(hDeg);
            double camYaw = hRad + Math.toRadians(turretAngleDeg);
            double pxM = (pxIn - PEDRO_CENTER_IN) * 0.0254;
            double pyM = (pyIn - PEDRO_CENTER_IN) * 0.0254;
            double camX = pxM + AXIS_FWD_M * Math.cos(hRad) + CAMERA_FWD_M * Math.cos(camYaw);
            double camY = pyM + AXIS_FWD_M * Math.sin(hRad) + CAMERA_FWD_M * Math.sin(camYaw);
            double tagBear = camYaw - Math.toRadians(tx);
            double tagX = camX + dist * Math.cos(tagBear);
            double tagY = camY + dist * Math.sin(tagBear);
            double openX = tagX;
            double openY = tagY + (tagY >= 0.0 ? 1.0 : -1.0) * OPEN_TAG_DY_M;
            double distOpen = Math.hypot(openX - camX, openY - camY);
            double aimErrDeg = wrapDeg(Math.toDegrees(Math.atan2(openY - camY, openX - camX) - camYaw));
            double rate = clamp(aimErrDeg * 6.0, -180.0, 180.0);
            turretAngleDeg = clamp(turretAngleDeg + rate * dtLoop, TURRET_MIN_DEG, TURRET_MAX_DEG);
            turret.setPosition(angleToServo(turretAngleDeg));
            driveMecanum(0.0, 0.0, 0.0);

            // Ballistic solution from the CAD muzzle exit point to the CELL opening centre
            double theta = clamp(HOOD_LAUNCH_MIN_DEG + AIM_HOOD_POS * (HOOD_LAUNCH_MAX_DEG - HOOD_LAUNCH_MIN_DEG), 62.0, 83.0);
            double shotDist = Math.max(0.45, distOpen + camAheadOfMuzzle(theta));
            double rpmNeed = requiredRpm(shotDist, theta);
            double hoodPos = AIM_HOOD_POS;
            hood.setPosition(hoodPos);

            // Robot is held still while shooting, so velocity carry is zero here. The same
            // ShotPredictor helper as TeleOp estimates the make chance; do not latch the burst
            // if the shot solution is unlikely to score.
            double shotChance = ShotPredictor.chance(pxIn, pyIn, hDeg, turretAngleDeg, hoodPos, rpmNeed, 0.0, 0.0, 0.0);

            double targetTps = (rpmNeed / 60.0) * TICKS_PER_REV;
            launchLeft.setVelocity(targetTps);
            launchRight.setVelocity(targetTps);
            rpmAvg = (launchLeft.getVelocity() + launchRight.getVelocity()) / 2.0 * 60.0 / TICKS_PER_REV;

            // Latch the burst once aim + speed + make chance are good: brief flywheel overshoot
            // after spin-up must not chatter the gate closed mid-magazine (which also rubs rollers).
            if (!firing && Math.abs(rpmAvg - rpmNeed) < 100.0 && Math.abs(aimErrDeg) < 1.5 && shotChance >= SHOT_CHANCE_MIN) {
                firing = true;
                fed = 0;
                feedTimer.reset();
                gateTimer.reset();
            }
            if (firing) {
                gate.setPosition(GATE_OPEN);
                // Let the gate swing (~0.12 s) before R4/R5 pushes pollen into the deck gate.
                transfer.setPower(gateTimer.seconds() > 0.14 ? 1.0 : 0.0);
                double waitS = fed == 0 ? FIRE_FIRST_S : FIRE_INTERVAL_S;
                if (feedTimer.seconds() >= waitS) {
                    toShoot = toShoot - 1;
                    fed = fed + 1;
                    if (heldBalls > 0) heldBalls = heldBalls - 1;
                    feedTimer.reset();
                }
            } else {
                gate.setPosition(GATE_CLOSED);
                transfer.setPower(0.0);
            }
            telemetry.addData("shoot", String.format("left %d  rpm %.0f/%.0f  turret %.1f  hood %.2f  dist %.2f m  chance %.0f%%", toShoot, rpmAvg, rpmNeed, turretAngleDeg, hoodPos, dist, shotChance * 100.0));
            telemetry.update();
            idle();
        }
        gate.setPosition(GATE_CLOSED);
        transfer.setPower(0.0);
        launchLeft.setPower(0.0);
        launchRight.setPower(0.0);
        sleep(400);
    }

    @Override
    public void runOpMode() throws InterruptedException {
        heldBalls = 4; // 4 preloaded POLLEN at match start
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
        leftRear = hardwareMap.get(DcMotorEx.class, "leftRear");
        rightRear = hardwareMap.get(DcMotorEx.class, "rightRear");
        intake = hardwareMap.get(DcMotorEx.class, "intake");
        transfer = hardwareMap.get(DcMotorEx.class, "transfer");
        launchLeft = hardwareMap.get(DcMotorEx.class, "launchLeft");
        launchRight = hardwareMap.get(DcMotorEx.class, "launchRight");

        turret = hardwareMap.get(Servo.class, "turret");
        hood = hardwareMap.get(Servo.class, "hood");
        gate = hardwareMap.get(Servo.class, "gate");
        flowerArm = hardwareMap.get(Servo.class, "flowerArm");
        pollenSensor = hardwareMap.get(ColorSensor.class, "pollenSensor");
        limelight = hardwareMap.get(Limelight3A.class, "limelight");
        pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(139.5, 20.0, DistanceUnit.MM);

        leftFront.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        rightFront.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        leftRear.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        rightRear.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        leftFront.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        rightFront.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        leftRear.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        rightRear.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);

        launchLeft.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        launchRight.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        launchLeft.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        launchRight.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        double shooterKv = 1.0 / ((SHOOTER_MAX_RPM / 60.0) * TICKS_PER_REV);
        // Velocity PIDF: tuned P/I closes the battery-sag / load steady-state droop in ~0.3 s
        // (the raw Kv feedforward alone ran ~100 RPM low and shots fell short of the CELL).
        launchLeft.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, shooterKv);
        launchRight.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, shooterKv);
        // Cadder: intake/transfer MUST be BRAKE to hold pollen when stopped.
        intake.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        transfer.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);

        pollenSensor.enableLed(true);
        limelight.start();
        limelight.setPollRateHz(100);
        pinpoint.update();

        // Pedro Pathing follower. The sim Pinpoint reports the real field start pose in the
        // Pedro corner-origin frame (0..141.5 in); seed the follower with it so any legal Red
        // start works. On a real robot, replace this with your fixed start Pose
        // (e.g. new Pose(7.3, 80.6, Math.toRadians(0))).
        follower = Constants.create(hardwareMap);
        double startX = pinpoint.getPosition().getX(DistanceUnit.INCH);
        double startY = pinpoint.getPosition().getY(DistanceUnit.INCH);
        double startH = Math.toRadians(pinpoint.getHeading(AngleUnit.DEGREES));
        follower.setStartingPose(new Pose(startX, startY, startH));
        follower.update();

        turret.setPosition(angleToServo(0.0));
        hood.setPosition(0.65);
        gate.setPosition(GATE_CLOSED);
        flowerArm.setPosition(FLOWER_STOW);

        telemetry.addLine("ByteKnights Auto (RED) initialized");
        telemetry.addData("Plan", "LEAVE -> 3P + 3 staged N = TIP -> GARDEN sweep -> PARK (stays RED half)");
        telemetry.addData("Pose", String.format("%.1f, %.1f in  %.0f deg",
            pinpoint.getPosition().getX(DistanceUnit.INCH),
            pinpoint.getPosition().getY(DistanceUnit.INCH),
            pinpoint.getHeading(AngleUnit.DEGREES)));
        telemetry.update();

        waitForStart();
        if (isStopRequested()) return;

        // Programmer sheet shooting order: start with the arm UP (legal at start), then lower
        // to the DRIVE/SHOOT pose before aiming — the stowed arm blocks the Limelight.
        flowerArm.setPosition(FLOWER_MID);
        sleep(120);

        // 1. LEAVE the wall (all on the RED half, x < 70.75 in), swing to the audience-side RED
        //    shooting spot (15.75, 25.75) in, chassis facing the HIVE at 35 deg.
        PathChain firstPath = follower.pathBuilder()
            .addPath(new BezierCurve(new Pose(7.35, 80.55), new Pose(12.75, 55.75), new Pose(15.75, 25.75)))
            .setLinearHeadingInterpolation(Math.toRadians(0), Math.toRadians(35))
            .build();
        followPathWait(firstPath, 8000);

        // 2. Preload POLLEN: the up CELL already holds 3 staged NECTAR (3 * 41.28 = 123.8 g).
        //    3 POLLEN adds 74.8 g -> 198.7 g >= 187 g -> HIVE TIP (+20). Shoot only 3 so the
        //    tipping HIVE is not hit again while it already holds nectar; the 4th preload stays
        //    in the magazine for the far CELL.
        shootBalls(3, 6000);

        // 3. Sweep the RED GARDEN (along the bottom wall, left corner) with the intake running:
        //    face the bottom wall (-90 deg) and strafe along the row to the left wall. The 4th
        //    preload is still held, so stop as soon as the magazine reaches 4 total (pick up to
        //    3 garden pollen) to avoid a G407 over-capacity violation.
        PathChain sweepPath = follower.pathBuilder()
            .addPath(new BezierLine(new Pose(15.75, 25.75), new Pose(16.25, 12.75)))
            .setLinearHeadingInterpolation(Math.toRadians(35), Math.toRadians(-90))
            .addPath(new BezierLine(new Pose(16.25, 12.75), new Pose(7.55, 12.75)))
            .setConstantHeadingInterpolation(Math.toRadians(-90))
            .build();
        followPathIntake(sweepPath, 9000);

        // 4. The tipped HIVE now raises the FAR CELL (its opening faces up + away from the
        //    audience). Drive up the LEFT side of the field (x ~ 23 in, clear of the HIVE
        //    frame legs) and across ABOVE the HIVE to the far-side RED shooting spot
        //    (30.75, 128.75) in, facing the far CELL opening at -57 deg, then launch all 4
        //    held POLLEN (the retained preload + garden pickups).
        PathChain farPath = follower.pathBuilder()
            .addPath(new BezierCurve(new Pose(7.55, 12.75), new Pose(22.75, 50.75), new Pose(22.75, 95.75), new Pose(30.75, 128.75)))
            .setLinearHeadingInterpolation(Math.toRadians(-90), Math.toRadians(-57))
            .build();
        followPathWait(farPath, 10000);
        shootBalls(4, 8000);

        // 5. PARK in the RED LOADING ZONE (left wall, x ~0..10 in, y ~95..118 in)
        PathChain parkPath = follower.pathBuilder()
            .addPath(new BezierLine(new Pose(30.75, 128.75), new Pose(8.25, 104.75)))
            .setLinearHeadingInterpolation(Math.toRadians(-57), Math.toRadians(0))
            .build();
        followPathWait(parkPath, 7000);

        telemetry.addLine("AUTO sequence complete: LEAVE + HIVE TIP + PARK");
        telemetry.update();

        // Stay alive until the AUTO period ends (Driver Station stops the OpMode at 0:00)
        while (opModeIsActive()) {
            follower.update();
            idle();
        }
    }
}
`;

// Blue autonomous: the same Pedro Pathing routine rotated 180 degrees about the field centre
// (red left-wall start -> blue right-wall start, mirrored shooting spots, blue garden/loading).
const AUTO_BLUE_JAVA = AUTO_JAVA
  .replace(
    '@Autonomous(name = "ByteKnights Auto (Red)", group = "Competition", preselectTeleOp = "ByteKnightsTeleOp")\npublic class ByteKnightsAuto extends LinearOpMode {',
    '@Autonomous(name = "ByteKnights Auto (Blue)", group = "Competition", preselectTeleOp = "ByteKnightsTeleOp")\npublic class ByteKnightsAutoBlue extends LinearOpMode {'
  )
  .replace('BIOBUZZ RED autonomous (designed for the "Red Left wall mid" start)', 'BIOBUZZ BLUE autonomous (designed for the "Blue Right wall mid" start)')
  .replace(
    'G402: during AUTO the red side is FIELD columns A-C (field x < 70.75 in), blue is D-F (x > 70.75 in).\n * Every waypoint and shot below stays on the RED half (x < 70.75 in) — the robot never\n * crosses mid-field.',
    'G402: during AUTO the blue side is FIELD columns D-F (field x > 70.75 in), red is A-C (x < 70.75 in).\n * Every waypoint and shot below stays on the BLUE half (x > 70.75 in) — the robot never\n * crosses mid-field.'
  )
  .replace('audience-side RED shooting spot (15.75, 25.75)', 'audience-side BLUE shooting spot (125.75, 115.75)')
  .replace('far-side RED shooting spot (30.75, 128.75)', 'far-side BLUE shooting spot (110.75, 12.75)')
  .replace('follower.setStartingPose(new Pose(7.3, 80.6, Math.toRadians(0)))', 'follower.setStartingPose(new Pose(134.2, 60.9, Math.toRadians(180)))')
  .replace('ByteKnights Auto (RED) initialized', 'ByteKnights Auto (BLUE) initialized')
  .replace('PARK (stays RED half)', 'PARK (stays BLUE half)')
  .replace('PathChain firstPath = follower.pathBuilder()\n            .addPath(new BezierCurve(new Pose(7.35, 80.55), new Pose(12.75, 55.75), new Pose(15.75, 25.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(0), Math.toRadians(35))\n            .build();',
    'PathChain firstPath = follower.pathBuilder()\n            .addPath(new BezierCurve(new Pose(134.15, 60.95), new Pose(128.75, 85.75), new Pose(125.75, 115.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(180), Math.toRadians(215))\n            .build();'
  )
  .replace('PathChain sweepPath = follower.pathBuilder()\n            .addPath(new BezierLine(new Pose(15.75, 25.75), new Pose(16.25, 12.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(35), Math.toRadians(-90))\n            .addPath(new BezierLine(new Pose(16.25, 12.75), new Pose(7.55, 12.75)))\n            .setConstantHeadingInterpolation(Math.toRadians(-90))\n            .build();',
    'PathChain sweepPath = follower.pathBuilder()\n            .addPath(new BezierLine(new Pose(125.75, 115.75), new Pose(125.25, 128.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(215), Math.toRadians(90))\n            .addPath(new BezierLine(new Pose(125.25, 128.75), new Pose(133.95, 128.75)))\n            .setConstantHeadingInterpolation(Math.toRadians(90))\n            .build();'
  )
  .replace('PathChain farPath = follower.pathBuilder()\n            .addPath(new BezierCurve(new Pose(7.55, 12.75), new Pose(22.75, 50.75), new Pose(22.75, 95.75), new Pose(30.75, 128.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(-90), Math.toRadians(-57))\n            .build();',
    'PathChain farPath = follower.pathBuilder()\n            .addPath(new BezierCurve(new Pose(133.95, 128.75), new Pose(118.75, 90.75), new Pose(118.75, 45.75), new Pose(110.75, 12.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(90), Math.toRadians(123))\n            .build();'
  )
  .replace('PathChain parkPath = follower.pathBuilder()\n            .addPath(new BezierLine(new Pose(30.75, 128.75), new Pose(8.25, 104.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(-57), Math.toRadians(0))\n            .build();',
    'PathChain parkPath = follower.pathBuilder()\n            .addPath(new BezierLine(new Pose(110.75, 12.75), new Pose(133.25, 36.75)))\n            .setLinearHeadingInterpolation(Math.toRadians(123), Math.toRadians(180))\n            .build();'
  )
  .replace('PARK in the RED LOADING ZONE (left wall, x ~0..10 in, y ~95..118 in)', 'PARK in the BLUE LOADING ZONE (right wall, x ~132..141 in, y ~24..47 in)')
  .replace('RED HIVE near CELL', 'BLUE HIVE near CELL')
  .replace('the RED GARDEN', 'the BLUE GARDEN');

const MECH_TEST_JAVA = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ColorSensor;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.limelightvision.LLResult;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.util.ElapsedTime;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;

/**
 * Iterative OpMode (extends OpMode) for quick actuator checks in sandbox.
 *   A  toggle gate (takes ~0.12 s)   B  cycle flower arm UP 80 -> DRIVE 73 -> DOWN 0
 *   X  toggle turret sweep            Y  toggle flywheel 2000 rpm
 *   right trigger intake + transfer (stops at 4)   left trigger reverse both
 *   Opening gate while flywheel is ON also runs transfer (gate+transfer feed test).
 *   Intake/transfer are BRAKE and have no encoders (left=R1-R3, right=R4/R5).
 */
@TeleOp(name = "Mechanism Test", group = "Test")
public class MechanismTest extends OpMode {

    private DcMotorEx leftFront, rightFront, leftRear, rightRear;
    private DcMotorEx intake, transfer;
    private DcMotorEx launchLeft, launchRight;
    private Servo turret, hood, gate, flowerArm;
    private ColorSensor pollenSensor;
    private Limelight3A limelight;
    private GoBildaPinpointDriver pinpoint;
    private ElapsedTime timer;

    private boolean prevA = false;
    private boolean prevB = false;
    private boolean prevX = false;
    private boolean prevY = false;
    private boolean gateOpen = false;
    private boolean sweepOn = false;
    private boolean flywheelOn = false;
    private int armState = 0;
    private int held = 0;
    private boolean sensorPrev = false;

    private double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private void drive(double forward, double strafeLeft, double turnCCW) {
        double fl = forward - strafeLeft - turnCCW;
        double fr = forward + strafeLeft + turnCCW;
        double bl = forward + strafeLeft - turnCCW;
        double br = forward - strafeLeft + turnCCW;
        double max = Math.max(Math.max(Math.abs(fl), Math.abs(fr)), Math.max(Math.abs(bl), Math.abs(br)));
        if (max > 1.0) {
            fl = fl / max;
            fr = fr / max;
            bl = bl / max;
            br = br / max;
        }
        leftFront.setPower(fl * 0.8);
        rightFront.setPower(fr * 0.8);
        leftRear.setPower(bl * 0.8);
        rightRear.setPower(br * 0.8);
    }

    @Override
    public void init() {
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
        leftRear = hardwareMap.get(DcMotorEx.class, "leftRear");
        rightRear = hardwareMap.get(DcMotorEx.class, "rightRear");
        intake = hardwareMap.get(DcMotorEx.class, "intake");
        transfer = hardwareMap.get(DcMotorEx.class, "transfer");
        launchLeft = hardwareMap.get(DcMotorEx.class, "launchLeft");
        launchRight = hardwareMap.get(DcMotorEx.class, "launchRight");
        turret = hardwareMap.get(Servo.class, "turret");
        hood = hardwareMap.get(Servo.class, "hood");
        gate = hardwareMap.get(Servo.class, "gate");
        flowerArm = hardwareMap.get(Servo.class, "flowerArm");
        pollenSensor = hardwareMap.get(ColorSensor.class, "pollenSensor");
        limelight = hardwareMap.get(Limelight3A.class, "limelight");
        pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(139.5, 20.0, DistanceUnit.MM);
        timer = new ElapsedTime();

        launchLeft.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        launchRight.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        double kv = 1.0 / ((6000.0 / 60.0) * 28.0);
        launchLeft.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, kv);
        launchRight.setVelocityPIDFCoefficients(0.0012, 0.0004, 0.0, kv);
        intake.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        transfer.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        pollenSensor.enableLed(true);
        limelight.start();
        turret.setPosition(0.38);
        hood.setPosition(0.65);
        gate.setPosition(0.12);
        flowerArm.setPosition(0.06);
        timer.reset();
        telemetry.addLine("Mechanism Test initialized (iterative OpMode)");
        telemetry.update();
    }

    @Override
    public void init_loop() {
        telemetry.addData("Mechanism Test", "Press START");
        telemetry.addData("A / B / X / Y", "gate / arm / turret sweep / flywheel");
        telemetry.update();
    }

    @Override
    public void start() {
        timer.reset();
    }

    @Override
    public void loop() {
        double forward = -gamepad1.left_stick_y * 0.8;
        double strafeLeft = -gamepad1.left_stick_x * 0.8;
        double turnCCW = -gamepad1.right_stick_x * 0.6;
        drive(forward, strafeLeft, turnCCW);

        boolean a = gamepad1.a;
        boolean b = gamepad1.b;
        boolean x = gamepad1.x;
        boolean y = gamepad1.y;
        if (a && !prevA) gateOpen = !gateOpen;
        if (b && !prevB) armState = (armState + 1) % 3;
        if (x && !prevX) sweepOn = !sweepOn;
        if (y && !prevY) flywheelOn = !flywheelOn;
        prevA = a;
        prevB = b;
        prevX = x;
        prevY = y;

        double armPos = 0.06;   // UP ~80 deg
        if (armState == 1) armPos = 0.14; // DRIVE ~73 deg
        if (armState == 2) armPos = 0.94; // DOWN ~0 deg (blade)
        flowerArm.setPosition(armPos);

        if (sweepOn) {
            // gentle back-and-forth turret sweep within safe limits (-60 .. +60 deg)
            double angle = 60.0 * Math.sin(timer.seconds() * 1.2);
            turret.setPosition((angle + 154.6) / 407.2);
        }

        gate.setPosition(gateOpen ? 0.72 : 0.12);

        if (flywheelOn) {
            double tps = (2000.0 / 60.0) * 28.0;
            launchLeft.setVelocity(tps);
            launchRight.setVelocity(tps);
        } else {
            launchLeft.setPower(0.0);
            launchRight.setPower(0.0);
        }

        double intakeCmd = 0.0;
        boolean atSensor = pollenSensor.alpha() > 100;
        if (atSensor && !sensorPrev) {
            held = held + 1;
            if (held > 6) held = 6;
        }
        sensorPrev = atSensor;
        double transferCmd = 0.0;
        if (gamepad1.right_trigger > 0.25) {
            if (held < 4) { intakeCmd = 1.0; transferCmd = 1.0; }
        } else if (gamepad1.left_trigger > 0.25) {
            intakeCmd = -1.0; transferCmd = -1.0;
        }
        if (gateOpen && flywheelOn) transferCmd = 1.0; // feed test: gate + transfer
        intake.setPower(intakeCmd);
        transfer.setPower(transferCmd);

        pinpoint.update();
        LLResult ll = limelight.getLatestResult();
        telemetry.addLine("== Mechanism Test ==");
        telemetry.addData("Held", held + " / 4");
        telemetry.addData("Gate", gateOpen ? "OPEN 40 deg (gate+transfer feeds)" : "CLOSED 0 deg");
        telemetry.addData("Intake / Transfer", String.format("%.1f / %.1f  (R1-R3 / R4-R5)", intakeCmd, transferCmd));
        telemetry.addData("Arm", armState == 0 ? "UP 80" : (armState == 1 ? "DRIVE 73" : "DOWN 0 (BLADE)"));
        telemetry.addData("Turret sweep", sweepOn ? "ON" : "OFF");
        telemetry.addData("Flywheel", String.format("%.0f rpm", launchLeft.getVelocity() * 60.0 / 28.0));
        telemetry.addData("Sensor RGB", pollenSensor.red() + ", " + pollenSensor.green() + ", " + pollenSensor.blue());
        telemetry.addData("Pinpoint", String.format("%.1f, %.1f in  %.1f deg",
            pinpoint.getPosition().getX(DistanceUnit.INCH),
            pinpoint.getPosition().getY(DistanceUnit.INCH),
            pinpoint.getHeading(AngleUnit.DEGREES)));
        telemetry.addData("Limelight", ll.isValid() ? String.format("tx %.2f ty %.2f tid %.0f", ll.getTx(), ll.getTy(), ll.getTid()) : "no target");
        telemetry.update();
    }

    @Override
    public void stop() {
        leftFront.setPower(0.0);
        rightFront.setPower(0.0);
        leftRear.setPower(0.0);
        rightRear.setPower(0.0);
        intake.setPower(0.0);
        transfer.setPower(0.0);
        launchLeft.setPower(0.0);
        launchRight.setPower(0.0);
        gate.setPosition(0.12);
    }
}
`;

const FAULT_DEMO_JAVA = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.Servo;

/**
 * Failure-mode demo: deliberately commands the turret servo past its +174 deg hard stop
 * (servo command 1.0 = +252.6 deg) and holds it there. Watch the event log:
 *   first a stall warning at the stop, then TURRET FAILURE after sustained stall.
 * Stop the OpMode to release the servo, then use "Clear faults" in the sandbox panel.
 */
@TeleOp(name = "Fault Demo: Turret Overtravel", group = "Test")
public class FaultDemo extends LinearOpMode {

    private Servo turret;
    private Servo hood;

    @Override
    public void runOpMode() throws InterruptedException {
        turret = hardwareMap.get(Servo.class, "turret");
        hood = hardwareMap.get(Servo.class, "hood");
        turret.setPosition(0.38);
        hood.setPosition(0.65);
        telemetry.addLine("Fault Demo: turret overtravel");
        telemetry.addData("Warning", "Commanding servo 1.0 (+252.6 deg) exceeds the +174 deg stop");
        telemetry.addData("What to watch", "Event log: stall warning -> TURRET FAILURE after ~0.7 s");
        telemetry.update();
        waitForStart();
        if (isStopRequested()) return;

        // Deliberate abuse: ignore the -74..+172 software limits
        turret.setPosition(1.0);

        while (opModeIsActive()) {
            telemetry.addData("Turret servo", String.format("cmd 1.00  actual %.3f  (~%.0f deg)", turret.getPosition(), (turret.getPosition() * 407.2) - 154.6));
            telemetry.addData("Result", "Servo pushing against the mechanical stop - fault expected");
            telemetry.addData("Recover", "STOP, then 'Clear faults' in the Sandbox panel, then INIT again");
            telemetry.update();
            idle();
        }
    }
}
`;

export const DEFAULT_SOURCES: SourceFile[] = [
  { id: 'teleop', name: 'ByteKnightsTeleOp.java', source: TELEOP_JAVA },
  { id: 'auto', name: 'ByteKnightsAuto.java', source: AUTO_JAVA },
  { id: 'autoblue', name: 'ByteKnightsAutoBlue.java', source: AUTO_BLUE_JAVA },
  { id: 'mechtest', name: 'MechanismTest.java', source: MECH_TEST_JAVA },
  { id: 'faultdemo', name: 'FaultDemo.java', source: FAULT_DEMO_JAVA },
];
