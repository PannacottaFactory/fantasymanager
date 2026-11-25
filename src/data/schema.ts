/**
 * Shapes of static game data (bestiary, traits, abilities…).
 * Files in src/data only DECLARE data with these types — no game logic.
 */
import type { AttributeCategory, AttributeKey, Attributes } from './attributes.ts';

export type ElementId = 'fire' | 'water' | 'earth' | 'air' | 'nature' | 'shadow' | 'light';
/** 'physical' is neutral; 'innate' means "the user's primary element". */
export type DamageElement = ElementId | 'physical' | 'innate';

export type SizeClass = 'small' | 'medium' | 'large' | 'huge';
export type RoleId = 'tank' | 'striker' | 'support' | 'caster' | 'skirmisher';
export type Line = 'front' | 'back';
export type TargetPriority = 'nearest' | 'weakest' | 'strongest' | 'casters' | 'threat';

export interface ElementDef {
  id: ElementId;
  name: string;
  color: string;
}

export interface LifeCurve {
  /** Youngest age at which the species can fight in an arena (years). */
  minAge: number;
  /** Age at which the creature reaches its full potential. */
  peakStart: number;
  /** Age at which decline begins. */
  peakEnd: number;
  /** Fraction of ability lost per year after peakEnd. */
  declineRate: number;
  /** Typical retirement age. */
  maxAge: number;
}

export interface SpeciesDef {
  id: string;
  name: string;
  plural: string;
  description: string;
  elements: ElementId[];
  size: SizeClass;
  flying?: boolean;
  /** Attribute span: [value for a weak specimen, value for an outstanding one]. */
  attributes: Record<AttributeKey, [number, number]>;
  lifeCurve: LifeCurve;
  /** How fast each category develops (1 = normal). Used from phase 4. */
  growth: Record<AttributeCategory, number>;
  roles: RoleId[];
  /** Basic attacks: always known, never chosen (one, sometimes two). */
  basic: string[];
  /**
   * The five skills, in unlock order (levels `cfg.combat.skills.unlockLevels`): the manager equips
   * `cfg.combat.skills.equipped` of the unlocked ones; in a match the AI picks among the basic attacks and those.
   */
  skills: string[];
  /** Permanent effects (e.g. troll regeneration). */
  passives?: string[];
  nameCulture: string;
  /** Relative chance for traits (default 1). */
  traitWeights?: Record<string, number>;
  /** Weekly food & keep, in gold pieces. Used from phase 3. */
  upkeep: number;
  rarity: number;
  /** Market value multiplier from the species' real combat strength (calibrated with `npm run sim:species`). */
  valueMult?: number;
}

export type AbilityKind = 'melee' | 'ranged' | 'spell' | 'heal' | 'buff' | 'debuff';
/** enemyFront / enemyBack hit a whole line (everyone if that line is empty). */
/** fallenAlly = an ally knocked out but still lying in its line (until the next break): raised by `raise`. */
export type AbilityTarget = 'enemy' | 'enemyFront' | 'enemyBack' | 'allEnemies' | 'ally' | 'allAllies' | 'self' | 'fallenAlly';

export interface AbilityEffectRef {
  effect: string;
  chance: number;
  on: 'target' | 'self';
  duration?: number;
  /** Stacks added at once (stacking effects such as poison or chill; default 1). */
  stacks?: number;
}

export interface AbilityDef {
  id: string;
  name: string;
  description: string;
  kind: AbilityKind;
  element: DamageElement;
  target: AbilityTarget;
  /** Base damage or heal amount. */
  power: number;
  staminaCost: number;
  cooldown: number;
  /** Melee attack able to reach the back line (dives, charges). */
  reachBack?: boolean;
  /**
   * How eagerly the combat AI uses this ability (its score × this, default 1). Tuned per ability with
   * `sim:abilities --weight`: the weight at which the ability adds the most wins as the AI uses it.
   */
  aiWeight?: number;
  accuracyMod?: number;
  critMod?: number;
  lifesteal?: number;
  /** Removes every harmful effect that can be cleansed (not curses) from the targets. */
  cleanse?: boolean;
  /** Execution: damage × (1 + execute) against a target below cfg executeBelow health. */
  execute?: number;
  /** Stamina removed from each target hit (or affected, for debuffs). */
  staminaDrain?: number;
  /** Pack: damage +pack for each ally that already hit the same target this round (up to 4). */
  pack?: number;
  /** Sacrifice: fraction of the user's max health paid to use it (never below 1 HP). */
  hpCost?: number;
  /** Several strikes in one action (single target): each one rolls to hit and deals `power`. */
  hits?: number;
  /** Chain: after the first target, the blow leaps to this many other enemies (each jump × `combat.damage.chainFalloff`). */
  chain?: number;
  /** Dispel: removes the target's beneficial effects (not species passives). */
  dispel?: boolean;
  /** Steal: the effects dispelled pass to the user (implies dispel). */
  steal?: boolean;
  /** Raise: gets a knocked-out ally lying in its line back on its feet with this fraction of its max health. */
  raise?: number;
  /** Morale damage inflicted on targets. */
  fear?: number;
  /** Grasp: a foe hit in the back line is dragged into the front line (huge creatures cannot be moved). */
  pull?: boolean;
  /** Toss: a foe hit in the front line is thrown back into the back line (huge creatures cannot be moved). */
  push?: boolean;
  /** Limited ammunition: usable this many times per match. */
  charges?: number;
  /** Momentum: damage +momentum for each blow in a row already landed on the same target (up to `combat.damage.momentumMax`). */
  momentum?: number;
  /**
   * Tempo: rounds added to the cooldowns of every skill of an enemy target (it may resist with its focus), or, when
   * negative, taken off the cooldowns of the allies targeted.
   */
  cooldownShift?: number;
  effects?: AbilityEffectRef[];
  /** Short verb used by the commentary ("breathes fire at"). */
  verb: string;
}

export interface EffectMods {
  damageMult?: number;
  mitigation?: number;
  hitBonus?: number;
  dodgeBonus?: number;
  initiativeMult?: number;
  critBonus?: number;
  /** Multiplier on healing received (heals, regeneration, life drain). */
  healingTaken?: number;
  /** Multiplier on stamina recovered each round. */
  staminaRegenMult?: number;
  /** Fraction of melee damage taken that is sent back to the attacker (additive). */
  thorns?: number;
  /** Fury: damage bonus that grows with missing health (full value at 0 HP; additive). */
  fury?: number;
  /** Fraction of spell damage taken that is sent back to the caster (additive). */
  spellReflect?: number;
  /** Riposte: chance (additive) to strike back with its basic attack when a melee attack aims at it. */
  riposte?: number;
  /** Multiplier on damage taken from single-target attacks (a swarm scatters around the blow). */
  singleTaken?: number;
  /** Multiplier on damage taken from line and area attacks (and chain jumps). */
  areaTaken?: number;
  /** Multiplier on damage taken from melee and ranged attacks (spells are untouched). */
  physicalTaken?: number;
}

export interface EffectDef {
  id: string;
  name: string;
  kind: 'dot' | 'hot' | 'stun' | 'mods' | 'shield';
  description: string;
  defaultDuration: number;
  /** Damage/heal per round for dot/hot (fraction of max HP), shield amount (fraction of max HP). */
  magnitude?: number;
  mods?: EffectMods;
  moralePerRound?: number;
  beneficial: boolean;
  /** Stacking effect: each application adds a stack up to this cap (dot damage scales with stacks). */
  maxStacks?: number;
  /** Reaching maxStacks turns the effect into this one (chill → frozen). */
  onMaxStacks?: string;
  /** Curse: lasts until the next break (or the end of the match) and cannot be cleansed. */
  curse?: boolean;
  /** Removed by any healing ability (bleeding). */
  endsOnHeal?: boolean;
  /** Passive used up when knocked out: the creature gets back up once with this fraction of its max health. */
  revive?: number;
  /** Silence: cannot use spells nor heals. */
  silence?: boolean;
  /** Provocation: enemies' single-target attacks must aim at it when they can reach it. */
  taunt?: boolean;
  /** Camouflage: single-target abilities cannot pick it (area attacks still hit); its next hostile action reveals it. */
  hidden?: boolean;
  /** Spent by the creature's next hostile action (its mods still apply to that action): a stance that sets up one blow. */
  consumedOnAttack?: boolean;
  /** Passive shield that comes back at full strength at every break. */
  rechargeAtBreak?: boolean;
  /** Undying: its health cannot drop below 1 while the effect lasts. */
  undying?: boolean;
  /** Charm: its attacks aim at its own allies while the effect lasts (it heals and helps nobody). */
  charm?: boolean;
  /** Time bomb: when the effect runs out, it explodes for this fraction of the target's max health (purifying defuses it). */
  detonate?: number;
  /** Mirror images: each stack takes one single-target blow instead of the creature (the blow misses). */
  images?: boolean;
  /** Burrowed: out of reach of every attack, area ones included (its next hostile action brings it out). */
  burrowed?: boolean;
  /** Steadfast: harmful stuns, freezes and charms land half as often (the other head keeps watch). */
  steadfast?: boolean;
  /** Metamorphosis passive: below this health fraction the creature turns into `transformInto` (permanent effect). */
  transformBelow?: number;
  transformInto?: string;
  /** Shelter: this share of the damage of every blow on the creature goes to the ally who gave the effect instead (its armour applies). */
  shelter?: number;
  /** Death burst passive: when knocked out, every enemy on the field takes this fraction of the creature's maximum health. */
  deathBurst?: number;
  /** Effect the death burst leaves on every enemy it hits. */
  burstEffect?: string;
  /** Blood scent: knocking out a foe in its turn gives it another action at once (once a round). */
  killRush?: boolean;
  /** Necrosis: healing received hurts instead (heals, regeneration, life drain). */
  necrosis?: boolean;
  /** Strings: damage taken by the creature echoes at this share onto every other strung creature of its side. */
  link?: number;
  /** Drinks this element: attacks of it heal the creature (`combat.damage.absorbHeal` of the damage) instead of hurting it. */
  absorb?: ElementId;
  /** Ward: each stack blocks the next harmful effect (or tempo) an enemy would lay on the creature. */
  ward?: boolean;
}

export interface TraitCombatEffects {
  attrMods?: Partial<Attributes>;
  /** Multiplies morale losses (cowards > 1, fearless < 1). */
  moraleLossMult?: number;
  moraleGainMult?: number;
  /** Multiplies the chance to ignore orders. */
  disobeyMult?: number;
  /** Flies into a rage when HP fraction falls below this. */
  enrageBelowHp?: number;
  enrageOnAllyKo?: boolean;
  /** Morale given to every ally on the field each round. */
  auraMorale?: number;
  interceptBonus?: number;
  critBonus?: number;
  damageMult?: number;
  /** Raises the morale level under which the creature may hesitate or flee. */
  breakThresholdMod?: number;
  /** Target preference when acting on instinct. */
  instinctTarget?: TargetPriority;
  /** Chance per turn to waste the action showing off to the crowd. */
  showboatChance?: number;
  /** Damage bonus when no ally targeted the same enemy this round. */
  soloDamageMult?: number;
  /** Bonus when allies already hit the same target this round. */
  comboBonus?: number;
  /** Chance to hit (added). */
  hitBonus?: number;
  /** Chance to be hit (taken off the attacker's chance). */
  dodgeBonus?: number;
  /** Armour (damage reduction share, added). */
  mitigationBonus?: number;
  /** Healing given ×. */
  healMult?: number;
  /** Stamina recovered each round ×. */
  staminaRegenMult?: number;
  /** Stamina spent on abilities ×. */
  staminaCostMult?: number;
  /** Damage × against a target below `combat.damage.woundedBelow` of its health. */
  woundedTargetMult?: number;
}

export interface TraitDef {
  id: string;
  name: string;
  description: string;
  polarity: 'positive' | 'negative' | 'mixed';
  /** Mutually exclusive traits. */
  excludes?: string[];
  /** Never drawn when a creature is generated: only earned (or caught) in matches. */
  acquired?: boolean;
  combat?: TraitCombatEffects;
  /** Used from phase 4 (training) and phase 5 (morale). */
  training?: { gainMult?: number; injuryMult?: number };
  personality?: { moraleVolatility?: number; ambitionMod?: number; loyaltyMod?: number };
}

export interface RoleDef {
  id: RoleId;
  name: string;
  description: string;
  defaultLine: Line;
  /** Attribute weights used to rate how well a creature fits the role. */
  fit: Partial<Record<AttributeKey, number>>;
  /** Action preferences of the combat AI. */
  ai: { damage: number; heal: number; buff: number; debuff: number; guard: number; backlineHunter: number };
  /**
   * What the equipped skills must offer for the role to make sense (support: a heal or help for allies, caster: a
   * spell, skirmisher: a ranged blow or a dive, striker: a melee blow). The assistant's choice of role: `missing` is
   * taken off the fit (1–20 scale) without any such skill, `each` added per such skill (up to two).
   */
  kit?: { missing: number; each: number };
}

/** A permanent mark a healed injury may leave: a slight malus and a small counterpart, read like trait `attrMods`. */
export interface ScarDef {
  id: string;
  name: string;
  description: string;
  /** Injuries that can leave it. */
  from: string[];
  attrMods: Partial<Attributes>;
}

export interface InjuryDef {
  id: string;
  name: string;
  /** Weeks out, min–max. */
  weeks: [number, number];
  severity: 'minor' | 'moderate' | 'severe' | 'career';
  relapseRisk: number;
  /** Damage element that tends to cause this injury ('any' = generic). */
  cause: DamageElement | 'any';
  weight: number;
}
