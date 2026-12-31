# BIOBUZZ Sim — ByteKnights V4 (2026–27)

Browser-based simulator for the official FTC 2026–27 **BIOBUZZ** game (Competition Manual TU15) built around the ByteKnights V4 robot CAD. You write real Java FTC-SDK-style OpModes in the browser, press INIT / START on a simulated Driver Station, and drive a physics-simulated solo robot on a realistic 3D field — either as a full timed MATCH (AUTO → transition → TELEOP, scoring, fouls, RP) or in a free **Sandbox**.

Everything runs client-side; no build tools or installs are needed to *play* if you serve the prebuilt `dist/` folder (`node serve.mjs`).

---

## Quick start

```powershell
# from the project root (C:\Users\kevin\Downloads\biobuzz-sim)
npm install            # first time only
npm run dev            # Vite dev server → http://127.0.0.1:5173 (hot reload)
# OR production build + static server:
npm run build          # tsc --noEmit && vite build → dist/
npm start              # node serve.mjs → http://127.0.0.1:8080
```

`serve.mjs` is a tiny static server that also serves `.glb` with the right MIME type. If you serve `dist/` with another server, make sure `.glb` is served as `model/gltf-binary`.

Tested in Chromium-based browsers with WebGL2 (Three.js 0.188, Vite 6, TypeScript 5.7 strict).

---

## What's in the box

| Area | Details |
|---|---|
| **Game** | BIOBUZZ TU15: 144 in square field, 30 s AUTO, 8 s transition, 2 min TELEOP, 5 s pre-start countdown. Solo robot (alliance selectable Red/Blue). Full scoring + RP + major-foul tracking. |
| **Robot** | 4× goBILDA 5000-0002-0001 12 V motors driving 104 mm GripForce mecanum wheels through 9T→108T (12:1) gearing; **split intake/transfer** — `intakeLeft` (R1–R3 rollers, 3:1 belt, no encoder) and `intakeRight` (R4/R5 transfer, 3:1 belt, no encoder, geared backward) both default **BRAKE** to hold pollen; 2× 5203-2402-0001 Yellow Jacket 6000 rpm motors driving the 72 mm soft-rubber launch wheel 1:1 (5 steel discs) plus the 2× 32 mm belted kicker at half launch speed; 4 servos (turret: Axon MAX MK2 + 1:3.2 overdrive + 2.75:1 gear-driven turret; hood: Axon MAX MK2 12T→108T 9:1; gate: Axon MINI MK2 flat plate 0° closed / 40° open / ~43° physical stop; flower arm: Axon MAX MK2 16T chain 1:1, UP 80° / DRIVE 73° / DOWN 0° low blade); REV Color Sensor V3 90 mm behind the front roller at 67 mm high (48 mm off-centre, 30–40 mm threshold GUESS); turret-mounted Limelight 3A (54.5°×42° FOV, 280 mm high, 155 mm ahead of turret centre, pitched 54° up); 2× 32 mm odometry pods + Pinpoint V2 at (139.5, 20.0) mm offsets; Control Hub + Expansion Hub, REV 12 V Slim Battery. Robot mass UNKNOWN — 12 kg working GUESS. |
| **CAD** | Real ByteKnights V4 assemblies converted offline from the full Onshape GLB export (`ByteKnights V4 2026-27.glb`) into compact GLB meshes (`public/models/`): static body, mecanum wheels, rotating turret/shooter, tilting hood and animated flower arm. The scoring elements also use their real STEP meshes (`am-5851_yellow Pollen.STEP`, `am-5852_red/blue Nectar.STEP` → `pollen.glb`, `nectar_red.glb`, `nectar_blue.glb`). Toggle **CAD MESH ↔ BOX MODEL** (simplified boxes built from CAD dimensions) in the top bar. |
| **Physics** | Tire-slip traction model for mecanum (per-wheel roller force, normal load, motor torque curve, BRAKE/FLOAT modes), yaw inertia, rolling resistance, battery internal resistance + brownout, flywheel inertia + closed-loop velocity PID (numeric `setVelocityPIDFCoefficients`), servo slew/stall/hard stops. Shooter uses cadder CAD/MATH: 72 mm launch wheel, 2× 6000 rpm 1:1, top half-speed surface transfer, exit `height = 349 - 70.5×cos(hood) mm`, `ahead = 70.5×sin(hood) mm`, usable hood 62–83°, grip default 0.8 (GUESS 0.6–1.0 slider), 3 mm squeeze, topspin lift coefficient 0.10 (GUESS), drag Cd 0.45. Ballistics use the **HIVE Shot Planner** model (Raptoria 25068, MIT): 3-D quadratic drag + spin lift, spin-coupled bounce/friction, tilted 30° pentagon CELL opening + rim + hub/frame tubes, exact opening-plane capture, dynamic interior CELL motion/bounces and sleep at rest. No separate chamber: all 4 pollen queue on the ramp; feed requires **gate open AND transfer R4/R5 running**; a stopped launch wheel stalls the belted kicker and leaves pollen stuck at the kicker until spin-up; gate open with transfer stopped squeezes the stack at R4/R5; reverse transfer backs the stack up, reverse intake ejects. The R1–R3 opening is 76 mm wide and **POLLEN ONLY** (71.12 mm pollen fits; 91.95 mm NECTAR cannot enter); a 5th pollen physically fits under the front roller and triggers G407 unless code stops intake. The robot and loose balls collide with the CAD A-frame sheet-metal foot bars (`am-5878`), slanted legs, FLOWER cages, chassis, walls and each other. |
| **Failure modes** | Toggle in *Tuning & Failures*: turret hard stops & stall damage, intake jam, over-capacity/G407 (5th pollen physically loads), stuck-at-kicker when launch wheel is stopped, transfer roller rub with full stack + gate closed, gate-open/transfer-stopped squeeze, flower blade stick (back off and re-approach), shooter jam, battery brownout, collision stress, ball ricochet, realistic odometry (slip/IMU drift) and realistic Limelight (latency/noise/FOV/filtering plus dropouts, tag-ID misreads and wrong-CELL detections). |
| **Java runtime** | In-browser lexer/parser/interpreter for a practical FTC Java subset: `@TeleOp` / `@Autonomous` classes extending `LinearOpMode` (and iterative `OpMode`), `hardwareMap.get(...)`, motors (`setPower`, `setVelocity`, PIDF, encoders, directions), servos, `ColorSensor`, `Limelight3A`/`LLResult`, `GoBildaPinpointDriver`, `IMU`, `gamepad1/2`, `telemetry`, `ElapsedTime`, `sleep`, `waitForStart`, `opModeIsActive`. |
| **Editor** | CodeMirror 6 Java editor with multiple files, live compile-as-you-type, error line jumping, add/delete OpModes, autosave in `localStorage`. The simulator recompiles your Java into OpModes each edit. |
| **UI** | Driver Station (INIT / START / STOP / SKIP / RESET), match HUD (clock, phase, live score, RP progress), telemetry, Robot & Sensors readouts (real vs Pinpoint pose, Limelight simulated view, faults), event log, **shot & match log with CSV export**, on-screen virtual controller, keyboard + physical gamepad support, official FTC BIOBUZZ field sounds (GEARS match timer) + synthesized fallback cues, results screen, **Rules** interpretations modal, **Tests** scenario regression runner, in-modal **Calibration guide**. |

---

## Controls

The default `ByteKnightsTeleOp` maps **gamepad1**; the keyboard and the on-screen pad drive the same gamepad1 state. (Physical USB/Bluetooth gamepads use the standard FTC mapping via the Gamepad API; the virtual pad and keyboard can be used together.)

| Action | Keyboard | Gamepad |
|---|---|---|
| Drive / strafe (field-centric mecanum) | `W A S D` | Left stick |
| Rotate left / right | `←` / `→` | Right stick X |
| Intake in (R1–R3, pollen only, auto-stops at 4) | `Left Shift` | Right trigger |
| Intake + transfer reverse / out | `Left Ctrl` | Left trigger |
| Toggle magazine gate (open + transfer feeds) | `Space` | A |
| Cycle flower arm: UP 80° → DRIVE 73° → DOWN 0° blade | `F` | B |
| Toggle Limelight auto-aim | `R` | X |
| Toggle flywheels on/off | `G` | Y |
| Manual turret left / right | `Q` / `E` | LB / RB |
| Manual hood up / down | `↑` / `↓` | D-pad up / down |

The stowed flower arm (**UP 80 deg**) blocks the turret-mounted Limelight. Press `F` / `B` once to lower it to **DRIVE 73 deg** before enabling auto-aim (TeleOp telemetry shows `blocked: arm UP` until then).

The on-screen pad also has quick buttons (`Y·FLYWHEEL`, `R·AUTO-AIM`, `F·FLOWER ARM`, `⇧·INTAKE`). Keys are ignored while typing in the code editor. Editor/modals capture the keyboard.

Top bar: **MATCH / SANDBOX**, alliance **RED / BLUE**, start position, **CAD MESH / BOX MODEL**, camera (**Broadcast**, **Chase**, **Orbit (drag + wheel)**, **Top-down**, **Driver POV**), debug toggles (`DBG` footprint/velocity/odom marker, `TRAIL` ball trails, `TAGS` AprilTag wireframes, `LL` Limelight frustum + aim ray), pause, **Controls**, **Rules**, **Tests**, **Tuning & Failures** (contains the **Calibration guide** button), audio.

---

## Match mode

1. Pick alliance and a **Start position** (4 legal starts per alliance — red/blue mirrored: wall mid, bottom/top wall, and near the LOADING ZONE; robot rear is flush with the CAD perimeter glass, fully on its own half, clear of flowers and the LOADING ZONE). Switching alliance also selects the matching Red/Blue autonomous sample.
2. Choose an `@Autonomous` OpMode and press its **INIT**. (INIT runs your OpMode up to the first `waitForStart()` / `isStarted()` loop, exactly like the FTC Driver Station.)
3. Press **▶ START MATCH**. A 5-second pre-start countdown runs with the official `3, 2, 1, GO` audio clip, then **AUTO (0:30)** runs your Autonomous OpMode. At the end of AUTO, LEAVE and PARK are assessed.
4. **Transition (8 s)**: AUTO stops; the selected TeleOp is automatically INIT'ed (`preselectTeleOp` on the `@Autonomous` annotation takes priority; otherwise the TeleOp selected in the Driver Station). You can re-INIT manually or skip ahead during practice with **SKIP ▶**.
5. **TELEOP (2:00)** runs your TeleOp OpMode. NECTAR may not enter a FLOWER scoring volume until the last 60 s (`G410`); at the 1:00 mark all remaining NECTAR in the ALLIANCE AREA may also be entered (before then, 1 NECTAR unlocks per HIVE TIP — `G426`).
6. At 0:00 the match ends; all scoring elements/robots settle, then final CELL/FLOWER/GARDEN and TELEOP PARK scoring is evaluated. The results screen shows AUTO/TELEOP breakdown, per-flower table, RP progress/fouls. **Reset & INIT Auto** readies the next match.

### Rules implemented (TU15)

- **Scoring**: LEAVE 3 (AUTO, robot no longer touching perimeter wall — a robot staged flush but motionless does not earn LEAVE) · PARK 5 (AUTO + TELEOP, robot partially in own LOADING ZONE, including extended flower arm) · HIVE TIP 20 (own HIVE, scored when the pivot completes the tip; TIPs completed before TELEOP starts count as AUTO) · elements remaining in own upward-facing CELL 2 each at end of MATCH (including staged NECTAR if the HIVE was not tipped; tipping spills the old cell) · FLOWER elements **at least partially between the middle ring and top ring** 2 each when owned by your top-most qualifying NECTAR, plus bottom-qualifying-NECTAR bonus 5 (NECTAR entering a FLOWER before the last 60 s is still scored at the end but incurs G410 per NECTAR) · GARDEN elements 1 each at end of TELEOP, any alliance's pollen/nectar at least partially in the zone (including robot-carried elements in the infinitely tall zone).
- **HIVE TIP**: launching POLLEN/NECTAR into the upward-facing CELL of your own HIVE adds tipping weight. Default rule is the planner's **weight rule**: every element that actually landed in the up-facing CELL counts — **including the 3 staged NECTAR** staged there at field setup (§10.3.1; events print `incl. staged NECTAR`) — compared against `tipGrams` = **187 g** (POLLEN 0.055 lb = 24.948 g, NECTAR 0.091 lb = 41.277 g — so 3 pollen + 3 staged nectar = **198.7 g / 0.438 lb tips on the first 3 pollen**, while 2 pollen + 3 nectar = 173.7 g does *not*; 8 pollen = 199.6 g / 0.440 lb and 5 nectar = 206.4 g / 0.455 lb also tip, 7 pollen = 174.6 g does not). A legacy `units` rule (POLLEN 1.0 / NECTAR 1.5 vs `hiveTipThreshold` = 3.0) is still selectable in *Tuning & Failures*. Each tip unlocks 1 of the 5 NECTAR in your alliance area (human player enters via the **Enter NECTAR** sandbox tool / loading zone); launching into an opponent HIVE credits that alliance if it tips (opponent score not simulated). G417 is enforced for high-speed/repeated robot ramming of the HIVE structure (first hard hit = verbal warning, later one = MAJOR FOUL).
- **G402**: during AUTO the red side is field columns A–C and blue is D–F. In the Pedro Pathing frame (origin bottom-left, 0..141.5 in) the mid-line is x = 70.75 in: red is x < 70.75 in and blue is x > 70.75 in (internal physics is field-centred, x < 0 / x > 0). Entering the opposing ALLIANCE'S side of the FIELD during AUTO is simulated as a **G402 MAJOR FOUL** (once per match; logged with the offending side). The default Auto OpMode never crosses mid-field.
- **G410**: NECTAR entering a FLOWER scoring volume while more than 60 s remain in the MATCH (including AUTO/transition/early TELEOP) is a **MAJOR FOUL per NECTAR**; the placement still scores at the end. The top opening models the real 4 in diameter, and FLOWER stack heights use real POLLEN/NECTAR radii.
- **G407**: controlling more than 4 scoring elements (magazine + chamber + intake transit) → VERBAL WARNING, then at most **one MAJOR FOUL per MATCH** (YELLOW CARD if STRATEGIC). G408 warns on controlling opponent NECTAR and flags repeated control as YELLOW CARD if STRATEGIC.
- **RP**: SWARM ≥16 combined LEAVE+PARK points (alliance-wide in real FTC; solo robot max 13 → partner robot not simulated, shown for awareness) · POLLINATOR #1 4 tips · POLLINATOR #2 7 tips · WIN +3 / TIE +1 (opponent not simulated).
- **Fouls**: MAJOR FOUL = +20 to opponent, MINOR = +5 (tracked in results; opponent score not simulated).

Field setup matches §10.3.1 and the Onshape `am-5850 BIOBUZZ` assembly's placed game pieces (40 pollen + 16 nectar): 4 pollen per flower stacked at the CAD heights (16), 4 in each garden at the CAD positions, 4 preloaded in the robot + 4 in your loading zone for the absent partner, 8 in the opponent loading zone, 3 red + 3 blue nectar staged **contacting the back wall of the upward-facing CELL in a line against the side wall closest to the matching ALLIANCE AREA**, and 5 nectar per alliance area **physically staged in the two `am-5706 Artifact Tray`s outside the alliance walls** (the human-player Enter NECTAR action consumes a tray piece and drops it into the LOADING ZONE).

### Sandbox mode

No match clock, no scoring pressure (fouls are still detected and logged as sandbox warnings without penalty). Choose any compiled OpMode (`@TeleOp` or `@Autonomous`, linear or iterative), INIT/START/STOP, and use the tools:

- Spawn **pollen / red nectar / blue nectar** just ahead of the robot.
- **Load 4 pollen / 4 red nectar** into the magazine, **Clear magazine**, **Clear loose elements**.
- **Enter NECTAR (human player)** — respects the in-match NECTAR unlock rule; in sandbox it is always allowed and decrements alliance-area nectar.
- **Tip RED / BLUE hive** (practice the HIVE mechanism without points).
- **Clear faults** (jam, over-capacity, servo fault, brownout).
- **Teleport to left FLOWER** to practice scooping; the sandbox spawn list adds two practice starts beside the HIVE facing it. You can edit `ds.world.teleportRobot(x, y, heading)` from the browser console (or use the practice starts).

### Shot & match log (CSV)

Open the **Shot Log** tab in the right panel (or use the export buttons on the results screen). The simulator records every launch from the robot during match and sandbox runs:

- **Shots CSV** (`Export shots CSV` in the tab, or `Export Shots CSV` on the results screen for that run): `run, shot, t_s, phase, ball, target_hive, distance_m, rpm, hood_deg, speed_mps, aim_error_deg, yaw_scatter_deg, hood_scatter_deg, rpm_scatter, speed_scatter_pct, robot_speed_mps, predicted_chance, outcome, landed_hive, flight_time_s`.
  - `distance_m` is the horizontal distance from the CAD muzzle exit to the middle of your alliance's up-facing CELL opening at launch; `aim_error_deg` is the actual departure-velocity bearing minus the bearing to that opening centre (includes robot motion and launch scatter); the scatter columns are the random launch errors drawn by the physics model.
  - `predicted_chance` (0–1) is the actual-launch-state make-probability estimate (`shotChanceForLaunch`). It Monte-Carlo-samples the same uniform launch-scatter model as the live physics (`eHoodDeg, eHeadDeg, eRpm, eSpdPct`), using the real launch muzzle pose/yaw, hood angle, RPM, left/right wheel mismatch and robot velocity carry; it does not optimise aim/hood/RPM, so a moving or mis-aimed shot gets a lower chance. Empty if no estimate could be computed.
  - `outcome` is `SCORED` (entered an upward CELL and stayed), `BOUNCED_OUT` (entered then rebounded out of the opening), `MISSED` (hit the floor/robots, was collected, or the field reset before scoring), `WRONG_CELL` (entered the opponent's CELL), or `PENDING` while the ball is still in flight.
- **Calibration readout** (in the Shot Log tab): resolved shots with a prediction are compared as mean predicted chance vs actual make rate, overall and bucketed by distance (`< 1.2 m`, `1.2–1.8 m`, `≥ 1.8 m`) and RPM (`< 3000`, `3000–4000`, `≥ 4000`), plus the Brier score `mean((predicted − scored)²)` where lower is better.
- **Matches CSV** (`Export matches CSV`): one row per completed match with auto/teleop/total points, LEAVE/PARK, tips, fouls, CELL/GARDEN/FLOWER scoring, shots fired/scored/accuracy, mean predicted chance, Brier score, and RP flags.
- Logs are kept in memory for the browser session across resets (each reset starts a new `run`), capped at 2000 shots / 200 matches, and cleared by **Clear log** or a page reload.

### Make-chance gate & `ShotPredictor`

`ByteKnightsTeleOp` and `ByteKnightsAuto` only feed a ball when the estimated make chance is at least `SHOT_CHANCE_MIN` (default `0.70`). Both call the simulator host helper `ShotPredictor.chance(pxIn, pyIn, headingDeg, turretDeg, hoodPos, rpm, vxMps, vyMps, omegaDegS)`, which runs the same launch-scatter Monte-Carlo as `shotChanceForLaunch` against your alliance's currently raised CELL opening and returns 0–1. TeleOp computes Pinpoint field velocity/rotation from pose deltas, refreshes the estimate every 0.15 s while feed is requested, holds the gate closed below the threshold, and shows `ShotChance:` / `Feed:` telemetry (`held: chance x% < y%`). Auto evaluates the chance for its stationary shot solution before latching a burst and prints `chance x%` in its shoot telemetry. At positions where the raised CELL opening faces away from the robot (including the default Red left-wall mid start for the near CELL), the chance is correctly 0% and the gate stays closed until you drive to a shooting spot or tip the HIVE to the other CELL. This is a simulator helper — port the estimator to the real robot using your calibrated constants (or use shot-log data) and tune `SHOT_CHANCE_MIN` for your accuracy/cycle-time tradeoff.

### Realistic Limelight error modes

With **Realistic Limelight** enabled, the camera also models:

- **Dropouts** (`sensors.llDropoutRatePerS` events/s, duration `sensors.llDropoutS` scaled ±30 %): target briefly reports invalid (`tv=0`) like a lost tag lock.
- **Tag-ID misreads** (`sensors.llMisreadRatePerS` events/s, held `sensors.llGlitchHoldS`): the visible cluster is reported with a different tag ID from the same 4-tag family, resetting tracker state.
- **Wrong-CELL detections** (`sensors.llWrongCellRatePerS` events/s, held `sensors.llGlitchHoldS`): the pipeline reports another visible CELL cluster (opponent CELL or your lower CELL) — tx/ty/dist/tid all belong to the wrong CELL, so auto-aim can swing toward the wrong opening. If no decoy cluster is inside the camera FOV, the least off-axis decoy is used so the failure mode still occurs.
- Noise, latency (`llLatencyS`), FOV limits and internal target smoothing (`llTargetSmoothing`) continue to apply as before. All rates/durations are sliders in *Tuning & Failures*.

### Scenario regression runner (`Tests`)

The **Tests** button opens a modal that runs built-in deterministic checks on fresh `DriverStation` instances using the built-in sample OpModes and default tunables (it does not touch your current match, editor code or saved tuning). It reports PASS/FAIL, timing and detail for each scenario:

1. **Auto sample (Red left wall)** — runs `ByteKnightsAuto`, checks AUTO points ≥ 20, ≥ 4 shots, ≥ 50 % accuracy, predicted chance present on every shot, CSV header, and scores into the tipped far CELL.
2. **Auto sample (Blue right wall)** — mirrored `ByteKnightsAutoBlue` checks with Blue start/far-cell scoring.
3. **HIVE TIP flips up CELL** — tips the Red HIVE, checks the 0.45 s pivot swaps `upSide near → far` and the new upward CELL is raised.
4. **Limelight realistic glitches** — forces high realistic rates and checks dropouts, ≥ 2 tag IDs and wrong-CELL detections all occur.
5. **Actual-state predictor (moving vs still)** — checks `shotChanceForLaunch` is ≥ 80 % for a stationary shot at the Red audience-side spot and drops below 50 % with robot velocity carry.
6. **G407 over-capacity warning + major foul** — loads 5 elements in a match and checks the verbal warning plus exactly one G407 major foul.
7. **G410 early NECTAR major foul** — places NECTAR in a FLOWER with >60 s left and checks one G410 major foul while the FLOWER still scores.
8. **TeleOp gate fires + scores from a shooting spot** — teleports sandbox TeleOp to the Red audience-side spot, scripts arm/auto-aim/flywheel/feed, checks it locks, passes the chance gate, fires and scores.
9. **Match log + CSV export helpers** — runs an accelerated empty match and checks a `MatchRecord` plus both CSV builders (including `brier_score`).
10. **TeleOp shot-chance gate (default start)** — initializes/starts sandbox `ByteKnightsTeleOp` at the default left-wall start, scripts inputs, and checks the run stays error-free with `ShotChance:`/`Feed:` telemetry (gate holds at 0%).
11. **G402 AUTO cross-midfield major foul** — enters the Blue half during Red AUTO, checks one G402 major foul (+20 to the opponent), own score unchanged, and repeated crossings do not add extra fouls.
12. **Sandbox rule warnings do not become fouls** — over-capacity in sandbox logs the verbal warning and a sandbox no-penalty note with zero fouls.
13. **G407 exact capacity boundary** — exactly 4 controlled elements stays legal; adding a 5th triggers the warning and one G407 major foul.
14. **NECTAR unlock by HIVE TIP + final 60 s window** — locked early, 1 entry unlocked per HIVE TIP, remaining entries open in the last 60 s, and late NECTAR draws no G410.
15. **FLOWER bottom NECTAR bonus + ownership** — bottom-most qualifying NECTAR gives +5, top-most NECTAR owns the FLOWER for 2 pts per qualifying element, and a later opponent NECTAR denies ownership while keeping the bottom bonus.
16. **AUTO LEAVE + PARK and TELEOP PARK awards** — a robot clear of the wall inside its LOADING ZONE earns AUTO LEAVE +3, AUTO PARK +5, TELEOP PARK +5, and matching final record flags.
17. **Match end settlement, foul points & MatchRecord consistency** — fouls add points only to the opponent, a late CELL element scores +2, and the settled final score matches the recorded `MatchRecord` (points, fouls, cell/garden counts).

Programmatically, the same checks are exported from `src/sim/scenarios.ts` as `listScenarios()` / `runAllScenarios()`.

### TU15 rules interpretations & Q&A checklist

Open the **Rules** modal for the full table; the data lives in `src/sim/rules.ts`. Key readings and edge cases to confirm with the event Head Referee / official Q&A (not an official ruling):

| Rule / topic | Reference | Simulator implementation | Confirm with Q&A |
|---|---|---|---|
| Match format | TU15 game format | 30 s AUTO → 8 s transition → 2:00 TELEOP, 5 s countdown; lengths editable | Event/practice timing changes |
| Scoring values | TU15 scoring table | LEAVE 3, PARK 5, TIP 20, CELL 2, FLOWER 2 + bottom 5, GARDEN 1 | Current manual revision values |
| CELL includes staged NECTAR | §10.5.1 / §10.3.1 | Staged NECTAR count if the CELL is never tipped; tipping spills old cell | Official Q&A wording for staged elements |
| HIVE TIP weight rule | Planner / §10.3.1 | 187 g weight rule includes 3 staged NECTAR (3 pollen + 3 nectar = 198.7 g tips); legacy units rule selectable | Whether staged NECTAR count toward TIP weight / threshold |
| NECTAR unlock | G426 | 1 NECTAR per HIVE TIP before last 60 s (max 5); all remaining at 1:00 | Whether AUTO tips unlock TELEOP NECTAR |
| Early NECTAR in FLOWER | G410 | MAJOR FOUL per NECTAR, placement still scores | Per-element count and scoring |
| FLOWER ownership + bonus | §10.5.2 | Top-most qualifying NECTAR owns (2/element); bottom-most NECTAR +5; opponent can own/deny | Mixed-alliance stack wording |
| GARDEN scoring | §10.5.3 | Any alliance element at least partially in own GARDEN, 1 pt; robot-carried counts | Robot-carried/airborne elements |
| AUTO LEAVE | TU15 LEAVE | +3 if robot no longer touching perimeter wall; staged flush motionless earns 0 | Exact LEAVE criterion |
| PARK | TU15 PARK | +5 overlap own LOADING ZONE, including extended arm | Partial-overlap/arm allowance |
| AUTO opposing half | G402 | Red x<0 / Blue x>0; crossing logs one MAJOR FOUL per match | One-per-match cap / transient crossing |
| Element cap | G407 | >4 elements: VERBAL WARNING, then at most one MAJOR FOUL per match (YELLOW CARD if STRATEGIC noted in text) | Grace period / card escalation |
| Opponent NECTAR control | G408 | Warnings; repeated control notes YELLOW CARD if STRATEGIC; no point foul auto-assigned | Whether repeated G408 becomes major foul |
| HIVE contact / ramming | G417 | First hard hit warning, later MAJOR FOUL (YELLOW CARD if STRATEGIC) | Impact threshold / warning reset |
| Foul points | TU15 penalties | MAJOR +20, MINOR +5 to opponent; opponent score not simulated | Current points |
| Ranking points | TU15 RP | SWARM ≥16 LEAVE+PARK (solo max 13); POLLINATOR 4 / 7 tips; win/tie not simulated | RP thresholds / AUTO tips count |
| End-of-match settling | Per §10.5 | Final scoring waits for robot/balls/HIVE rest, capped at 3.0 s | Rest vs fixed grace period |

Not simulated: opponent robot/score and opponent-caused fouls, full card/disqualification effects, field-control/tournament timing, and endgame interactions beyond the implemented GARDEN/FLOWER volumes.

### Real-hardware calibration workflow

Every default is a CAD/manual estimate; the same guide is available in **Tuning & Failures → Calibration guide**. Work in this order and record measured values before resetting tuning:

1. **Servo endpoints & geometry** — Measure the physical turret/hood/gate/flower-arm range and speeds, then update `gate.closedPos/openPos/stopDeg/feedOpenThreshold`, `flowerArm.stowedPos/midPos/scoopPos`, `shooter.launchAngleMinDeg/MaxDeg`, `servos.hoodSafeMin/Max`, `turret.cmdMinDeg/cmdMaxDeg` and the servo slew rates. Verify direction/limits in the box/CAD view and telemetry.
2. **Drive, odometry & IMU** — Confirm motor directions, wheel radius/gearing and `pinpoint.setOffsets(139.5, 20.0, MM)`. Push 2 m straight by tape and tune `sensors.podWheelDiameterM`, `odomNoisePerM`, `odomSlipDuringAccel`, `imuDriftDegPerS` and `imuNoiseDeg` so Pinpoint pose matches the floor.
3. **Limelight & AprilTags** — On the Limelight set family `apriltag3_36h11_classic`, 82.55 mm tag size and upload a `public/fmaps/*.fmap` matching the current HIVE state (or the field map); filter to your alliance's raised CELL IDs. Lower the arm to DRIVE and confirm `LOCK tid ... dist ...`; adjust `sensors.cameraFwdM/LeftM/HeightM/PitchDeg`, FOV and the realistic noise/latency/dropout/misread/wrong-cell tunables from observed behavior.
4. **Shooter ballistics & shot log** — In Sandbox, load 4 pollen and shoot at known distances (1, 1.5, 2, 2.5 m) with fixed hood/RPM. Export the Shots CSV and tune `shooter.grip` (0.6–1.0), `liftCoef`, `dragCd`, `compressionM` and the error spreads (`eRpm/eHoodDeg/eHeadDeg/eSpdPct/eAeroPct`) until the calibration table's mean predicted % tracks actual %, buckets look unbiased, and the Brier score drops. Keep scatter settings honest — they drive both live physics and predicted chance.
5. **Feed, sensors & make-chance gate** — Verify `intake.sensorThresholdMm` counts each pollen once and stops at 4; measure gate/feed timings (`feedDelayS`, `feedIntervalS`). In TeleOp watch `ShotChance:`/`Feed:` and tune `SHOT_CHANCE_MIN`; port `ShotPredictor` to real hardware with calibrated constants.
6. **Validate matches** — Run **Tests**, then full Red/Blue AUTO and TELEOP matches; export the Matches CSV and compare `auto_pts`, `total_pts`, `tips`, `shots`, `accuracy_pct`, `avg_predicted_pct`, `brier_score`. Note any changed defaults in your engineering notebook; use **Reset tuning defaults** only after exporting your calibration values.

### FLOWER pickup & loose-ball interactions

- Each FLOWER starts with 4 pollen stacked in its cage. The intake does **not** directly eat pollen through the FLOWER side: drive the **flower arm DOWN (0° low ramp blade, servo 0.94 guess)** straight into the FLOWER nearly full depth with the intake running. The blade reaches under the bottom pollen; the robot body stops ~39 mm from the FLOWER (blade tip 165 mm ahead of the front roller, `scoopReachM = 0.364 m`), pollen drops through the bottom opening onto the tile between the flower and robot front, rolls 24–50 mm, and the running intake must catch it. Side alignment tolerance is ±40 mm GUESS (`flowerArm.sideToleranceM`). Holding the arm DOWN continues releasing pollen at an UNKNOWN rate modelled as 0.45 s/ball GUESS. The blade can stick occasionally on the back posts (`bladeStickProbability`, GUESS 0.08) — no pollen comes out until you back off and re-approach. Without intake the dropped pollen just rests in front of the robot. NECTAR blocks the bottom retrieval path and cannot enter the 76 mm intake.
- The arm UP 80° (0.06) is stowed; DRIVE 73° (0.14) is the driving/shooting pose that keeps the blade clear without being fully raised; DOWN 0° (0.94) is the low 316 mm wide blade (peak 29 mm, bottom 14 mm above the floor, 48° front face). NECTAR at the bottom blocks pollen retrieval; NECTAR is also too wide (~92 mm) for the pollen-only 76 mm intake opening.
- Free elements have full 3-D spin state: they roll/slide, bounce off the 30° CELL faces and rim, kite off hub/frame tubes and the A-frame foot bars, and can be driven into the perimeter wall — pinned between chassis and wall they compress out sideways along the wall instead of tunnelling out of the field. Balls launched into a CELL keep flying/bouncing inside it (floor, back wall, side walls, sloped roof, rim, other balls) and settle where physics leaves them.

---

## The Java OpModes

Five editable files ship by default (stored in `localStorage` key `biobuzz-sim-sources-v5`, editable in the **JAVA OPMODES** panel, with tabs for each file, a `＋` button for new files, and `↺` to restore defaults):

| File | Annotation | What it does |
|---|---|---|
| `ByteKnightsTeleOp.java` | `@TeleOp(name="ByteKnights TeleOp")` | Full driver control: **field-centric** mecanum drive, split intake R1–R3 / transfer R4/R5 (BRAKE; pollen-only 76 mm opening; stops at 4 using the colour sensor), gate + flywheel closed loop; firing opens the gate (0°→40°, clamped at the ~43° stop), waits ~0.14 s for gate travel, then runs transfer to feed (gate alone does not feed); TeleOp counts its shots with the feed interval and stops transfer when the gate closes. **Make-chance gate:** re-evaluates `ShotPredictor.chance(...)` every 0.15 s from Pinpoint pose deltas and only feeds when chance ≥ `SHOT_CHANCE_MIN` (default 0.70), showing `ShotChance:` / `Feed:` telemetry. Turret software limits **-72°..+170°** inside -76°/+174° hard stops; Limelight auto-aim targets the CELL opening centre (`TARGET_Z=1.508 m`, `OPEN_TAG_DY_M=0.1026 m`) using the CAD hood exit geometry and the 63.05° low-hood quartic fit (`requiredRpm`, grip 0.8, cl 0.10, 3 mm squeeze) recomputed for the new model; gate only opens when RPM is within 60 RPM and aim within 1.5°. Manual turret/hood, flower arm UP 80° → DRIVE 73° → DOWN 0°, telemetry. Starts TeleOp with **Limelight auto-aim ON** and the flower arm already in the DRIVE/SHOOT pose (camera clear), so tracking is live from the first TeleOp frame; X/R still toggles it. Seeds the held-ball counter with the 4 preloads. Limelight filters to own-alliance raised CELL tags. |
| `ByteKnightsAuto.java` | `@Autonomous(name="ByteKnights Auto (Red)", preselectTeleOp="ByteKnightsTeleOp")` | **Pedro Pathing** RED-half-only auto (Follower + PathBuilder + BezierCurve/BezierLine; every waypoint x < 70.75 in in the Pedro frame): LEAVE ? curved path to the audience-side RED shooting spot (15.75, 25.75) in ? Limelight auto-aim + spin-up ? latched burst opens gate, delays transfer ~0.14 s, runs R4/R5 to launch only 3 preloads (3 pollen + 3 staged NECTAR = 198.7 g ? **HIVE TIP +20**; the 4th preload stays in the magazine so the tipping HIVE is not hit again while it holds nectar) ? Pedro intake path sweeps the red GARDEN pollen (stops at 4 held from the colour sensor) ? curved path up the left of the HIVE to the far-side RED spot (30.75, 128.75) ? launches the 4 held pollen into the fresh far CELL ? Pedro path PARKS in the red LOADING ZONE (+5) = **28 AUTO points, 0 fouls**. Both shoot calls require `ShotPredictor.chance(...) >= SHOT_CHANCE_MIN` (0.70) before latching the burst. |
| `ByteKnightsAutoBlue.java` | `@Autonomous(name="ByteKnights Auto (Blue)", preselectTeleOp="ByteKnightsTeleOp")` | 180°-rotated **Pedro Pathing** BLUE mirror of the Red auto (primary start Blue Right wall mid, all x > 70.75 in): leave 3 + tip 20 + park 5 = **28 AUTO points, 0 fouls**; all post-tip CELL balls settle. |
| `MechanismTest.java` | `@TeleOp(name="Mechanism Test")` | Iterative (`OpMode`) sample to exercise each mechanism with A/B/X/Y and sticks: gate 0→40° (and gate+transfer feed test when flywheel ON), flower arm UP 80° / DRIVE 73° / DOWN 0°, separate intake R1–R3 and transfer R4/R5 BRAKE motors, turret sweep, flywheel. |
| `FaultDemo.java` | `@TeleOp(name="Fault Demo: Turret Overtravel")` | Deliberately commands the turret past its hard stops to demonstrate stall → fault modeling and the fault beacon. |

You can also start from the `＋` template (a minimal `LinearOpMode` with telemetry and `waitForStart()`), edit freely, and watch compile errors with line/column in the banner under the editor (click the error to jump to the line).

### Supported Java subset (practical cheat sheet)

- **Structure**: `package`, `import`, top-level `class` with optional `extends LinearOpMode` / `extends OpMode`, fields, methods, constructors, annotations `@TeleOp(name=..., group=..., preselectTeleOp=...)`, `@Autonomous(...)`; inner classes are not needed.
- **Types**: `int`, `double`, `boolean`, `String`, `char` (basic), arrays (1-D), Java Math (`Math.max/min/abs/sqrt/atan2/toRadians/toDegrees/sin/cos/tan/hypot/pow/floor/ceil/round`, `Math.PI`), `String.format`, `equals`, concatenation, `++/--`, compound assignment, ternary, casts `(int)`/`(double)`, `for`, `while`, `do-while`, `if/else`, `switch` (int/String), `break`/`continue`/`return`, `try/catch` (basic).
- **OpMode API**: `runOpMode()`, `init()` / `loop()` for iterative OpModes, `waitForStart()`, `isStarted()`, `opModeIsActive()`, `isStopRequested()`, `sleep(ms)`, `getRuntime()`, `telemetry.addLine/addData/update()`, `gamepad1` / `gamepad2` (`left_stick_x/y`, `right_stick_x/y`, `left_trigger`, `right_trigger`, `a/b/x/y`, bumpers, dpad, back/start/sticks as booleans).
- **Hardware** (`hardwareMap.get(Class.class, "name")`):
  - `DcMotor` / `DcMotorEx`: `setPower`, `getPower`, `setDirection(FORWARD/REVERSE)`, `setZeroPowerBehavior(BRAKE/FLOAT)`, `setMode(RUN_WITHOUT_ENCODER/RUN_USING_ENCODER/RUN_TO_POSITION/STOP_AND_RESET_ENCODER)`, `setVelocity(tps)`, `getVelocity()`, `setTargetPosition`, `getCurrentPosition`, `isBusy`, `setVelocityPIDFCoefficients(p,i,d,f)`, `setPositionPIDFCoefficients`, constants `DcMotorSimple.Direction`, `DcMotor.ZeroPowerBehavior`, `DcMotor.RunMode`.
  - `Servo`: `setPosition(0..1)`, `getPosition()`.
  - `ColorSensor`: `red()`, `green()`, `blue()`, `alpha()`, `enableLed(bool)`, `argb()`, `getLightDetected()`.
  - `Limelight3A`: `start()`, `stop()`, `setPollRateHz`, `getLatestResult()` → `LLResult` (`isValid()`, `getTx()`, `getTy()`, `getTid()`, `getTa()`, `getTs()`, `getBotpose()`/`getBotpose_MT2()` basic, `getPythonOutput()`).
  - `GoBildaPinpointDriver`: `update()`, `getPosition()` (`getX(DistanceUnit.INCH)`, `getY(...)`, `getHeading(AngleUnit.DEGREES)`), `getHeading()`, `resetPosAndIMU()`, constants; `IMU`: `initialize`, `getRobotYawPitchRollAngles()` (`getYaw(AngleUnit.DEGREES)`). **Pinpoint `getPosition()` reports the Pedro Pathing field frame**: origin at the bottom-left corner, 0..141.5 in on both axes, +x right, +y up, heading 0° = +x and positive CCW (90° = +y, 180° = -x, 270° = -y), matching `pedropathing.com/docs/pathing/reference/coordinates`. Internal physics stays field-centred metres; the sample OpModes subtract `70.75 in` when they need field-centred camera geometry.
  - `ElapsedTime.time()/milliseconds()/seconds()/reset()`, `Range.clip`, `LinearOpMode` constants (`DistanceUnit.INCH/CM/METER`, `AngleUnit.DEGREES/RADIANS`).
- **Pedro Pathing host API** (imports ignored as usual, common v2/v3 patterns supported): `Follower` + `Constants.create(hardwareMap)` / `FollowerBuilder.create(hardwareMap)...build()`; `new Pose(x, y, headingRad)` (also `x()/y()/heading()`, `getX()/getY()/getHeading()`), `PoseFactory.degrees()/radians().of(...)`, `new BezierLine(...)`, `new BezierCurve(...)`, `Paths.line(...)`, `Paths.curve(...)` (static-import `line`/`curve` also works); `follower.pathBuilder().addPath(...).setLinearHeadingInterpolation(a,b)/setConstantHeadingInterpolation(h)/setTangentialHeadingInterpolation()/setReversed(...).build()`; `follower.setStartingPose(pose)`, `followPath(path, holdEnd)`, `update()`, `isBusy()`, `getPose()`/`pose()`, `stop()`; `Timer`. All `Pose`/path coordinates use the Pedro Pathing frame (origin bottom-left, 0..141.5 in, +x right, +y up, heading radians CCW from +x). The follower reads/writes the simulated Pinpoint odometry (same frame), drives the real mecanum motor model and tracks Bezier/line paths with lookahead, heading interpolation and end-pose hold. `Constants` and config classes (`FollowerConstants`, `PathConstraints`, `LocalizerConstants`, `MecanumDrivetrain`, `PinpointLocalizer`, `Foresight`, ...) are accepted as host config objects.
- **Simulator shot helper**: `ShotPredictor.chance(pxIn, pyIn, headingDeg, turretDeg, hoodPos, rpm, vxMps, vyMps, omegaDegS)` → 0–1 estimated make probability for the commanded state against the alliance's raised CELL (px/py are Pedro corner-origin inches matching Pinpoint; used by `ByteKnightsTeleOp`'s `SHOT_CHANCE_MIN` gate; simulator-only helper, port to real hardware with calibrated constants).
- **Runtime errors** (undefined identifier, bad cast, etc.) show as OpMode errors in the Driver Station status, event log, and console log; outputs are killed.

The interpreter is intentionally a *practical subset* of Java, not a full compiler. Common FTC code patterns work as-is; if your real team code uses advanced Java features (generics, lambdas, external libraries, multiple classes per file, Road Runner, Ivy command scheduling), the simulator will report a compile error at the exact line — trim or adapt it for the sim. Notes: field tape and zone lines come from the official field CAD (red/blue gaffer tape lifted above the 0.25 mm STEP thickness so it is visible); physics walls use the CAD perimeter glass inner face (±1.7929 m) so starts and staged elements line up with the render; the A-frame robot colliders include the continuous CAD sheet-metal foot bars (`am-5878`) and interpolated slanted legs; a ball captured into a CELL keeps its arrival position/velocity/spin and is dynamically simulated (with interior wall/floor/roof/rim and ball↔ball bounces) instead of snapping to a scripted layout. All robot constants in the samples (`TICKS_PER_REV`, `SHOOTER_MAX_RPM`, `LL_PITCH_DEG`, `TAG_HEIGHT_M`, turret angles, hood range, gate positions, `TARGET_Z`, `SHOT_MPS_PER_RPM`, `AIM_HOOD_POS`, `OPEN_TAG_DY_M`, `CAM_AHEAD_OF_MUZZLE_M`, `requiredRpm()` fit, etc.) are derived from the CAD, manual and the HIVE Shot Planner model — **replace them with your measured robot values.**

### Hardware map names

| Name in `hardwareMap` | Device |
|---|---|
| `leftFront`, `rightFront`, `leftRear`, `rightRear` | Drive `DcMotorEx` (mecanum). Old aliases `frontLeft`, `frontRight`, `backLeft`, `backRight` still work. |
| `intake`, `transfer` | Split motors (no encoders): `intake` = R1–R3 intake, `transfer` = R4/R5 transfer (BRAKE default; reverse backs stack/ejects). Old aliases `intakeLeft`, `intakeRight` still work. |
| `launchLeft`, `launchRight` | Flywheel `DcMotorEx` (closed-loop velocity). Old aliases `shooterLeft`, `shooterRight` still work. |
| `turret` | Turret rotation `Servo` (0..1 → −154.6°..+252.6° command; hard stops −76°/+174°) |
| `hood` | Shooter hood `Servo` (0..1 maps to usable 62°..83° launch angle; CAD drawn lowest pose ~60°, actual servo endpoints UNKNOWN — calibrate) |
| `gate` | Magazine gate `Servo` (CAD plate 0° closed / 40° open / ~43° stop; servo values closed 0.12 / open 0.72 are **UNKNOWN calibration guesses**, clamped by `gateClampPos`) |
| `flowerArm` | Flower arm low blade `Servo` (CAD UP 80° / DRIVE 73° / DOWN 0°; servo values stow 0.06 / mid 0.14 / scoop 0.94 are **UNKNOWN calibration guesses**) |
| `pollenSensor` | `ColorSensor` (old alias `color` still works) — counts every pollen passing the intake throat; sensor is 90 mm behind the front roller (109 mm ahead of centre), 67 mm high, 48 mm right; active below threshold 30–40 mm GUESS (`sensorThresholdMm`, default 35; pollen passes at 14–20 mm) |
| `limelight` | `Limelight3A` — AprilTag tracking of the HIVE up-cell cluster (turret-mounted, CAD pitch 54° up, height 0.280 m, 0.155 m ahead of the turret centre) |
| `pinpoint` | `GoBildaPinpointDriver` — 2 odometry pod wheels + IMU; samples call `setOffsets(139.5, 20.0, MM)` with X = forward wheel, Y = sideways wheel. Simulator pose uses the Pedro field frame (origin bottom-left, 0..141.5 in, +x right, +y up, heading CCW 0° = +x). |
| `imu` | `IMU` (Control Hub IMU) |

Servo/hardware names are configurable in `src/sim/hardware.ts` if your Robot Controller config differs.

### Limelight `.fmap` maps (BIOBUZZ 2026–27)

Ready-to-upload Limelight AprilTag field maps are in `public/fmaps/` (also served at `/fmaps/...` from `dist/`):

| File | Contents |
|---|---|
| `biobuzz-red.fmap` | Red alliance HIVE tags, IDs **30–37**, initial rest state (red near CELL up) |
| `biobuzz-blue.fmap` | Blue alliance HIVE tags, IDs **38–45**, initial rest state (blue far CELL up) |
| `biobuzz-field.fmap` | All 16 BIOBUZZ HIVE tags, IDs **30–45**, initial rest state |
| `biobuzz-red-tipped.fmap` | Red tags after the red HIVE tips (+60° pivot, red far CELL up) |
| `biobuzz-blue-tipped.fmap` | Blue tags after the blue HIVE tips (−60° pivot, blue near CELL up) |
| `biobuzz-field-red-tipped.fmap` | All 16 tags: red tipped, blue rest |
| `biobuzz-field-blue-tipped.fmap` | All 16 tags: blue tipped, red rest |
| `biobuzz-field-both-tipped.fmap` | All 16 tags: both hives tipped |

All `.fmap` files use Limelight `type: "ftc"`, the official FTC field frame (origin at field centre; +X toward the audience, +Y from the Red wall toward the Blue wall, +Z up) — this is Limelight's MegaTag map convention, **not** the Pinpoint/Pedro frame. 3.6576 m × 3.6576 m field dimensions, family `apriltag3_36h11_classic`, and the manual's **82.55 mm (3.25 in)** tag size. Each fiducial transform is the standard 4×4 row-major matrix in metres whose columns are `[tag outward normal, tag printed-right, tag printed-up]` and whose translation is the tag centre. Tag poses were computed from the CAD-measured HIVE cell tag-board rectangles (432 × 127 mm, tilted 30° from horizontal, pivot height 1.11633 m, hive x = ±0.32385 m) plus the manual Figure 9-15 tag centerline/offsets (3.25 in tags at −6.5, −2.75, +2.75, +6.5 in from sticker centre; tag centerline 0.25 in above board centre) and the manual Figure 9-16/9-17 mounting rotation (sticker bottom edge toward field centre), cross-checked against the official AprilTag production art IDs and order. The tipped-state files apply the same rigid HIVE ±60° rotation about the CAD pivot axis that the simulator uses (`TAG_CLUSTER_THREE`, `src/sim/world.ts`). The simulator's rendered stickers also use the same measured geometry.

Upload the chosen `.fmap` through the Limelight web interface / Limelight Map Builder upload control (Map Builder's download/upload uses this exact JSON schema).

**Dynamic switching during a match:** Limelight can accept a new map at runtime via its REST API (`POST http://<limelight-ip>:5807/upload-fieldmap` with the `.fmap` JSON as the request body); see `/docs/docs-limelight/apis/rest-http-api`. In practice:
- A HIVE tip rotates **all 8 tags on that alliance's HIVE** rigidly, so there are 4 full-field states (red tipped yes/no × blue tipped yes/no) and 2 states per alliance-only map.
- The robot has to know the exact tip state. Your own HIVE tip timing is predictable from your own shot; the opponent's HIVE can tip from opponent actions you cannot directly observe, and during the ~0.45 s swing neither discrete map is correct.
- Uploading a replacement map mid-match is not a zero-latency hot-swap — expect a brief window of stale/invalid MegaTag pose while the new map loads, and do not block the OpMode loop with network I/O (do the HTTP POST on a worker thread).
- For robust BIOBUZZ play, **Pinpoint odometry/IMU should be the primary localization source**, and the Limelight should be used for *targeting* (`tx/ty/tid/ta` and target-space pose, which do not depend on the field map) to aim at the raised CELL. Use the static `.fmap` for pre-match/initial MegaTag verification/reset, before any HIVE has tipped.
- If you do rely on Limelight field localization, switch to the appropriate state map when a HIVE tips and consider `fiducial_id_filters_set` to ignore tags whose HIVE state is uncertain, or reject MegaTag updates when the reported pose disagrees with odometry.

---

## Robot model, physics & failure modes

### CAD → GLB

The shipped robot visuals come from the full Onshape assembly export `ByteKnights V4 2026-27.glb` (504 MB, ~50M effective triangles, 434k glTF primitives, Draco-compressed, Z-up CAD frame). `tools/convert_robot.mjs` converts it offline in ~25 s into five compact GLBs in the **robot-local sim frame**:

- `public/models/robot_static.glb` — frame, side plates, ramp/front plate, intake (rollers, hubs, belts, gears), electronics, odometry pods, deck/funnel, turret drive, gate, flower servo/chain/pivots (~125k tris, 4.1 MB).
- `public/models/robot_wheels.glb` — complete drivetrain running gear: 4 GripForce mecanum wheels + rollers + gears/hubs (~28k tris, 0.86 MB).
- `public/models/robot_turret.glb` — everything that yaws on the turret ring: shooter side plates, base, launch wheels/belts, kicker, Limelight camera, guides, wires, gate, turret ring gear — expressed relative to the turret pivot (axis at forward −56 mm, height 255 mm) (~41k tris, 1.3 MB).
- `public/models/robot_hood.glb` — `Hood <1>` sub-assembly, relative to the hood hinge (forward −40.5 mm, height 349.5 mm) so the real hood tilts when the hood servo moves (~9k tris, 0.30 MB).
- `public/models/robot_arm.glb` — `Flower Arms and Blade <1>` (both arms, blade pieces, 312 mm shaft), relative to the flower-arm shaft axis (forward 81 mm, height 125 mm); the CAD rest pose is the stowed 60° position (~5.6k tris, 0.20 MB).

How the conversion works (`tools/convert_robot.mjs`):

- **Frame**: GLB `(x, y, z)` metres → robot-local `(0.199 − y, z, −x)` = `(forward, up, −left)`; identical to the old STEP recipe (`sim forward = (199 − CAD_Y)/1000`, up = `CAD_Z/1000`, left = `CAD_X/1000`). Wheels measure 104 mm dia., wheelbase 232 mm, track 274 mm — matches `src/sim/config.ts`.
- **Filtering**: whole fastener sub-assemblies (`*Screws*`, nuts, washers) are dropped, as are leaf parts named screw/bolt/nut/washer/shim/bearing/spacer/standoff/collar/pin or `M4 x …`, and any occurrence whose world bbox diagonal is < 9 mm. This cuts 50M → 36M effective triangles / 535 unique meshes.
- **Decimation**: per material bucket, vertices are welded on a 0.05 mm grid keyed by a normal-direction bin (hard CAD edges stay split), then simplified with `meshoptimizer`'s permissive simplifier (`simplify(..., ['Permissive'])`) to a size-aware budget: `renderedBudget = clamp(100 + 460·(diag/0.1 m)^1.25, 190, 1500)` triangles per occurrence, divided by the instance count, minimum 56 per unique mesh. Final: ~209k rendered triangles total (static 125k + wheels 28k + turret 41k + hood 9k + arm 5.6k).
- **Materials**: 44 Onshape colours → sRGB→linear `baseColorFactor`; BLEND materials keep their opacity; metallic/roughness are heuristics by colour (coloured parts painted/plastic, grey >0.6 painted aluminium, dark parts rubber/plastic). Double-sided as in the source GLB.
- **Animated parts**: `src/render/view.ts` parents the arm GLB to a pivot under `cadStatic` at `(0.081, 0.125, 0)` and rotates it by `armAngle − 1.05 rad` (stowed pose = 0), and the hood GLB to a pivot under `cadTurretHolder` at `(0.0155, 0.0945, 0)` (robot-local hinge minus turret axis) driven by the hood servo tilt. When the full CAD is loaded the old procedural roller/hood/gate/arm accents are hidden (`full: true` in `setCadAssets`), so the real CAD parts are the only visuals.

To regenerate:

```powershell
npm install --prefix .work\gltftools @gltf-transform/core @gltf-transform/extensions draco3dgltf meshoptimizer
node --max-old-space-size=8192 .work\gltftools\convert_robot.mjs "ByteKnights V4 2026-27.glb" public/models
```

(The script imports those packages via `.work/gltftools/node_modules`; run it from that directory or copy the four packages next to it. `tools/convert_robot.mjs` is the same file.) Set `ROBOT_DEBUG=1` to print the per-part triangle report. If the GLB files are missing, the sim falls back to the **BOX MODEL** automatically.

Legacy: `tools/build_cad.py`, `tools/build_turret_fast.py` and `tools/merge_turret.py` build the older three-GLB robot (partial per-assembly STEP exports from `ByteKnights V4 2026-27/`) using OpenCascade + pyfqmr. They are kept for reference but are no longer the shipped models; the old GLBs are backed up in `.work/old_robot_models/`.

### Field CAD → GLB

The field visuals are built from the official field assembly `field-cad-step.step` (root `am-5850 BIOBUZZ`, 33.6 MB, 95 top-level components / 1077 occurrences) by `tools/build_field.py` (OCP XDE → tessellate → weld → decimate → GLB, ~40 s):

- `public/models/field_core.glb` (~53k tris, 0.9 MB) — 36 soft tiles, centre A-frame (incl. its two white `am-5877 ACM Panel` / `am-5883 Panel Sticker` signs), **complete `am-0481b` RevB perimeter** (24 `am-2556a` FTC rails with rivet holes, 12 clear `FTC Field Side Glass 11in` panels, 16 corner-hinge halves, panel links, mid-section straps, `NewStrapClip`s and 32 quick-release pin bodies/rings), two artifact trays and all red/blue gaffer-tape floor markings (loading zones, gardens, alliance areas). Note the old build filter accidentally skipped every part with `rivet`/`clip`/`field panel fastener` in its name — that removed the rails, corner hinges, clips and pins; the filter now only drops true hardware fasteners (screws, nuts, washers, pop rivets, bearings, spacers).
- `public/models/hive_blue.glb`, `hive_red.glb` (~20k tris, 0.34 MB each) — the full hive (goal pivot brackets/axle/dampers + both cell assemblies: coloured ribs, white skins, churros, basket, AprilTag boards). Each hive is split into `rot_*` meshes (the two swinging cells, parented to the animated pivot) and `sta_*` meshes (fixed goal-pivot hardware, mounted at the hinge height on the A-frame).
- `public/models/flower.glb` (~4.8k tris, 0.09 MB) — one Flower Assembly in its own axis-centred frame, instantiated at the four CAD-measured flower axes (`fieldCadAxis()` in `src/sim/field.ts`) and rotated to face its wall.

### Ball CAD → GLB

The scoring elements use the real STEP meshes from the project folder:

- `am-5851_yellow Pollen.STEP` → `public/models/pollen.glb` (25.6 KB, ~650 verts, radius 35.56 mm)
- `am-5852_red Red Alliance Nectar.STEP` → `public/models/nectar_red.glb` (34.6 KB, ~900 verts, radius 45.97 mm)
- `am-5852_blue Blue Alliance Nectar.STEP` → `public/models/nectar_blue.glb` (34.6 KB, ~900 verts)

`tools/build_balls.py` (OCP XDE STEP read → tessellate 0.18 mm / 0.28 rad → weld → `pyfqmr` decimate → recentre → export GLB with double-sided PBR material) builds all three in ~15 s:

```powershell
python tools/build_balls.py
```

The GLBs are exported at true CAD size (metres). At load time `SimView.setBallAssets()` bakes each mesh, recentres it and normalises it to **unit radius**, because every ball mesh is drawn with `mesh.scale = b.r` — pollen and nectar are hollow dimpled shells with finger holes, so `DoubleSide` material is used and free balls visibly tumble with their simulation spin (`wx/wy/wz`).

Coordinate system: the field CAD is already Y-up with X along the field length and Z along the field width, so three.js world coordinates are simply `(CAD X, CAD Y, CAD Z) / 1000` metres — i.e. CAD X = sim x (audience-right), CAD Z = −sim y (away from audience), CAD Y = up. Hive GLBs are expressed relative to their hinge `(hiveDef.x, 1.1163 m, 0)`; flower geometry is relative to the top-opening axis `(-594.2 mm, −1728.25 mm)` of `Flower Assembly <1>`.

Details handled at export/load time:

- **Colours**: XDE sRGB colours are converted to linear `baseColorFactor` (tiles 0.216 → charcoal rubber; grey 0.791 → painted/anodized metal with reduced metalness at load). CAD fasteners, cable ties, rivets, bearings and small spacers are filtered out; parts entirely below the tile floor (under-tile brackets) are dropped.
- **Decimation**: per-prototype size-aware triangle caps plus a hybrid quadric (pyfqmr) / vertex-clustering decimator. The hive ribs and flower layers are watertight CAD meshes whose original 30–70k triangles stall pure quadric simplification; clustering first brings them to a few hundred triangles with no visible loss at field scale.
- **Glass**: the 12 `FTC Field Side Glass 11in` panels are exported in a separate `glass` mesh and rendered with a subtle transparent material.
- **Soft-tile floor**: the decimated CAD tile slab (`dark_0.22` / sanitised `dark_022`) looked blotchy and jagged, so `setFieldCadAssets` skips it and draws a clean 6×6 foam-tile mat instead (`makeCadTileTexture`: charcoal `#1f2226` base, per-tile shade variation, interlock seams, bevels, foam speckle). The tiles sit at the CAD floor height (top y ≈ 0) above the dark arena apron.
- **Transparent hive cells**: the hive cell skins (`rot_metal_0.79`) are re-materialed at load as tinted clear polycarbonate (opacity 0.24, `depthWrite: false`, double-sided, roughness 0.12, slight alliance tint) so pollen/nectar balls inside the cells are visible; the coloured ribs (`rot_color_*`) and white AprilTag boards stay opaque.
- **AprilTag Clusters**: the CAD `Goal April Tag` parts are the white 431.8 × 127 mm sticker strips on the cell bottoms; the 4-tag cluster stickers are drawn onto those boards from the CAD-measured board centres and normals (tilted 30° from horizontal) using the **real AprilTag 36h11 bitmaps** for IDs 30–45 (`src/render/tags36h11.ts`, decoded from the AprilRobotics/apriltag-imgs 36h11 PNGs). Sticker artwork uses the official 3.25 in tag size, the −6.5 / −2.75 / +2.75 / +6.5 in tag-centre spacing, the 2.75 in-from-bottom tag centerline, printed alliance strip, and the manual's bottom-edge-toward-centre rotation (near cells upright, far cells rotated 180° in-plane). In the audience view the tags read as Manual Figure 9-17: red audience 34 35 36 37, red scoring 33 32 31 30, blue audience 38 39 40 41, blue scoring 45 44 43 42. The two sloped A-frame panels also carry a procedural **BIOBUZZ** panel sticker (approximating the Onshape `BIOBUZZ_Panel_Resized.png` blob, which is not anonymously downloadable).
- **Robot carried pollen**: `rampPoint()` in `src/sim/world.ts` places the queue on the CAD-measured ramp before the gate (robot-local metres): `(-0.040, 0.189)`, `(-0.002, 0.129)`, `(0.055, 0.086)`, `(0.122, 0.062)`, plus overcapacity slots `(0.188, 0.036)` / `(0.254, 0.020)` — corresponding to cadder packed spacing behind the front roller at 199 mm (no separate chamber). The ball past the gate waits at the kicker throat `(axisFwd + 0.016, 0.298)` until the launch wheel reaches `minLaunchRpm`.
- **Cell animation & physics**: `src/render/view.ts` keeps the sim's cell pivot animation, places the cell ball groups at the CAD cell centres (blue near `y −0.10, z +0.355`, far `y +0.26, z −0.275`; red mirrored), and hides the old procedural hive/flower/field meshes when CAD assets load. If any field GLB is missing the procedural field is used as fallback. CELL balls are no longer repacked by a scripted renderer layout: `src/sim/world.ts` initializes the **3 staged NECTAR in a line against the side wall closest to the matching ALLIANCE AREA, contacting the back wall** (manual §10.3.1, in the CELL-local frame used by `hiveCellFrame()`), then simulates every ball entering the upward CELL in world coordinates with the same quadratic-drag/spin-lift flight model and spin-coupled `bounceBall()` impacts against the floor, back wall, side walls, sloped pentagon roof, rim/frame, and other CELL balls. Balls sleep once genuinely at rest, and any ball that rebounds back out of the opening plane becomes free again and drops out of the CELL count. Rendering reads the live simulated world positions/spin directly, and HIVE spills preserve the balls' positions and momentum while adding the tipping impulse.

```powershell
python tools/build_field.py            # all four GLBs (~40 s)
python tools/build_field.py field_core # optional subset of groups
```

### Physics highlights

- **Drivetrain**: mecanum wheel force diagonals (45° rollers), per-wheel motor torque curve vs. back-EMF using battery voltage, tire slip force limited by traction (normal load × µ × roller factor), 12 sub-steps per tick, yaw inertia and brake/float zero-power behavior. Wheel directions are the standard FTC mecanum convention (`+forward` all wheels; strafe/turn combinations per the sample's `driveMecanum`). Odometry pods read the true pose through the Pinpoint model.
- **Battery**: open-circuit voltage, internal resistance, smoothed sag, current draw from motor torque and servo load; brownout below 7.2 V (fault) affects available power.
- **Flywheel**: motor/flywheel dynamics using the planner shooter model: motor preset (goBILDA 6000 rpm, gear 1:1, 2 motors on the same shaft, 72 mm launch wheel with 5 steel discs), flywheel inertia, stall torque curve/back-EMF, PIDF via `setVelocity(tps)`; each shot removes a share `dip` of wheel speed; voltage sag can be toggled; mismatch between left/right RPM degrades exit speed/yaw. Cadder correction: the second 32 mm kicker wheel is belted at half launch speed in the same direction and only turns with the launch motors; the ball leaves the hood at CAD exit height/ahead, grip is the biggest GUESS (0.6–1.0 slider, default 0.8); with no separate chamber a stopped launch wheel leaves the ball stuck at the kicker and blocks feeding until spin-up.
- **Ballistics**: exit speed = average flywheel RPM × `vPerRpm` × mismatch factor × speed error, where `shooterModel()` uses `kv = grip × (top fraction = 0.5) × squeeze factor` (default grip 0.8, 3 mm squeeze → ≈0.001483 m/s per RPM); launch elevation = hood angle (62–83°) + noise; launch origin from CAD hood exit geometry `height = 349 - 70.5×cos(hood) mm`, `ahead = 70.5×sin(hood) mm`; 3-D flight with quadratic drag Cd 0.45 + topspin lift cl 0.10 (pulls down), gravity, spin-coupled bounces, robot/ball/A-frame collisions. Balls enter the tilted 30° pentagon CELL through the exact opening plane and remain dynamically simulated inside (8 sub-steps, walls/floor/back/roof/ball-ball, sleep at rest). Live shot noise uses the planner eHoodDeg/eHeadDeg/eRpm/eSpdPct/eAeroPct settings.
- **HIVE**: bi-stable tip animation (pivot rotation + settle wobble) triggered when the weight of balls launched into the up-facing CELL reaches `tipGrams` (default 187 g) or the legacy unit threshold; spills the old cell preserving each ball's simulated position/velocity plus an opening-normal tipping impulse, clears the new up cell; the HIVE TIP +20 and nectar unlock are awarded when the tip completes (AUTO if completed before TELEOP starts, otherwise TELEOP); G417 ramming warning/foul applies to hard robot contact with the frame (including the floor foot bars and slanted legs); AprilTag clusters updated to the up-facing side and visible to the Limelight. The tuning modal can independently lift either HIVE (`redHiveLiftM` / `blueHiveLiftM`) and flip which side faces up (`redUpSide`, `blueUpSide`), rebuilding the solids live.
- **Limelight**: turret-mounted camera (CAD: 0.155 m ahead of the turret centre, 0.280 m above floor, pitched 54° up; FOV 54.5°×42°) sees the AprilTags on the up-facing CELL; the sample aims at the opening centre (`OPEN_TAG_DY_M = 0.1026 m` farther from mid-field) with `TARGET_Z = 1.508 m` (cadder opening centre). Auto/TeleOp solve RPM with the quartic fit for the 63.05° low hood using the CAD muzzle exit geometry and cam-ahead offset `CAMERA_FWD - 70.5×sin(hood) mm`; the sim filters Limelight targets to your alliance raised CELL tags. Realistic mode adds latency, Gaussian bearing/distance noise, internal smoothing, dropouts, tag-ID misreads and wrong-CELL detections (which can target an opponent/lower CELL cluster). The stowed flower arm (UP 80 deg) **blocks the Limelight** per the programmer sheet; the auto sample motors to DRIVE 73 deg before aiming and TeleOp telemetry reports `blocked: arm UP`. Robot & Sensors tab shows a simulated Limelight view; `LL` debug draws the frustum + aim ray.
- **Color sensor**: reads pollen passing the intake throat (RGB + alpha); mounted 90 mm behind the front roller, 67 mm high, 48 mm right; pollen passes 14–20 mm away and counts when below the configurable threshold (30–40 mm GUESS; default 35).
- **Servos**: speed-limited slewing (hood ~0.4 s full travel, gate ~0.12 s 0..40°, flower arm ~0.3 s up/down; actual servo endpoints/directions are UNKNOWN calibration guesses exposed in the tuning modal). Gate plate is clamped to the ~43° physical stop; turret is speed-limited (loaded slew 250°/s GUESS, 580°/s no-load MATH) with -76°/+174° hard stops and stall/damage detection. Samples keep software limits 4° inside the stops (-72°/+170°).

### Tuning & Failure Modes

The **Tuning & Failures** modal edits live simulation parameters (persisted in `localStorage` `biobuzz-sim-tuning-v4`) and carries **full parity with the HIVE Shot Planner configuration**: robot mass/drive/free speed/stall torque/traction/lateral grip/roller efficiency/intake; shooter details (motor preset, motor count, gear ratio, flywheel inertia, compression, efficiency, second-wheel speed, exit forward/lateral, robot size, spin direction, voltage sag toggle, recovery rate, launch height, planner ball POLLEN/NECTAR/Both, hood mode + range/fixed angle, flywheel mode + top/fixed RPM, ball diameter/mass/drag coefficient, lift coefficient, air density, gravity scale); planner ball/air (`ballD`, `ballM`, `cd`, `lift`, `cor`, `mu`); how far off things get (`eHood`, `eHead`, `eRpm`, `eSpd`, `ePos`, `eField`, `eAero` — each ± covers 19 shots in 20); moving while shooting (`speed`, `rot`, `lead`, direction mode/angle, velocity/rotation/release-time errors); burst/match (`burstN`, `burstGapS`, `reloadS`, `driveSpeedInS`); field & HIVE (independent red/blue up side — covers the planner's "Other HIVE same/opposite" and also flips live, HIVE lift heights, tip rule and 187 g threshold). The right column shows a live **Planner shot-chance** readout for the robot's current position: it solves the best hood/RPM (or uses your fixed hood/flywheel), checks that a robot of `robotSize` fits at that spot, Monte-Carlo-samples the planner error, moving-while-shooting, aero, burst dip/recovery and HIVE tolerances, and reports a match-cycle estimate from `reloadS`/`driveSpeedInS`/`burstGapS`. The live sim physics still uses the robot's exact pose, real velocities and real mechanisms — planner-only what-if conditions affect the estimate/readout, not the drive physics. Also includes turret hard stops/slew/stall time, hood-gate servo speed, Limelight noise/latency, odometry slip/IMU drift, AUTO/TELEOP/countdown lengths, plus boolean failure toggles:

- `enforceTurretStops` — commanding past the hard stops stalls the servo at the stop.
- `turretStallDamage` — holding on the stop >0.7 s faults the servo (output disabled, red beacon, fault logged).
- `shooterJam` — shooter chamber jam timer; note cadder: with launch wheel stopped, pollen also realistically sticks at the kicker blocking feed until wheel spin-up.
- `intakeJam` / `overCapacity` — intake jams (clear by reversing either roller); a 5th/6th pollen physically packs under the front roller and triggers G407 verbal warning then at most one major foul per match unless code stops intake. Transfer running with a full stack + gate closed logs roller-rub warning; gate open + transfer stopped squeezes the stack at R4/R5.
- `brownout` — low battery + high current triggers brownout throttling.
- `collisionDamage` — high-speed wall impacts disturb mechanisms/slip odometry.
- `ballBounce` — full ricochet physics (disable for simpler ball paths).
- `odometryRealistic` — wheel-slip scale error, noise, IMU drift on Pinpoint.
- `limelightRealistic` — latency/noise/FOV/filtering plus configurable dropouts (`llDropoutRatePerS`, `llDropoutS`), tag-ID misreads (`llMisreadRatePerS`), wrong-CELL detections (`llWrongCellRatePerS`) and glitch hold time (`llGlitchHoldS`).

All numeric defaults are guesses reconstructed from CAD geometry + the manual, not measured robot data — tune them in the modal or in `src/sim/config.ts`.

---

## Programmer sheet alignment (V4_PROGRAMMER_SHEET_NEW.md, Dec 30 2026)

This sheet is for the real robot's code and marks uncertain values CHECK. The simulator mirrors its wiring/controls/limits without treating CHECK values as measured facts:

- **Config names:** samples use the sheet's names - `leftFront`, `rightFront`, `leftRear`, `rightRear`, `launchLeft`, `launchRight`, `intake`, `transfer`, `pollenSensor`. Old names remain accepted as aliases so existing OpModes still compile/run.
- **Odometry:** samples call `pinpoint.setOffsets(139.5, 20.0, DistanceUnit.MM)`; simulator offset defaults corrected to forward 139.5 mm / sideways 20 mm (X = forward pod, Y = sideways pod).
- **Limelight occlusion:** the flower arm blocks the turret camera when stowed all the way UP (80 deg). TeleOp shows `blocked: arm UP`; lower to DRIVE 73 deg before auto-aim. Autonomous samples start with the arm UP (legal start), then move to DRIVE 73 deg before the first shot.
- **Starting config guards:** match start warns if the flower arm is not stowed UP or the turret is past +148 deg left (too long for the starting zone).
- **Shooting table is CHECK, not baked into physics:** the sheet's 0.5-2.2 m hood/RPM table was derived with 21.2 g pollen and must be redone with the weighed pollen (AndyMark lists 0.055 lb = about 25 g, which the simulator uses). The sim samples keep the calibrated 63.05 deg solver verified by Auto scoring; the table is a starting point for real-robot tuning after weighing a real pollen.
- **Launch-motor directions:** the sheet warns the two motors share one shaft - remove belts and verify each direction at low power before running them together. The sim defaults both FORWARD; change `launchLeft`/`launchRight` directions if the real wiring spins them opposite.
- **Other sheet rules already modeled:** pollen-only intake, 4-element cap/G407, split BRAKE intake/transfer, gate delay/feed interlock, stopped-wheel kicker stall, hood 62-83 deg, gate 0/40 deg with ~43 deg stop, turret +174/-76 deg stops, flower arm UP 80 / DRIVE 73 / DOWN 0.

## Cadder V4 corrections (CAD/MATH vs GUESS/UNKNOWN)

The mechanism/physics/sample updates were reconciled against cadder's `V4_SIM_ANSWERS-1.md`. **CAD/MATH** values are implemented as defaults; **GUESS** values remain named tunables/sliders in *Tuning & Failures*; **UNKNOWN** values are explicitly labelled calibration guesses rather than asserted facts.

| Area | Implemented CAD/MATH | Tunable GUESS / UNKNOWN (do not treat as measured) |
|---|---|---|
| Intake / transfer | `intakeLeft` = R1–R3 intake (no encoder), `intakeRight` = R4/R5 transfer (no encoder, geared opposite); both default **BRAKE**; 76 mm opening is **pollen-only**; sensor 90 mm behind front roller, 67 mm high, 48 mm right; 4 queue on ramp before gate (no separate chamber), 5th pollen physically fits under front roller. No direct FLOWER-mouth capture. | jam probability, sensor threshold 30–40 mm, colours, exact roller compliance. |
| Gate / feed | Gate plate 0° closed, 40° open, ~43° physical stop; feed needs gate open **and** transfer running; gate open + transfer stopped squeezes at R4/R5; transfer rub warning with gate closed/full stack; stopped launch wheel leaves ball stuck at kicker (kicker belted 0.5× to launch motors). | servo endpoints/direction (closed 0.12 / open 0.72), gate slew, feed delay 0.12 s, feed interval 0.40 s, roller-rub tolerance. |
| Shooter / hood | 72 mm launch wheel, 2× goBILDA 6000 rpm 1:1 same shaft, 5 steel discs, top half-speed surface; hood usable 62–83° (CAD lowest pose ~60°); exit height = 349 - 70.5×cos(hood) mm, ahead = 70.5×sin(hood) mm; topspin lift ±0.10; drag 0.45; 3 mm squeeze. | grip 0.6–1.0 (default 0.8), lift coefficient, sag/recovery, feed timings, exact aero/compression. |
| Flower arm | One Axon MAX MK2 chain 1:1: UP 80°, DRIVE/SHOOT 73°, DOWN 0°; blade 316 mm wide × 50 mm deep, peak 29 mm, bottom 14 mm above floor, 48° front face; blade tip 165 mm ahead of front roller (199+165=364 mm); robot body ~39 mm from flower fully in; drops bottom pollen on tile and rolls 24–50 mm; intake must catch it; hold-down can release several pollen. | servo endpoints/direction (0.06 / 0.14 / 0.94), servo speed, side tolerance ±40 mm, drop rate 0.45 s/ball, blade-stick chance 8%, exact drop/roll dynamics. |
| Turret / Limelight | Servo 1° → turret 1.165°, 350° servo → 407° turret, usable stops -76°/+174°, zero straight; turret centre 40.45 mm behind drive centre; loaded slew 250°/s GUESS (580°/s no-load MATH); camera 155 mm ahead turret centre, 280 mm high, pitch 54° up, FOV 54.5°×42°; Pinpoint pod offsets (139.5, 20.0) mm. | software limit margin (samples -72°/+170°), loaded slew, stop positions until tested on real robot, servo calibration. |
| Robot / drivetrain | Width 342–344 mm, start length 434 mm, height 442 mm, 104 mm mecanum wheels, wheelbase 232 mm, track 280 mm, 12:1 500 rpm no-load, ball masses 0.055 lb pollen / 0.091 lb nectar. | robot mass 12 kg working GUESS; traction/roller efficiency/current limits. |

Samples were updated accordingly: `ByteKnightsTeleOp` uses split intake/transfer BRAKE motors, gate-delayed transfer feeding, -72°/+170° turret limits, 62–83° hood, 63.05° auto hood with new quartic `requiredRpm` fit and dynamic `camAheadOfMuzzle(hood)`; `ByteKnightsAuto` / `ByteKnightsAutoBlue` run Pedro Pathing with latched gate+transfer bursts (only 3 preload shots at the start so the nectar-filled HIVE tips cleanly; the 4th preload stays in the magazine), delayed transfer, garden sweep stopping at 4 held from the colour sensor, and new shot constants; `MechanismTest` exercises the gate+transfer interlock and new arm positions. Headless verification: Red and Blue auto both score **28 (leave 3 + park 5 + tip 20), 0 fouls / 0 G407 over-capacity** (magazine capped at 4 total after the 3-shot start burst), with all CELL balls settled; cadder mechanism tests cover pollen-only intake/nectar block, 5th pollen overcapacity/G407, gate+transfer feed, stuck-at-kicker, transfer reverse, flower blade drop/catch, hold-down rate, blade-stick failure and 40° gate clamp.

---

## Project layout

```
index.html / src/main.ts        entry: loads GLBs, starts DriverStation + 3D view + input/audio + UI
src/sim/config.ts               tunables, defaults, servo mappings, geometry constants
src/sim/field.ts                field layout, flowers, hives, loading zones, gardens, starts
src/sim/hardware.ts             motor/servo/sensor hardware map definitions
src/sim/robot.ts                drivetrain, mechanisms, servos, battery physics
src/sim/world.ts                field state, ball physics, intake/shooter/hive logic, rules & scoring
src/sim/plannerChance.ts        planner Monte-Carlo + actual-launch-state make-chance estimator
src/sim/shotLog.ts              shot/match records, stats, calibration and CSV export helpers
src/sim/rules.ts                TU15 rule interpretations + Q&A checklist (Rules modal)
src/sim/scenarios.ts            deterministic scenario regression checks (Tests modal)
src/runtime/java/*              Java lexer, parser, AST, interpreter, host interface
src/runtime/ftc/hosts.ts        FTC SDK host emulation (hardware, telemetry, gamepads)
src/runtime/ftc/runtime.ts      Driver Station state machine, OpMode lifecycle, match clock
src/runtime/ftc/samples.ts      default Java OpModes (TeleOp, Auto, Mechanism Test, Fault Demo)
src/render/view.ts              Three.js scene: field, hives, flowers, balls, CAD/box robot, cameras, overlays
src/ui/input.ts                 keyboard / Gamepad API / virtual pad
src/ui/audio.ts                 WebAudio cues
src/ui/app.ts                   Driver Station UI, editor, tabs, modals, results screen
src/style.css                   UI styling
serve.mjs                       static production server
tools/build_cad.py              offline robot STEP → GLB converter
tools/build_field.py            offline field STEP (XDE) → GLB converter (field_core, hive_red/blue, flower)
tools/build_balls.py            offline ball STEP → GLB converter (pollen, nectar_red, nectar_blue)
public/models/*.glb             generated robot + field + ball CAD meshes
public/fmaps/*.fmap             Limelight field maps: red/blue/full field, rest + tipped HIVE states
```

### Headless testing tips

- `npm run typecheck` (`tsc --noEmit`) and `npm run build`.
- The app exposes `window.__sim = { ds, view, input, audio, app, tunables }` for console/browser debugging. For example, run an entire AUTO instantly:
  ```js
  const { ds } = window.__sim;
  document.getElementById('btn-init-auto').click();
  ds.startMatch();
  for (let i = 0; i < 60 * 45; i++) ds.fixedStep(1 / 60);
  console.log(ds.matchState, ds.world.computeScore());
  ```
  Note: calling `ds.fixedStep` in a tight loop while the animation loop is also running advances the world twice as fast (fine for testing); real matches run at a fixed 60 Hz step.
- Java OpModes run deterministically at the 60 Hz fixed step with `dt = getRuntime()` delta.
- Run the built-in scenario checks from the **Tests** modal, or from the console: `const { runAllScenarios } = await import('/src/sim/scenarios.ts'); console.table(runAllScenarios());` (dev server). `src/sim/scenarios.ts` exports `listScenarios()` and `runAllScenarios()`, each using fresh `DriverStation` instances with the built-in sample code and default tuning.

### Known limitations / notes

- **Shot/match log is session-only**: records are held in memory (not `localStorage`) and are lost on page reload; export the CSVs you want to keep.
- **Make-chance predictor / `ShotPredictor`** uses the simulator's launch-scatter model and known field/CELL geometry (the host helper reads the current alliance's raised CELL). `ByteKnightsTeleOp`'s gate is therefore a simulator demo of the threshold strategy; on real hardware port the estimator with calibrated robot constants. `predicted_chance` in the shot log still uses the real commanded launch state, mismatch and robot velocity.
- **Solo robot only**: the partner robot, opponent robots, and human players (other than the sandbox enter-nectar button) are not simulated. RP WIN/TIE and alliance-wide SWARM are shown for reference; a solo robot's max LEAVE+PARK is 13 points.
- **Java subset**: not a full JVM. See the cheat sheet above; simulation is single-threaded cooperative (`sleep`, ticks, `waitForStart`). Pedro Pathing and a practical FTC Java subset are supported; Road Runner, lambdas/generics, external jars and multi-class-per-file layouts are not.
- **CAD fidelity**: meshes are decimated for real-time web rendering. The robot is built from the full Onshape assembly export (`ByteKnights V4 2026-27.glb`, 504 MB) by `tools/convert_robot.mjs`; wheels are static (no wheel-spin animation in CAD mode) and the gate plate does not animate separately (gate is part of the turret GLB; box mode still animates it). Robot colours/materials are approximations derived from the CAD appearance colours. The master GLB (504 MB), old master STEP (703 MB) and field STEP (33.6 MB) are never loaded in the browser; all are converted offline. The field CAD uses the official model's own colours (black perimeter rails, light-gray painted frame/skins, coloured hive ribs/flowers, red/blue tape); the tile slab and hive skins are replaced procedurally as described above; decimation removes small hardware (screws, nuts, washers, pop rivets, cable ties, bearings) while keeping structural rails/hinges/pins and leaves the CAD cell openings approximate — gameplay colliders come from the manual dimensions in `src/sim/field.ts` plus the CAD-measured A-frame foot-bar/leg geometry (continuous `am-5878` sheet-metal foot bars along x = ±0.603 m, y = ±0.4946 m, and slanted legs interpolated from the foot bars toward the pivot). The procedural BIOBUZZ panel sticker and real 36h11 tag bitmaps replace the Onshape PNG blobs, which require Onshape authentication to download.
- **Field layout**: flower axes were updated to the CAD-measured top-opening positions (within ~4.5 cm of the manual nominal coordinates); hives, tape lines, loading zones, gardens, trays, perimeter and tiles all come directly from the field CAD. The LIMELIGHT/rule geometry still uses the manual-derived cell opening height (`cellOpeningZ` average 59.55 in) rather than per-cell CAD rims.
- **Game rule interpretations** are documented in `src/sim/rules.ts` (shown in the **Rules** modal) and implemented in `src/sim/world.ts` (`computeScore`, `startTip`, `ballIntoFlower`, `addFoul`). TU15 wording on CELL scoring was implemented literally ("any POLLEN and/or NECTAR left in an upward-facing CELL" includes the 3 NECTAR staged there if the HIVE is never tipped). The Rules modal lists the manual references and the edge cases to confirm with event Q&A; adjust the rule constants in `src/sim/world.ts` if your event's Q&A differs.
- **Loading zones/alliance areas**: the CAD gaffer tape markings show the red loading zone on the left wall at sim y +0.61…+1.19 m and blue on the right wall at sim y −1.19…−0.61 m, with the gardens in the opposite corners (red −x/−y, blue +x/+y) and the ALLIANCE AREA rectangles taped on the venue floor outside the perimeter. The scoring rectangles in `src/sim/field.ts` use the manual's nominal 11 × 23 in loading zone and 23 × 2 in garden dimensions, which sit within ~3 cm of the CAD tape centre-lines.
- **Turret limits**: CAD servo mapping is -154.6°..+252.6° (Axon MAX MK2 350° servo × 3.2 overdrive / 2.75:1 turret => ~1.165° turret per servo degree, ~407° turret travel) while the mechanical stops are -76° right / +174° left; samples clamp software limits to -72° / +170° (4° inside) per cadder guidance. Adjust `TURRET_CMD_*` and `turret.*` for your calibrated horn/zero.
- **Performance**: robot GLBs ~6.7 MB total (static 125k + wheels 28k + turret 41k + hood 9k + arm 5.6k tris) plus field GLBs ~1.7 MB (field_core 53k + hives 2 × 20k + flower 4.8k tris); renders smoothly on integrated GPUs at 60 fps. Lighting uses a dimmed studio environment (exposure 0.95) so the CAD colours read correctly. If you edit the robot GLB or field STEP, re-run `tools/convert_robot.mjs` / `tools/build_field.py`.
- **Audio** starts after the first click/keypress (browser autoplay policy). Match mode uses the official FTC BIOBUZZ field sound files from the GEARS match timer (`https://www.gears.org.in/timers/ftc.html`, stored in `public/audio/sounds/`): pre-match countdown clip, Cavalry Charge at AUTO start, buzzer x3 + "Drivers, pick up your controllers" at AUTO end, 3-2-1 in the transition, 3 bells at TELEOP start, wind chimes at 1:00 remaining, train whistle at 0:20, 3-second end buzzer, and the abort foghorn when RESET stops a live match. The default pre-start countdown is 5 s so the countdown clip's GO lands on AUTO start. Sandbox mode uses only gameplay cues.
- **Editor autosave** keeps your Java and tuning in `localStorage`; use `↺` in the Java panel to restore the shipped samples if you break something.
