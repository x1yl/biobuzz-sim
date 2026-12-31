// BIOBUZZ TU15 rule interpretations as implemented by the simulator.
// Every row is a deliberate reading of the manual text; items marked in `confirm` are
// edge cases worth checking with the event's Head Referee / official Q&A before relying
// on them for strategy. This is a simulator aid, not an official ruling.
export interface RuleInterpretation {
  rule: string;
  ref: string;
  implementation: string;
  confirm: string;
}

export const RULES_INTERPRETATIONS: RuleInterpretation[] = [
  {
    rule: 'Match format',
    ref: 'TU15 game format',
    implementation:
      '30 s AUTO → 8 s transition → 2:00 TELEOP, 5 s pre-start countdown. Auto/TeleOp/transition lengths and countdown are editable in Tuning & Failures.',
    confirm: 'Event-specific timing / practice mode changes.',
  },
  {
    rule: 'Scoring values',
    ref: 'TU15 scoring table',
    implementation:
      'AUTO: LEAVE 3, PARK 5, HIVE TIP 20. TELEOP: PARK 5, HIVE TIP 20, upward-CELL element 2 (end of MATCH), FLOWER scoring-volume element 2 each when owned, bottom NECTAR bonus 5, GARDEN element 1 (end of MATCH).',
    confirm: 'Verify the TU15 scoring table values with the current manual revision.',
  },
  {
    rule: 'CELL scoring includes staged NECTAR',
    ref: 'Manual §10.5.1 / §10.3.1',
    implementation:
      'FINALE scoring counts every POLLEN/NECTAR left in your upward-facing CELL, including the 3 NECTAR staged there at field setup if the HIVE is never tipped. Tipping spills the old cell and empties the new up-cell.',
    confirm: 'Official Q&A wording for staged NECTAR in an untipped CELL.',
  },
  {
    rule: 'HIVE TIP weight threshold',
    ref: 'Planner weight rule; TU15 HIVE TIP / §10.3.1',
    implementation:
      'Default rule is weight: launched elements that land in your upward CELL (including the 3 staged NECTAR) are counted against 187 g. POLLEN 24.948 g, NECTAR 41.277 g → 3 pollen + 3 staged NECTAR = 198.7 g tips; 2 pollen + 3 NECTAR = 173.7 g does not. Legacy units rule (POLLEN 1.0 / NECTAR 1.5 vs 3.0) remains selectable.',
    confirm: 'Whether staged NECTAR count toward TIP weight and the exact event threshold.',
  },
  {
    rule: 'NECTAR unlock / last 60 s',
    ref: 'G426',
    implementation:
      'Before the last 60 s of the MATCH, 1 NECTAR in the ALLIANCE AREA unlocks per completed HIVE TIP (up to 5). At 1:00 remaining, all remaining NECTAR may be entered. Entry before unlock is blocked.',
    confirm: 'Whether AUTO-period tips unlock NECTAR in TELEOP (sim counts all tips this MATCH).',
  },
  {
    rule: 'Early NECTAR in FLOWER',
    ref: 'G410',
    implementation:
      'NECTAR entering a FLOWER scoring volume with more than 60 s left in the MATCH is a MAJOR FOUL per NECTAR; the NECTAR still scores at the end of the MATCH.',
    confirm: 'Per-element foul count and whether the early placement still scores.',
  },
  {
    rule: 'FLOWER ownership + bottom bonus',
    ref: 'Manual §10.5.2',
    implementation:
      'Elements at least partially between the middle ring and top ring qualify. The top-most qualifying NECTAR determines the owning alliance (2 pts per qualifying element for that alliance). The bottom-most qualifying NECTAR earns +5 for its alliance. Opponent NECTAR can own a FLOWER and deny your points.',
    confirm: 'Mixed-alliance stacks: top-most owner and bottom-bonus reading.',
  },
  {
    rule: 'GARDEN scoring',
    ref: 'Manual §10.5.3',
    implementation:
      'Any alliance’s POLLEN/NECTAR at least partially inside your GARDEN counts 1 pt each at the end of MATCH. The zone is infinitely tall, so robot-carried elements inside the GARDEN footprint count.',
    confirm: 'Whether robot-carried / airborne elements in the GARDEN count in TU15.',
  },
  {
    rule: 'AUTO LEAVE',
    ref: 'TU15 LEAVE',
    implementation:
      'LEAVE +3 is awarded at the end of AUTO if the robot is no longer contacting the perimeter wall. A robot staged flush and motionless does not earn LEAVE.',
    confirm: 'Exact LEAVE criterion (touching wall vs leaving starting tile).',
  },
  {
    rule: 'PARK + LOADING ZONE',
    ref: 'TU15 PARK / LOADING ZONE',
    implementation:
      'PARK +5 (AUTO or TELEOP) when the robot footprint overlaps its own LOADING ZONE, including the extended flower-arm allowance.',
    confirm: 'Partial-overlap / arm-overhang allowance.',
  },
  {
    rule: 'AUTO opposing-half crossing',
    ref: 'G402',
    implementation:
      'Red side = field columns A–C (x < 0), Blue = D–F (x > 0). Entering the opponent half during AUTO logs one G402 MAJOR FOUL per MATCH.',
    confirm: 'One-foul-per-match cap and whether transient crossing is also penalized.',
  },
  {
    rule: 'Element control cap',
    ref: 'G407',
    implementation:
      'Controlling >4 scoring elements (magazine + chamber + intake transit) triggers a VERBAL WARNING, then at most one MAJOR FOUL per MATCH (text notes YELLOW CARD if STRATEGIC). A 5th pollen physically fits under the front roller so code must stop intake.',
    confirm: 'Warning grace period and whether strategic yellow-card escalation affects RP / disqualification.',
  },
  {
    rule: 'Opponent NECTAR control',
    ref: 'G408',
    implementation:
      'Pushing/herding opponent NECTAR logs a G408 VERBAL WARNING; repeated control logs a warning that a YELLOW CARD applies if STRATEGIC. No point foul is auto-assigned for G408.',
    confirm: 'Whether repeated G408 becomes a major foul / card in all cases.',
  },
  {
    rule: 'HIVE contact / ramming',
    ref: 'G417',
    implementation:
      'High-speed or repeated robot ramming of the HIVE frame/legs logs a VERBAL WARNING on first hard contact, then a MAJOR FOUL (YELLOW CARD if STRATEGIC). Normal element launches do not trigger it.',
    confirm: 'Impact threshold and warning reset per MATCH.',
  },
  {
    rule: 'Foul point value',
    ref: 'TU15 penalties',
    implementation:
      'MAJOR FOUL = +20 to the opponent, MINOR FOUL = +5. The opposing alliance is not simulated, so fouls are tracked and shown but not added to an opponent score.',
    confirm: 'Current season major/minor values.',
  },
  {
    rule: 'Ranking points (RP)',
    ref: 'TU15 RP',
    implementation:
      'SWARM needs ≥16 combined LEAVE+PARK points (solo robot max is 13, shown for awareness). POLLINATOR #1 = 4 HIVE TIPs, POLLINATOR #2 = 7 HIVE TIPs. WIN +3 / TIE +1 are not simulated because there is no opponent robot.',
    confirm: 'RP thresholds and whether TIPs from AUTO count toward POLLINATOR.',
  },
  {
    rule: 'Match-end settling',
    ref: 'Per §10.5 / TU15',
    implementation:
      'Final CELL/FLOWER/GARDEN, TIP and TELEOP PARK scoring is evaluated after robots and elements come to rest. The sim waits for rest (robot, balls, HIVE tip animation) and caps settling at 3.0 s.',
    confirm: 'Whether all elements must be fully at rest or a fixed grace period applies.',
  },
];

export const RULES_NOT_SIMULATED: string[] = [
  'Opponent robot, opponent alliance score, and opponent-caused fouls (solo-robot simulator).',
  'Full card/disqualification effects beyond logged warnings and fouls.',
  'Endgame / field element interactions beyond the implemented GARDEN and FLOWER scoring volumes.',
  'Driver-station connectivity, match replay, and official tournament timing/field-control rules.',
];
