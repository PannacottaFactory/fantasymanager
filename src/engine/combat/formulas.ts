/**
 * Pure combat formulas. Every number comes from GameConfig; these functions only combine them.
 */
import type { ArenaCondition } from '../../data/config/arena.ts';
import { clamp } from '../../core/math.ts';
import { EFFECTS } from '../../data/effects.ts';
import { TRAITS } from '../../data/traits.ts';
import type { GameConfig } from '../../data/config/index.ts';
import type { AbilityDef, DamageElement, EffectMods, ElementId, TraitCombatEffects } from '../../data/schema.ts';
import type { TeamOrders } from '../model.ts';
import type { AttackKind, Combatant } from './types.ts';

export function attackKind(ability: AbilityDef): AttackKind {
  if (ability.kind === 'melee') return 'melee';
  if (ability.kind === 'ranged') return 'ranged';
  return 'spell';
}

export function resolveElement(element: DamageElement, user: Combatant): ElementId | 'physical' {
  if (element === 'innate') return user.elements[0] ?? 'physical';
  return element;
}

export function elementMultiplier(attack: ElementId | 'physical', defender: readonly ElementId[], cfg: GameConfig): number {
  if (attack === 'physical') return 1;
  const e = cfg.elements;
  let mult = 1;
  for (const d of defender) {
    if (e.strong[attack].includes(d)) mult *= e.strongMult;
    else if (e.weak[attack].includes(d)) mult *= e.weakMult;
  }
  return clamp(mult, e.minMult, e.maxMult);
}

/** Sum of a numeric field over a combatant's traits. */
export function traitSum(c: Combatant, key: keyof TraitCombatEffects): number {
  let s = 0;
  for (const t of c.traits) {
    const v = TRAITS[t]?.combat?.[key];
    if (typeof v === 'number') s += v;
  }
  return s;
}

/** Product of a multiplier field over a combatant's traits (default 1). */
export function traitMult(c: Combatant, key: keyof TraitCombatEffects): number {
  let m = 1;
  for (const t of c.traits) {
    const v = TRAITS[t]?.combat?.[key];
    if (typeof v === 'number') m *= v;
  }
  return m;
}

export function hasTraitFlag(c: Combatant, key: keyof TraitCombatEffects): boolean {
  return c.traits.some((t) => Boolean(TRAITS[t]?.combat?.[key]));
}

/** Sum (additive mods) or product (multiplier mods) of active effect modifiers. */
export function effectMod(c: Combatant, key: keyof EffectMods): number {
  const multiplicative =
    key === 'damageMult' || key === 'initiativeMult' || key === 'healingTaken' || key === 'staminaRegenMult' ||
    key === 'singleTaken' || key === 'areaTaken' || key === 'physicalTaken';
  let v = multiplicative ? 1 : 0;
  for (const e of c.effects) {
    const m = EFFECTS[e.id]?.mods?.[key];
    if (m === undefined) continue;
    // Additive mods add up per stack (corrosion); multiplicative ones apply once.
    v = multiplicative ? v * m : v + m * (e.stacks ?? 1);
  }
  return v;
}

export type EffectFlag = 'silence' | 'taunt' | 'hidden' | 'undying' | 'charm' | 'images' | 'burrowed' | 'steadfast' | 'killRush' | 'necrosis' | 'ward';

/** Does any effect on the creature carry this flag (silence, provocation, camouflage, undying…)? */
export function hasEffectFlag(c: Combatant, flag: EffectFlag): boolean {
  return c.effects.some((e) => EFFECTS[e.id]?.[flag]);
}

/** Largest value of a numeric effect property on the creature (strings' echo share; 0 when none). */
export function effectValue(c: Combatant, key: 'link' | 'deathBurst'): number {
  let v = 0;
  for (const e of c.effects) v = Math.max(v, EFFECTS[e.id]?.[key] ?? 0);
  return v;
}

/** Does the creature drink this element (its attacks heal it)? */
export function drinks(c: Combatant, element: string): boolean {
  return c.effects.some((e) => EFFECTS[e.id]?.absorb === element);
}

/** Can a grasp or a toss move this creature? */
export function displaceable(c: Combatant, cfg: GameConfig): boolean {
  return !cfg.combat.damage.displaceImmune.includes(c.size) && !hasEffectFlag(c, 'burrowed');
}

/** Momentum bonus of an ability on a target: blows in a row already landed on it, capped. */
export function momentumMult(ability: AbilityDef, attacker: Combatant, target: Combatant, cfg: GameConfig): number {
  if (!ability.momentum || attacker.streak?.target !== target.id) return 1;
  return 1 + ability.momentum * Math.min(attacker.streak.n, cfg.combat.damage.momentumMax);
}

/** Uses left of a limited ability (Infinity when unlimited). */
export function chargesLeft(c: Combatant, ability: AbilityDef): number {
  return ability.charges ? ability.charges - (c.uses?.[ability.id] ?? 0) : Infinity;
}

/** Enemies an attack can reach at all: a burrowed creature is out of reach of everything. */
export function inReach<T extends Combatant>(foes: T[]): T[] {
  return foes.filter((c) => !hasEffectFlag(c, 'burrowed'));
}

/** Mirror images left on a creature (0 when none). */
export function imagesLeft(c: Combatant): number {
  const e = c.effects.find((x) => EFFECTS[x.id]?.images);
  return e ? (e.stacks ?? 1) : 0;
}

/** Beneficial effects a dispel tears off: not species passives, not grace. */
export function isDispellable(id: string, remaining: number): boolean {
  const def = EFFECTS[id];
  return Boolean(def && def.beneficial && remaining < 999 && id !== 'graced');
}

/** Damage taken multiplier from the target's own effects: swarms (single / area) and hides (melee / ranged). */
export function takenMult(target: Combatant, kind: AttackKind, aoe: boolean): number {
  return effectMod(target, aoe ? 'areaTaken' : 'singleTaken') * (kind === 'spell' ? 1 : effectMod(target, 'physicalTaken'));
}

/** Weather multiplier on an attack's element (1 on an ordinary day or for physical blows). */
export function arenaElementMult(arena: ArenaCondition | undefined, element: ElementId | 'physical'): number {
  return element === 'physical' ? 1 : (arena?.elements?.[element] ?? 1);
}

/** Arena multiplier on stamina costs (heat). */
export function arenaCostMult(arena: ArenaCondition | undefined): number {
  return arena?.staminaCost ?? 1;
}

/** Abilities a silenced creature cannot use. */
export function isSilenceable(ability: AbilityDef): boolean {
  return ability.kind === 'spell' || ability.kind === 'heal';
}

export function hasEffect(c: Combatant, id: string): boolean {
  return c.effects.some((e) => e.id === id);
}

/** Stacks of an effect on a combatant (0 when absent, 1 for non-stacking effects). */
export function effectStacks(c: Combatant, id: string): number {
  const e = c.effects.find((x) => x.id === id);
  return e ? (e.stacks ?? 1) : 0;
}

/** Harmful effects a cleanse removes: not curses, not permanent passives. */
export function isCleansable(id: string, remaining: number): boolean {
  const def = EFFECTS[id];
  return Boolean(def && !def.beneficial && !def.curse && remaining < 999);
}

export function staminaFraction(c: Combatant): number {
  return c.maxStamina ? c.stamina / c.maxStamina : 0;
}

export function hpFraction(c: Combatant): number {
  return c.maxHp ? c.hp / c.maxHp : 0;
}

/** 0 when fresh, up to maxPenalty when spent. */
export function fatiguePenalty(c: Combatant, cfg: GameConfig): number {
  const f = cfg.combat.fatigue;
  const ratio = staminaFraction(c);
  if (ratio >= f.threshold) return 0;
  // Determination: a determined fighter keeps going when spent (centred on 10).
  const grit = Math.max(0, 1 - (c.attrs.determination - 10) * f.determinationPerPoint);
  return (f.maxPenalty * (f.threshold - ratio) * grit) / f.threshold;
}

/** Morale performance multiplier around 1. */
export function moraleFactor(c: Combatant, cfg: GameConfig): number {
  return 1 + (cfg.combat.morale.performanceSwing * (c.morale - 50)) / 50;
}

export function initiative(c: Combatant, noise: number, cfg: GameConfig): number {
  const i = cfg.combat.initiative;
  const base = c.attrs.speed * i.perSpeed + c.attrs.anticipation * i.perAnticipation + i.sizeMod[c.size] + noise;
  return base * effectMod(c, 'initiativeMult') * (1 - fatiguePenalty(c, cfg));
}

export function attackSkill(c: Combatant, kind: AttackKind, cfg: GameConfig): number {
  const a = c.attrs;
  const m = cfg.combat.mix;
  if (kind === 'melee') return a.attack * m.meleeHit.attack + a.accuracy * m.meleeHit.accuracy + a.technique * m.meleeHit.technique;
  if (kind === 'ranged') return a.accuracy * m.rangedHit.accuracy + a.technique * m.rangedHit.technique;
  return a.focus * 0.7 + a.magic * 0.3;
}

export function defenseSkill(c: Combatant, kind: AttackKind): number {
  const a = c.attrs;
  if (kind === 'melee') return a.defense * 0.6 + a.agility * 0.4;
  if (kind === 'ranged') return a.agility * 0.7 + a.anticipation * 0.3;
  return a.focus * 0.5 + a.anticipation * 0.5;
}

export interface HitContext {
  flank: boolean;
  combo: boolean;
  /** A friend already hit the target this round. */
  friendCombo?: boolean;
  orders: TeamOrders;
  /** The target side's orders (team talk « evade »). */
  foeOrders?: TeamOrders;
}

export function hitChance(
  attacker: Combatant,
  defender: Combatant,
  ability: AbilityDef,
  ctx: HitContext,
  cfg: GameConfig,
): number {
  const h = cfg.combat.hit;
  const kind = attackKind(ability);
  let p = h.base + (attackSkill(attacker, kind, cfg) - defenseSkill(defender, kind)) * h.perPoint;
  p += h.sizeMod[defender.size];
  p += ability.accuracyMod ?? 0;
  if (kind === 'spell') p += h.spellBonus;
  // Reaching the back line past a standing front line: easy for a skilled skirmisher, hard for anyone else.
  if (ctx.flank) p -= attacker.role === 'skirmisher' ? h.flankPenalty * (2 - attacker.roleFactor) : h.reachPenalty;
  if (ctx.combo) p += h.comboBase + (attacker.attrs.teamwork - 10) * h.comboPerTeamwork + traitSum(attacker, 'comboBonus');
  if (ctx.friendCombo) p += cfg.combat.bonds.friendCombo;
  p += effectMod(attacker, 'hitBonus') - effectMod(defender, 'dodgeBonus');
  p += traitSum(attacker, 'hitBonus') - traitSum(defender, 'dodgeBonus');
  // Composure steadies the blow, speed makes the target harder to catch, the best leader on the field guides the strikes
  // (all centred on 10).
  p += (attacker.attrs.composure - 10) * h.perComposure - (defender.attrs.speed - 10) * h.dodgePerSpeed + (attacker.led ?? 0);
  const tk = cfg.combat.orders.talks;
  if (ctx.orders.talk === 'focus') p += tk.focus.hit;
  if (kind !== 'melee' && ctx.foeOrders?.talk === 'evade') p -= tk.evade.dodge;
  p -= fatiguePenalty(attacker, cfg) * cfg.combat.fatigue.hitShare;
  p *= moraleFactor(attacker, cfg);
  return clamp(p, h.min, h.max);
}

export function critChance(attacker: Combatant, ability: AbilityDef, cfg: GameConfig): number {
  const d = cfg.combat.damage;
  let p = d.critBase + attacker.attrs.technique * d.critPerTechnique + attacker.attrs.composure * d.critPerComposure;
  p += (ability.critMod ?? 0) + traitSum(attacker, 'critBonus') + effectMod(attacker, 'critBonus');
  return clamp(p, 0, 0.5);
}

/** Stat driving damage for an ability. */
export function powerStat(c: Combatant, kind: AttackKind, cfg: GameConfig): number {
  const a = c.attrs;
  const m = cfg.combat.mix.meleePower;
  if (kind === 'melee') return a.strength * m.strength + a.technique * m.technique;
  if (kind === 'ranged') return (a.accuracy + a.technique) / 2;
  return a.magic;
}

/** Damage multiplier when one's approach has the upper hand on the opponent's. */
export function ascendancyMult(mine: TeamOrders, theirs: TeamOrders | undefined, cfg: GameConfig): number {
  const a = cfg.combat.orders.ascendancy;
  return theirs && a.beats[mine.aggression] === theirs.aggression ? 1 + a.bonus : 1;
}

/** The approach that has the upper hand on this one. */
export function counterApproach(theirs: TeamOrders['aggression'], cfg: GameConfig): TeamOrders['aggression'] {
  const beats = cfg.combat.orders.ascendancy.beats;
  return (Object.keys(beats) as TeamOrders['aggression'][]).find((k) => beats[k] === theirs) ?? 'balanced';
}

export interface DamageContext {
  orders: TeamOrders;
  /** Orders of the target's side (ascendancy between approaches). */
  foeOrders?: TeamOrders;
  /** Fraction (0–1) by which the attacker's team trails on health. */
  behind: number;
  solo: boolean;
}

/** Share of a role's bonus this creature gets: all of it in a role natural to its species, less in another. */
function bonusShare(c: Combatant, cfg: GameConfig): number {
  return c.roleFactor * (c.naturalRole === false ? cfg.combat.roleFit.offRoleBonus : 1);
}

/** A role bonus grows with role fit (smaller outside the species' natural roles); a penalty stays as it is. */
function scaled(v: number, c: Combatant, cfg: GameConfig): number {
  return v > 1 ? 1 + (v - 1) * bonusShare(c, cfg) : v;
}

/** Role effect on damage of this kind (a smaller bonus outside the species' natural roles). */
export function roleDamageFactor(c: Combatant, kind: AttackKind, cfg: GameConfig): number {
  return scaled(cfg.combat.roles[c.role][kind], c, cfg);
}

/** Role effect on healing given (a smaller bonus outside the species' natural roles). */
export function roleHealFactor(c: Combatant, cfg: GameConfig): number {
  return scaled(cfg.combat.roles[c.role].heal, c, cfg);
}

/** Role armour (a tank's bonus grows with its fit, smaller outside the species' natural roles). */
export function roleMitigation(c: Combatant, cfg: GameConfig): number {
  const m = cfg.combat.roles[c.role].mitigation;
  return m > 0 ? m * bonusShare(c, cfg) : m;
}

export function rawDamage(attacker: Combatant, ability: AbilityDef, ctx: DamageContext, cfg: GameConfig): number {
  const d = cfg.combat.damage;
  const kind = attackKind(ability);
  let dmg = ability.power * (d.statBase + powerStat(attacker, kind, cfg) * d.statPerPoint);
  if (kind !== 'spell') dmg *= 1 + d.aggressionBase + (attacker.attrs.aggression - 10) * d.aggressionPerPoint;
  dmg *= effectMod(attacker, 'damageMult');
  // Fury: the more wounded, the harder it hits.
  dmg *= 1 + effectMod(attacker, 'fury') * (1 - hpFraction(attacker));
  dmg *= traitMult(attacker, 'damageMult');
  dmg *= roleDamageFactor(attacker, kind, cfg);
  dmg *= cfg.combat.orders[ctx.orders.aggression].damageMult;
  dmg *= ascendancyMult(ctx.orders, ctx.foeOrders, cfg);
  dmg *= cfg.combat.stances[attacker.stance].damageMult;
  if (ctx.orders.talk === 'fury') dmg *= 1 + cfg.combat.orders.talks.fury.damage;
  if (ctx.solo) dmg *= traitMult(attacker, 'soloDamageMult');
  dmg *= 1 - fatiguePenalty(attacker, cfg);
  dmg *= moraleFactor(attacker, cfg);
  if (ctx.behind > 0) dmg *= 1 + d.determinationMax * (attacker.attrs.determination / 20) * Math.min(1, ctx.behind * 2);
  if (hpFraction(attacker) < d.lowHpThreshold) dmg *= 1 - d.lowHpPenalty * (1 - attacker.attrs.composure / 20);
  return dmg;
}

/** Cover points of a front line: one per creature standing in it, a tank counts more. */
export function coverPoints(front: { role: string }[], cfg: GameConfig): number {
  return front.reduce((s, c) => s + (c.role === 'tank' ? cfg.combat.cover.tankWeight : 1), 0);
}

/** Share of ranged / spell damage the back line is spared for these cover points (grows with diminishing returns). */
export function coverReduction(points: number, cfg: GameConfig): number {
  const c = cfg.combat.cover;
  return points > 0 ? c.max * (1 - Math.pow(1 - c.perPoint, points)) : 0;
}

/**
 * Cover: a back-line creature takes less from ranged attacks and spells while its front line holds — more with
 * more creatures (and tanks) in front, never all of it. Melee that reaches the back line ignores it.
 */
export function coverMult(kind: AttackKind, target: Combatant, points: number, cfg: GameConfig): number {
  return kind !== 'melee' && target.line === 'back' ? 1 - coverReduction(points, cfg) : 1;
}

/** Damage multiplier of an execution ability on this target. */
export function executeMult(ability: AbilityDef, target: Combatant, cfg: GameConfig): number {
  return ability.execute && hpFraction(target) < cfg.combat.damage.executeBelow ? 1 + ability.execute : 1;
}

/** Trait multiplier of an attacker that finishes off the wounded, on this target. */
export function woundedMult(attacker: Combatant, target: Combatant, cfg: GameConfig): number {
  return hpFraction(target) < cfg.combat.damage.woundedBelow ? traitMult(attacker, 'woundedTargetMult') : 1;
}

/** Pack multiplier: allies that already struck this target this round. */
export function packMult(ability: AbilityDef, alliesOnTarget: number, cfg: GameConfig): number {
  return ability.pack ? 1 + ability.pack * Math.min(alliesOnTarget, cfg.combat.damage.packMax) : 1;
}

/** Enemies hit by a line / area ability. */
export function lineTargets<T extends { line: string }>(target: AbilityDef['target'], enemies: T[]): T[] {
  if (target === 'allEnemies') return enemies;
  const line = target === 'enemyBack' ? 'back' : 'front';
  const inLine = enemies.filter((e) => e.line === line);
  return inLine.length ? inLine : enemies;
}

export function mitigation(defender: Combatant, kind: AttackKind, orders: TeamOrders, cfg: GameConfig): number {
  const d = cfg.combat.damage;
  const a = defender.attrs;
  let m: number;
  if (kind === 'spell') {
    m = ((a.focus + a.courage) / 2) * d.spellMitigationPerPoint;
  } else {
    m = a.toughness * d.physMitigationPerToughness + d.sizeArmor[defender.size] - a.aggression * d.aggressionMitigationPenalty;
  }
  // Courage: holding the front line without flinching.
  if (defender.line === 'front') m += (a.courage - 10) * d.courageFrontPerPoint;
  m += effectMod(defender, 'mitigation') + traitSum(defender, 'mitigationBonus');
  m += roleMitigation(defender, cfg);
  m += cfg.combat.orders[orders.aggression].mitigation;
  m += cfg.combat.stances[defender.stance].mitigation;
  if (defender.guarding) m += cfg.combat.guard.guardMitigation;
  if (orders.talk === 'ranks' && kind === 'melee' && defender.line === 'front') m += cfg.combat.orders.talks.ranks.mitigation;
  return clamp(m, d.minMitigation, d.maxMitigation);
}

export function healAmount(healer: Combatant, ability: AbilityDef, cfg: GameConfig): number {
  const h = cfg.combat.heal;
  return ability.power * (h.statBase + healer.attrs.magic * h.statPerPoint) * moraleFactor(healer, cfg) * roleHealFactor(healer, cfg) * traitMult(healer, 'healMult');
}

export function staminaCost(c: Combatant, ability: AbilityDef, orders: TeamOrders, cfg: GameConfig): number {
  let cost = ability.staminaCost * cfg.combat.stamina.sizeCostMult[c.size];
  cost *= cfg.combat.orders[orders.aggression].staminaCostMult;
  cost *= cfg.combat.stances[c.stance].staminaCostMult;
  if (orders.talk === 'fury') cost *= 1 + cfg.combat.orders.talks.fury.cost;
  // Discipline: a disciplined fighter spends its strength sparingly (centred on 10, so the average does not move).
  cost *= 1 - (c.attrs.discipline - 10) * cfg.combat.stamina.disciplinePerPoint;
  cost *= traitMult(c, 'staminaCostMult');
  return Math.round(cost);
}

export function staminaRegen(c: Combatant, cfg: GameConfig): number {
  const s = cfg.combat.stamina;
  // Centred on recovery 10 (regenBase is negative): never below a trickle.
  return Math.max(s.regenMin, s.regenBase + c.attrs.recovery * s.regenPerRecovery + c.attrs.stamina * s.regenPerStamina) * effectMod(c, 'staminaRegenMult') * traitMult(c, 'staminaRegenMult');
}

export function interceptChance(guard: Combatant, cfg: GameConfig, orders?: TeamOrders): number {
  const g = cfg.combat.guard;
  const base = (guard.guarding ? g.activeBase : g.passiveBase) + (orders?.talk === 'ranks' ? cfg.combat.orders.talks.ranks.intercept : 0);
  const p = base + guard.attrs.anticipation * g.perAnticipation + guard.attrs.teamwork * g.perTeamwork + traitSum(guard, 'interceptBonus');
  const role = guard.role === 'tank' ? guard.roleFactor : 1;
  return clamp(p * role * (1 - fatiguePenalty(guard, cfg)), 0, g.max);
}

/** Chance to ignore the manager's orders this turn. */
export function disobeyChance(c: Combatant, cfg: GameConfig): number {
  const o = cfg.combat.orders;
  const base = o.disobeyBase * Math.pow(1 - c.attrs.discipline / 20, o.disobeyExponent);
  return clamp(base * traitMult(c, 'disobeyMult'), 0, 0.9);
}

/** Morale change after courage / traits. */
export function scaledMoraleDelta(c: Combatant, delta: number, cfg: GameConfig): number {
  if (delta < 0) {
    const courage = 1 - c.attrs.courage * cfg.combat.morale.courageReductionPerPoint;
    return delta * Math.max(0.2, courage) * traitMult(c, 'moraleLossMult');
  }
  return delta * traitMult(c, 'moraleGainMult');
}
