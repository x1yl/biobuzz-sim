// Hardware map for the ByteKnights V4 robot, reconstructed from the exported CAD assemblies.
// Names here are what Java OpModes use with hardwareMap.get(...).

export type MotorId = 'fl' | 'fr' | 'bl' | 'br' | 'intakeL' | 'intakeR' | 'shootL' | 'shootR';
export type ServoId = 'turret' | 'hood' | 'gate' | 'flower';
export type MotorKind = 'drive' | 'intake' | 'shooter';

export interface MotorDef {
  id: MotorId;
  name: string; // hardwareMap name
  kind: MotorKind;
  label: string;
  ticksPerRev: number; // encoder counts per output revolution
  stallCurrentA: number;
}

// goBILDA 5000-0002-0001 / 5203-2402-0001 (1:1) magnetic quadrature encoder:
// 28 PPR at the output shaft (537.7 PPR is the 19.2:1 5202 variant).
export const MOTOR_TICKS_PER_REV = 28;
// Drivetrain: 5000-0002-0001 12VDC motor, 9T pinion (2303-0125-0009) -> 108T hub gear = 12:1.
export const DRIVE_REDUCTION = 12;
// Intake: 5000-0002-0001 motor, 20T -> 60T GT2 belt = 3:1 motor-to-roller reduction.
export const INTAKE_REDUCTION = 3;
// Motor electrical specs (5000-0002-0001 and 5203-2402-0001 share the same RS-555 motor):
// stall current 9.2 A @ 12 V.
const STALL_CURRENT_A = 9.2;

export const MOTORS: MotorDef[] = [
  // Programmer sheet config names (leftFront/leftRear/rightFront/rightRear); old frontLeft/
  // backLeft/shooterLeft/intakeLeft names remain accepted as aliases in hosts.ts.
  { id: 'fl', name: 'leftFront', kind: 'drive', label: 'Left Front Drive', ticksPerRev: MOTOR_TICKS_PER_REV * DRIVE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  { id: 'fr', name: 'rightFront', kind: 'drive', label: 'Right Front Drive', ticksPerRev: MOTOR_TICKS_PER_REV * DRIVE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  { id: 'bl', name: 'leftRear', kind: 'drive', label: 'Left Rear Drive', ticksPerRev: MOTOR_TICKS_PER_REV * DRIVE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  { id: 'br', name: 'rightRear', kind: 'drive', label: 'Right Rear Drive', ticksPerRev: MOTOR_TICKS_PER_REV * DRIVE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  // Expansion Hub port 1 = intake motor (R1..R3), port 2 = transfer motor (R4/R5, geared backward).
  // Neither has an encoder on the real robot; the host still exposes encoder methods for code
  // compatibility but feedback is NOT reliable for closed-loop control.
  { id: 'intakeL', name: 'intake', kind: 'intake', label: 'Intake R1-R3 (no encoder)', ticksPerRev: MOTOR_TICKS_PER_REV * INTAKE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  { id: 'intakeR', name: 'transfer', kind: 'intake', label: 'Transfer R4-R5 (no encoder, geared backward)', ticksPerRev: MOTOR_TICKS_PER_REV * INTAKE_REDUCTION, stallCurrentA: STALL_CURRENT_A },
  { id: 'shootL', name: 'launchLeft', kind: 'shooter', label: 'Left Launch Flywheel', ticksPerRev: MOTOR_TICKS_PER_REV, stallCurrentA: STALL_CURRENT_A },
  { id: 'shootR', name: 'launchRight', kind: 'shooter', label: 'Right Launch Flywheel', ticksPerRev: MOTOR_TICKS_PER_REV, stallCurrentA: STALL_CURRENT_A },
];

export const SERVOS: { id: ServoId; name: string; label: string; model: string }[] = [
  { id: 'turret', name: 'turret', label: 'Turret Rotation', model: 'Axon MAX MK2' },
  { id: 'hood', name: 'hood', label: 'Shooter Hood', model: 'Axon MAX MK2' },
  { id: 'gate', name: 'gate', label: 'Magazine Gate', model: 'Axon MINI MK2' },
  { id: 'flower', name: 'flowerArm', label: 'Flower Arm / Blade', model: 'Axon MAX MK2' },
];

export const SENSORS = {
  color: 'color',
  limelight: 'limelight',
  pinpoint: 'pinpoint',
  imu: 'imu',
} as const;

export const MOTOR_BY_NAME: Record<string, MotorDef> = Object.fromEntries(MOTORS.map((m) => [m.name, m]));
export const SERVO_BY_NAME: Record<string, { id: ServoId; name: string; label: string; model: string }> = Object.fromEntries(
  SERVOS.map((s) => [s.name, s]),
);
