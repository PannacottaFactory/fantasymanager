import type { ArenaConditionId } from '../../data/config/arena.ts';
import type { Attributes } from '../../data/attributes.ts';
import type { ElementId, Line, RoleId, SizeClass } from '../../data/schema.ts';
import type { Stance, Talk, Team, TeamOrders } from '../model.ts';

export type Side = 0 | 1;
export type CombatantState = 'active' | 'bench' | 'ko' | 'fled' | 'withdrawn';

export interface ActiveEffect {
  id: string;
  /** Rounds left (stun: turns lost). Permanent passives use a huge value. */
  remaining: number;
  /** Remaining absorption for shields. */
  shieldHp?: number;
  sourceId?: string;
  /** Stacks of a stacking effect (poison doses, chill charges). */
  stacks?: number;
}

export interface Combatant {
  id: string;
  side: Side;
  name: string;
  speciesId: string;
  size: SizeClass;
  elements: ElementId[];
  flying: boolean;
  role: RoleId;
  line: Line;
  stance: Stance;
  /** Effective attributes (traits applied). */
  attrs: Attributes;
  traits: string[];
  /** Basic attacks + equipped skills: everything it may use in this match. */
  abilities: string[];
  /** Multiplier on what the creature's role does, from its role fit (≈0.85–1.15). */
  roleFactor: number;
  /** The role is one of the species' natural roles. */
  naturalRole: boolean;
  /** Bonds with stablemates in this match: friend or rival (from the creatures' relations). */
  bonds: Record<string, 'friend' | 'rival'>;
  /** Hidden ability 1–200 (used by AI "strongest" target and ratings). */
  ability: number;
  injuryProneness: number;
  /** Fatigue (0–100) the creature carried into the match. */
  preFatigue: number;
  cooldowns: Record<string, number>;
  maxHp: number;
  hp: number;
  maxStamina: number;
  stamina: number;
  /** Stamina at the start of the match (less than the max when it came in tired). */
  startStamina?: number;
  morale: number;
  effects: ActiveEffect[];
  state: CombatantState;
  guarding: boolean;
  /** Hit bonus from the side's best leader this round ((leadership − 10) × hit.perLeadership, 0 for the leader). */
  led?: number;
  exhaustedAnnounced: boolean;
  lowHpRageUsed: boolean;
  /** Substituted out (or replaced after a KO). */
  replaced: boolean;
  enteredRound: number | null;
  leftRound: number | null;
  damageDealt: number;
  lastDamageElement: string;
  /** Uses of limited abilities (`charges`) so far in the match. */
  uses?: Record<string, number>;
  /** Momentum: blows in a row landed on the same target by its momentum abilities. */
  streak?: { target: string; n: number };
  /** Round in which its blood scent last gave it an extra action. */
  rushRound?: number;
}

/** Static info about every creature in the match (for commentary, UI and report). */
export interface RosterEntry {
  id: string;
  side: Side;
  name: string;
  speciesId: string;
  role: RoleId;
  line: Line;
  maxHp: number;
  maxStamina: number;
  starter: boolean;
  traits: string[];
  abilities: string[];
}

export interface MatchSetup {
  seed: number | string;
  teams: [Team, Team];
  /** Arena condition (weather, hour) — none on an ordinary day. */
  arena?: ArenaConditionId;
}

export interface SubstitutionDecision {
  outId: string;
  inId: string;
  /** Role the substitute plays (default: the one it was given on the bench, its best role). */
  role?: RoleId;
  /** Line it takes (default: the line of the creature it replaces). */
  line?: Line;
  /** Individual order it comes on with (default: the one it had on the team sheet). */
  stance?: Stance;
}

export interface BreakDecision {
  substitutions?: SubstitutionDecision[];
  orders?: TeamOrders;
  lineChanges?: { id: string; line: Line }[];
  stanceChanges?: { id: string; stance: Stance }[];
}

export type MatchMethod = 'ko' | 'points';

export interface MatchOutcome {
  winner: Side;
  method: MatchMethod;
  rounds: number;
  /** Judges' score: % of the opponents' total health removed. */
  score: [number, number];
}

export interface CombatantSnapshot {
  id: string;
  hp: number;
  stamina: number;
  morale: number;
  state: CombatantState;
  line: Line;
  effects: string[];
  /** Stacks of stacking effects (only those above 1). */
  stacks?: Record<string, number>;
  /** Rounds before each ability can be used again (only abilities on cooldown). */
  cooldowns: Record<string, number>;
}

export type AttackKind = 'melee' | 'ranged' | 'spell';

export type MatchEvent =
  | { type: 'matchStart'; round: 0; teams: [string, string]; snapshot: CombatantSnapshot[]; arena?: ArenaConditionId }
  | { type: 'roundStart'; round: number }
  | {
      type: 'attack';
      round: number;
      actor: string;
      target: string;
      ability: string;
      kind: AttackKind;
      hit: boolean;
      damage: number;
      crit: boolean;
      elementMult: number;
      absorbed: number;
      targetHp: number;
      /** Id of the creature originally targeted when a guard intercepted the blow. */
      interceptedFrom?: string;
      aoe: boolean;
      flank: boolean;
      healed?: number;
      /** Execution bonus applied (target was low on health). */
      execute?: boolean;
      /** Pack: allies that had already hit the target this round (when it raised the damage). */
      pack?: number;
      /** Struck from camouflage (bonus damage, the attacker is revealed). */
      ambush?: boolean;
      /** Chain: n-th leap of a chain ability to another enemy. */
      chain?: number;
      /** Riposte: a counter-attack to a melee attack. */
      riposte?: boolean;
      /** Charmed: the actor struck one of its own allies. */
      charmed?: boolean;
      /** The blow hit a mirror image (this effect lost a stack) instead of the target. */
      decoy?: string;
      /** The target should have fallen but an undying effect kept it at 1 health. */
      undying?: boolean;
      /** Momentum: blows in a row already landed on this target (each one added to the damage). */
      momentum?: number;
      /** The target drinks this element: it healed this much instead of taking damage. */
      drank?: number;
    }
  /** Grasp or toss: `target` was moved to `line`. */
  | { type: 'displace'; round: number; actor: string; target: string; ability: string; line: Line }
  /**
   * Damage passed on to another creature: `shelter` (a guardian takes part of a blow on the ally it shelters, `via`),
   * `echo` (strings: a blow on `via` echoes onto `target`) or `burst` (`actor` fell and its swarm bursts out).
   * `actor` is the creature credited with the damage.
   */
  | { type: 'splash'; round: number; actor: string; target: string; amount: number; hp: number; cause: 'shelter' | 'echo' | 'burst'; via?: string }
  /** Tempo: `shift` rounds added to (or taken off) the cooldowns of `target`, whose cooldowns are now `cooldowns`. */
  | { type: 'tempo'; round: number; actor: string; target: string; ability: string; shift: number; cooldowns: Record<string, number> }
  /** Blood scent: `actor` knocked out a foe and acts again at once. */
  | { type: 'frenzy'; round: number; actor: string }
  /** A ward on `target` blocked `effect` (or a tempo when `effect` is null) laid by `by`; one stack of `ward` spent. */
  | { type: 'warded'; round: number; target: string; by: string; ward: string; effect: string | null }
  /** Beneficial effects torn off `target` (and passed to the actor when `stolen`). */
  | { type: 'dispel'; round: number; actor: string; target: string; ability: string; removed: string[]; stolen?: boolean }
  /** Sacrifice: the user paid `amount` of its own health. */
  | { type: 'sacrifice'; round: number; actor: string; ability: string; amount: number; hp: number }
  /** Thorns (or a spell mirror when `spell`): `actor` (the one hit) sends `amount` back to `target` (the attacker). */
  | { type: 'thorns'; round: number; actor: string; target: string; amount: number; hp: number; spell?: boolean }
  /** Metamorphosis: `actor` takes its true form (`effect` = the new permanent effect). */
  | { type: 'transform'; round: number; actor: string; effect: string }
  /** Stamina drained from `target`. */
  | { type: 'drain'; round: number; actor: string; target: string; ability: string; amount: number; stamina: number }
  | { type: 'heal'; round: number; actor: string; target: string; ability: string; amount: number; targetHp: number }
  | { type: 'buff'; round: number; actor: string; ability: string; targets: string[] }
  | { type: 'debuff'; round: number; actor: string; ability: string; targets: string[]; affected: string[] }
  /** Stamina paid for an action (before it resolves). `ability` is null for a guard. */
  | { type: 'spend'; round: number; actor: string; ability: string | null; cost: number; stamina: number; cooldown: number }
  | { type: 'guard'; round: number; actor: string }
  | { type: 'rest'; round: number; actor: string; gained: number }
  | { type: 'hesitate'; round: number; actor: string }
  | { type: 'flee'; round: number; actor: string }
  /** Turn lost; `effect` says why (stunned, frozen). */
  | { type: 'stunned'; round: number; actor: string; effect?: string }
  | { type: 'showboat'; round: number; actor: string }
  | { type: 'disobey'; round: number; actor: string; ordered: string; chose: string }
  /** `stacks` = total stacks after this application (stacking effects only). */
  | { type: 'effectApplied'; round: number; target: string; effect: string; source?: string; stacks?: number }
  /** Harmful effects removed by a purifying ability. */
  | { type: 'cleanse'; round: number; actor: string; target: string; ability: string; removed: string[] }
  | { type: 'effectTick'; round: number; target: string; effect: string; amount: number; hp: number }
  | { type: 'effectExpired'; round: number; target: string; effect: string }
  | { type: 'enrage'; round: number; actor: string; reason: 'lowHp' | 'allyKo' | 'friendKo'; friend?: string }
  /** Touched by grace: a creature of a side in trouble rises above itself (effect `graced`, stamina and morale set). */
  | { type: 'grace'; round: number; actor: string; reason: 'trailing' | 'outnumbered'; morale: number; stamina: number; hp: number }
  | { type: 'exhausted'; round: number; actor: string }
  | { type: 'moraleShift'; round: number; side: Side; reason: 'leader'; actor: string }
  | { type: 'ko'; round: number; target: string; by?: string }
  /** A creature knocked out gets back up: a one-time passive (`effect`, skeleton) or an ally's ability (`by`, `ability`). */
  | { type: 'revive'; round: number; target: string; effect: string; hp: number; by?: string; ability?: string; stamina?: number }
  | { type: 'injury'; round: number; target: string; injuryId: string; weeks: number }
  | { type: 'roundEnd'; round: number; snapshot: CombatantSnapshot[] }
  | { type: 'break'; round: number; index: number }
  | { type: 'substitution'; round: number; side: Side; outId: string; inId: string; role: RoleId; line: Line }
  | { type: 'ordersChanged'; round: number; side: Side; orders: TeamOrders; /** Orders before the change (absent in old replays). */ before?: TeamOrders }
  /** A manager's team talk (before the match, at each break), with the morale / stamina it gave back. */
  | { type: 'teamTalk'; round: number; side: Side; talk: Talk; changes: { id: string; morale: number; stamina: number }[] }
  | { type: 'matchEnd'; round: number; winner: Side; method: MatchMethod; score: [number, number] };

export type MatchEventType = MatchEvent['type'];

export interface PostMatchCreature {
  creatureId: string;
  fatigueGained: number;
  injuries: { injuryId: string; weeks: number }[];
  played: boolean;
}

export interface MatchResult {
  seed: number;
  teams: [{ id: string; name: string }, { id: string; name: string }];
  roster: Record<string, RosterEntry>;
  events: MatchEvent[];
  outcome: MatchOutcome;
  decisions: { round: number; side: Side; decision: BreakDecision }[];
  postMatch: PostMatchCreature[];
}

export type BreakDecider = (combat: import('./combat.ts').Combat, side: Side) => BreakDecision;
