/**
 * Turn-based arena combat. Deterministic for a given seed + break decisions.
 *
 * Usage:
 *   const c = new Combat(setup);
 *   while (c.phase !== 'ended') {
 *     c.advance();                       // plays rounds until a break or the end
 *     if (c.phase === 'break') { c.applyBreakDecision(0, …); c.applyBreakDecision(1, …); c.resume(); }
 *   }
 *   const result = c.result();
 */
import { clamp, round } from '../../core/math.ts';
import { Rng, normalizeSeed } from '../../core/rng.ts';
import { ABILITIES } from '../../data/abilities.ts';
import { EFFECTS } from '../../data/effects.ts';
import { INJURIES } from '../../data/injuries.ts';
import { SCARS } from '../../data/scars.ts';
import { SPECIES } from '../../data/species.ts';
import { TRAITS } from '../../data/traits.ts';
import { ATTRIBUTE_KEYS, type Attributes } from '../../data/attributes.ts';
import { DEFAULT_CONFIG, type GameConfig } from '../../data/config/index.ts';
import type { AbilityDef, EffectDef } from '../../data/schema.ts';
import type { ArenaCondition, ArenaConditionId } from '../../data/config/arena.ts';
import { bestRole, getAbilities, maxHp, maxStamina, roleFit } from '../creature/derived.ts';
import { relationMorale } from '../club/relations.ts';
import { ROLES } from '../../data/roles.ts';
import type { AiManagerStyle, Creature, TeamOrders } from '../model.ts';
import { chooseAction, instinctPriority, type AiContext, type ChosenAction } from './ai.ts';
import {
  attackKind,
  critChance,
  disobeyChance,
  effectMod,
  coverMult,
  executeMult,
  woundedMult,
  lineTargets,
  packMult,
  isCleansable,
  elementMultiplier,
  hasEffect,
  hasEffectFlag,
  inReach,
  isDispellable,
  takenMult,
  arenaCostMult,
  arenaElementMult,
  hitChance,
  hpFraction,
  healAmount,
  initiative,
  interceptChance,
  coverPoints,
  displaceable,
  drinks,
  effectValue,
  momentumMult,
  mitigation,
  rawDamage,
  resolveElement,
  scaledMoraleDelta,
  staminaCost,
  staminaFraction,
  staminaRegen,
  traitSum,
} from './formulas.ts';
import type {
  BreakDecision,
  Combatant,
  CombatantSnapshot,
  MatchEvent,
  MatchOutcome,
  MatchResult,
  MatchSetup,
  PostMatchCreature,
  RosterEntry,
  Side,
} from './types.ts';

interface SideState {
  teamId: string;
  name: string;
  orders: TeamOrders;
  subsUsed: number;
  /** AI manager behaviour of this side, when it has one. */
  ai?: AiManagerStyle;
  /** Orders the side started with (what break decisions come back to when the score is level). */
  baseOrders: TeamOrders;
}

export type CombatPhase = 'running' | 'break' | 'ended';

export class Combat {
  readonly cfg: GameConfig;
  readonly seed: number;
  readonly combatants: Combatant[] = [];
  readonly sides: [SideState, SideState];
  readonly events: MatchEvent[] = [];
  readonly decisions: MatchResult['decisions'] = [];
  round = 0;
  phase: CombatPhase = 'running';
  outcome: MatchOutcome | null = null;
  private readonly rng: Rng;
  /** Own stream for grace, so the draws of a match without it stay the same. */
  private readonly graceRng: Rng;
  /** Grace already came to this side in this match. */
  private readonly graceUsed: [boolean, boolean] = [false, false];
  private readonly byId = new Map<string, Combatant>();
  private readonly roster: Record<string, RosterEntry> = {};
  private breakIndex = 0;
  private readonly injuries = new Map<string, { injuryId: string; weeks: number }[]>();
  /** target id → ids of attackers who hit it this round. */
  private hitThisRound = new Map<string, Set<string>>();
  /** Defenders that already struck back during the current action (one riposte per action). */
  private riposted = new Set<string>();
  /** Creature whose turn is being played, and the foes it knocked out in it (blood scent). */
  private acting: string | null = null;
  private kills = 0;
  private readonly ai: AiContext;
  /** What a charmed creature sees: its own allies as the foes. */
  private readonly charmedAi: AiContext;
  /** Arena condition of the match (weather, hour), if any. */
  readonly arena: ArenaCondition | undefined;
  readonly arenaId: ArenaConditionId | undefined;

  constructor(setup: MatchSetup, cfg: GameConfig = DEFAULT_CONFIG) {
    this.cfg = cfg;
    this.arenaId = setup.arena;
    this.arena = setup.arena ? cfg.arena.conditions[setup.arena] : undefined;
    this.seed = normalizeSeed(setup.seed);
    this.rng = new Rng(this.seed);
    this.graceRng = this.rng.fork('grace');
    const [t0, t1] = setup.teams;
    this.sides = [
      { teamId: t0.id, name: t0.name, orders: { ...t0.tactic.orders }, subsUsed: 0, ai: t0.tactic.ai, baseOrders: { ...t0.tactic.orders } },
      { teamId: t1.id, name: t1.name, orders: { ...t1.tactic.orders }, subsUsed: 0, ai: t1.tactic.ai, baseOrders: { ...t1.tactic.orders } },
    ];
    setup.teams.forEach((team, i) => {
      const side = i as Side;
      const byCreature = new Map(team.creatures.map((c) => [c.id, c]));
      for (const slot of team.tactic.lineup) {
        const cr = byCreature.get(slot.creatureId);
        if (!cr) throw new Error(`Lineup creature ${slot.creatureId} not in team ${team.name}`);
        this.addCombatant(cr, side, slot.role, slot.line, slot.stance, true, team.tactic.skills?.[cr.id]);
      }
      for (const id of team.tactic.bench) {
        const cr = byCreature.get(id);
        if (!cr) throw new Error(`Bench creature ${id} not in team ${team.name}`);
        const role = bestRole(cr, team.tactic.skills?.[cr.id], cfg);
        this.addCombatant(cr, side, role, ROLES[role].defaultLine, 'normal', false, team.tactic.skills?.[cr.id]);
      }
      // Friends lift each other before the first blow; rivals sap the mood.
      const starters = team.tactic.lineup.map((sl) => byCreature.get(sl.creatureId)!);
      for (const cr of starters) {
        const c = this.byId.get(cr.id);
        if (c) c.morale = clamp(c.morale + relationMorale(cr, starters, cfg), 5, 100);
      }
    });
    this.ai = {
      cfg,
      rng: this.rng,
      allies: (c) => this.active(c.side),
      enemies: (c) => this.active(other(c.side)),
      orders: (c) => this.sides[c.side].orders,
      alliesOn: (attacker, target) => {
        const set = this.hitThisRound.get(target.id);
        let n = 0;
        if (set) for (const id of set) if (id !== attacker.id && this.byId.get(id)?.side === attacker.side) n++;
        return n;
      },
      comboOn: (attacker, target) => {
        const set = this.hitThisRound.get(target.id);
        if (!set) return false;
        // A rival's hit never counts as teamwork.
        for (const id of set) if (id !== attacker.id && this.byId.get(id)?.side === attacker.side && attacker.bonds[id] !== 'rival') return true;
        return false;
      },
      behind: (c) => Math.max(0, this.teamHealth(other(c.side)) - this.teamHealth(c.side)),
      coverPoints: (side) => this.coverPoints(side),
      arena: this.arena,
      fallen: (c) => this.combatants.filter((x) => this.canRaise(x, c.side)),
    };
    this.charmedAi = {
      ...this.ai,
      allies: (c) => [c],
      enemies: (c) => this.active(c.side).filter((x) => x.id !== c.id),
      behind: () => 0,
      fallen: () => [],
    };

    for (const c of this.combatants) {
      if (c.state === 'active') for (const p of SPECIES[c.speciesId]?.passives ?? []) this.addEffect(c, p, 999, undefined, true);
    }
    this.emit({ type: 'matchStart', round: 0, teams: [t0.name, t1.name], snapshot: this.snapshot(), ...(setup.arena ? { arena: setup.arena } : {}) });
    this.giveTalk(0);
    this.giveTalk(1);
  }

  // ——— Public API ———

  get(id: string): Combatant {
    const c = this.byId.get(id);
    if (!c) throw new Error(`Unknown combatant ${id}`);
    return c;
  }

  active(side: Side): Combatant[] {
    return this.combatants.filter((c) => c.side === side && c.state === 'active');
  }

  bench(side: Side): Combatant[] {
    return this.combatants.filter((c) => c.side === side && c.state === 'bench');
  }

  getRoster(): Record<string, RosterEntry> {
    return this.roster;
  }

  /** Plays rounds until the next break or the end of the match. Returns the new events. */
  advance(): MatchEvent[] {
    if (this.phase === 'break') throw new Error('Combat is at a break: apply decisions and call resume()');
    const start = this.events.length;
    while (this.phase === 'running') {
      this.playRound();
      if (this.phase !== 'running') break;
      if (this.cfg.match.breakRounds.includes(this.round)) {
        this.liftCurses();
        this.rechargeWards();
        this.phase = 'break';
        this.emit({ type: 'break', round: this.round, index: this.breakIndex++ });
      }
    }
    return this.events.slice(start);
  }

  resume(): void {
    if (this.phase !== 'break') return;
    this.phase = 'running';
    this.giveTalk(0);
    this.giveTalk(1);
  }

  /** A team talk is given (before the match and at each break): announced, with its one-off part (rally, second wind). */
  private giveTalk(side: Side): void {
    const talk = this.sides[side].orders.talk;
    if (!talk) return;
    const tk = this.cfg.combat.orders.talks;
    const changes: { id: string; morale: number; stamina: number }[] = [];
    for (const c of this.combatants) {
      if (c.side !== side || c.state !== 'active') continue;
      if (talk === 'rally') c.morale = clamp(c.morale + Math.max(0, tk.rally.target - c.morale) * tk.rally.share, 0, 100);
      else if (talk === 'secondWind') c.stamina = Math.min(c.maxStamina, c.stamina + (c.maxStamina - c.stamina) * tk.secondWind.share);
      else continue;
      changes.push({ id: c.id, morale: Math.round(c.morale), stamina: Math.round(c.stamina) });
    }
    this.emit({ type: 'teamTalk', round: this.round, side, talk, changes });
  }

  /** Validates and applies a manager's decisions at a break. Returns error messages (empty = ok). */
  applyBreakDecision(side: Side, d: BreakDecision): string[] {
    const errors: string[] = [];
    if (this.phase !== 'break') return ['Decisions can only be made during a break.'];
    const st = this.sides[side];
    const applied: BreakDecision = {};
    for (const sub of d.substitutions ?? []) {
      const out = this.byId.get(sub.outId);
      const inc = this.byId.get(sub.inId);
      if (st.subsUsed >= this.cfg.match.maxSubstitutions) {
        errors.push('No substitutions left.');
        break;
      }
      if (!out || !inc || out.side !== side || inc.side !== side) {
        errors.push('Invalid substitution.');
        continue;
      }
      if (inc.state !== 'bench') {
        errors.push(`${inc.name} is not on the bench.`);
        continue;
      }
      if (out.replaced || !(out.state === 'active' || out.state === 'ko' || out.state === 'fled')) {
        errors.push(`${out.name} cannot be substituted.`);
        continue;
      }
      if (out.state === 'active') {
        out.state = 'withdrawn';
        out.leftRound = this.round;
      }
      out.replaced = true;
      inc.state = 'active';
      inc.line = sub.line ?? out.line;
      if (sub.role && sub.role !== inc.role) this.setRole(inc, sub.role);
      if (sub.stance) inc.stance = sub.stance;
      inc.enteredRound = this.round + 1;
      for (const p of SPECIES[inc.speciesId]?.passives ?? []) this.addEffect(inc, p, 999, undefined, true);
      st.subsUsed++;
      (applied.substitutions ??= []).push(sub);
      this.emit({ type: 'substitution', round: this.round, side, outId: out.id, inId: inc.id, role: inc.role, line: inc.line });
    }
    if (d.orders) {
      // A new talk alone is not a change of orders (it is announced when the fight resumes).
      const strip = (o: TeamOrders) => JSON.stringify({ ...o, talk: undefined });
      const changed = strip(d.orders) !== strip(st.orders);
      const talkChanged = d.orders.talk !== st.orders.talk;
      const before = { ...st.orders };
      st.orders = { ...d.orders };
      if (changed || talkChanged) applied.orders = { ...d.orders };
      if (changed) {
        this.emit({ type: 'ordersChanged', round: this.round, side, orders: { ...d.orders }, before });
      }
    }
    for (const lc of d.lineChanges ?? []) {
      const c = this.byId.get(lc.id);
      if (c && c.side === side && c.state === 'active') {
        c.line = lc.line;
        (applied.lineChanges ??= []).push(lc);
      }
    }
    for (const sc of d.stanceChanges ?? []) {
      const c = this.byId.get(sc.id);
      if (c && c.side === side && c.state === 'active') {
        c.stance = sc.stance;
        (applied.stanceChanges ??= []).push(sc);
      }
    }
    if (Object.keys(applied).length) this.decisions.push({ round: this.round, side, decision: applied });
    return errors;
  }

  result(): MatchResult {
    if (!this.outcome) throw new Error('Match not finished');
    const postMatch: PostMatchCreature[] = this.combatants.map((c) => {
      const played = c.enteredRound !== null;
      const pm = this.cfg.combat.postMatch;
      return {
        creatureId: c.id,
        played,
        fatigueGained: played
          ? Math.round(
              pm.fatigueBase +
                // What it spent in this match (not the stamina it already lacked when it came in tired: that loop made
                // tired creatures come back ever more tired).
                (Math.max(0, (c.startStamina ?? c.maxStamina) - c.stamina) / Math.max(1, c.maxStamina)) * pm.fatigueFromStamina +
                Math.min(1, ((c.leftRound ?? this.round) - (c.enteredRound ?? 1) + 1) / this.cfg.match.maxRounds) * pm.fatigueFromRounds +
                (c.state === 'ko' ? pm.fatigueOnKo : 0),
            )
          : 0,
        injuries: this.injuries.get(c.id) ?? [],
      };
    });
    return {
      seed: this.seed,
      teams: [
        { id: this.sides[0].teamId, name: this.sides[0].name },
        { id: this.sides[1].teamId, name: this.sides[1].name },
      ],
      roster: this.roster,
      events: this.events,
      outcome: this.outcome,
      decisions: this.decisions,
      postMatch,
    };
  }

  /** Average HP fraction of a side, counting everyone who has entered the arena. */
  teamHealth(side: Side): number {
    const entered = this.combatants.filter((c) => c.side === side && c.enteredRound !== null && !c.replaced);
    if (!entered.length) return 0;
    return entered.reduce((s, c) => s + (c.state === 'active' ? hpFraction(c) : 0), 0) / entered.length;
  }

  snapshot(): CombatantSnapshot[] {
    return this.combatants.map((c) => ({
      id: c.id,
      hp: Math.round(c.hp),
      stamina: Math.round(c.stamina),
      morale: Math.round(c.morale),
      state: c.state,
      line: c.line,
      effects: c.effects.map((e) => e.id),
      ...(c.effects.some((e) => (e.stacks ?? 1) > 1)
        ? { stacks: Object.fromEntries(c.effects.filter((e) => (e.stacks ?? 1) > 1).map((e) => [e.id, e.stacks!])) }
        : {}),
      cooldowns: Object.fromEntries(Object.entries(c.cooldowns).filter(([, v]) => v > 0)),
    }));
  }

  /** A substitute brought on in another role: role fit and natural role follow. */
  private setRole(c: Combatant, role: Combatant['role']) {
    const rf = this.cfg.combat.roleFit;
    c.role = role;
    c.roleFactor = clamp(1 + (roleFit({ attributes: c.attrs } as Creature, role) - 10) * rf.perPoint, rf.min, rf.max);
    c.naturalRole = SPECIES[c.speciesId]?.roles.includes(role) ?? false;
    const entry = this.roster[c.id];
    if (entry) entry.role = role;
  }

  // ——— Setup ———


  private addCombatant(
    cr: Creature,
    side: Side,
    role: Combatant['role'],
    line: Combatant['line'],
    stance: Combatant['stance'],
    starter: boolean,
    skills?: readonly string[],
  ) {
    const species = SPECIES[cr.speciesId];
    if (!species) throw new Error(`Unknown species ${cr.speciesId}`);
    const rf = this.cfg.combat.roleFit;
    const attrs = effectiveAttributes(cr);
    const mHp = maxHp({ ...cr, attributes: attrs }, this.cfg);
    const mSt = maxStamina({ ...cr, attributes: attrs }, this.cfg);
    const m = this.cfg.combat.morale;
    const c: Combatant = {
      id: cr.id,
      side,
      name: cr.name,
      speciesId: cr.speciesId,
      size: species.size,
      elements: species.elements,
      flying: Boolean(species.flying),
      role,
      line,
      stance,
      attrs,
      traits: cr.traits,
      abilities: getAbilities(cr, skills, this.cfg).map((a) => a.id),
      roleFactor: clamp(1 + (roleFit({ ...cr, attributes: attrs }, role) - 10) * rf.perPoint, rf.min, rf.max),
      naturalRole: species.roles.includes(role),
      bonds: bondsOf(cr.relations ?? {}, this.cfg),
      ability: cr.ability,
      injuryProneness: cr.hidden.injuryProneness,
      preFatigue: cr.condition.fatigue,
      cooldowns: {},
      maxHp: mHp,
      hp: mHp,
      maxStamina: mSt,
      stamina: Math.round(mSt * (1 - (cr.condition.fatigue / 100) * this.cfg.combat.stamina.preMatchFatigueLoss)),
      startStamina: Math.round(mSt * (1 - (cr.condition.fatigue / 100) * this.cfg.combat.stamina.preMatchFatigueLoss)),
      morale: clamp(50 + (cr.condition.morale - 50) * m.startWeight + (cr.condition.form - 10) * m.formWeight, 5, 100),
      effects: [],
      state: starter ? 'active' : 'bench',
      guarding: false,
      exhaustedAnnounced: false,
      lowHpRageUsed: false,
      replaced: false,
      enteredRound: starter ? 1 : null,
      leftRound: null,
      damageDealt: 0,
      lastDamageElement: 'physical',
    };
    // Ids index the whole fight (targets, effect sources, the report): two creatures can never share one.
    if (this.byId.has(c.id)) throw new Error(`Duplicate creature id ${c.id} in a match`);
    this.combatants.push(c);
    this.byId.set(c.id, c);
    this.roster[c.id] = {
      id: c.id, side, name: c.name, speciesId: c.speciesId, role, line, maxHp: mHp, maxStamina: mSt, starter, traits: cr.traits,
      abilities: [...c.abilities],
    };
  }

  // ——— Round flow ———

  private emitSpend(actor: Combatant, ability: string | null, before: number, cooldown: number) {
    const stamina = Math.round(actor.stamina);
    this.emit({ type: 'spend', round: this.round, actor: actor.id, ability, cost: Math.round(before) - stamina, stamina, cooldown });
  }

  private emit(e: MatchEvent) {
    this.events.push(e);
  }

  private playRound() {
    this.round++;
    this.hitThisRound = new Map();
    this.emit({ type: 'roundStart', round: this.round });
    this.startOfRoundEffects();
    if (this.checkVictory()) return;
    this.maybeGrace();

    const order = this.combatants
      .filter((c) => c.state === 'active')
      .map((c) => ({ c, init: initiative(c, this.rng.range(0, this.cfg.combat.initiative.noise), this.cfg) }))
      .sort((a, b) => b.init - a.init)
      .map((x) => x.c);

    for (const actor of order) {
      if (actor.state !== 'active') continue;
      this.takeTurn(actor);
      if (this.checkVictory()) return;
    }
    this.endOfRound();
    // A bomb going off at the end of the round may have knocked out a side's last creature.
    if (this.checkVictory()) return;
    if (this.round >= this.cfg.match.maxRounds) this.endByPoints();
  }

  private startOfRoundEffects() {
    for (const c of this.combatants) {
      if (c.state !== 'active') continue;
      for (const e of [...c.effects]) {
        const def = EFFECTS[e.id];
        if (!def) continue;
        if (def.kind === 'dot') {
          const dmg = Math.max(1, Math.round(c.maxHp * (def.magnitude ?? 0) * (e.stacks ?? 1) * (this.arena?.dot ?? 1)));
          const real = Math.min(dmg, this.lethalRoom(c));
          c.hp -= real;
          const src = e.sourceId ? this.byId.get(e.sourceId) : undefined;
          if (src && src.side !== c.side) src.damageDealt += real;
          this.emit({ type: 'effectTick', round: this.round, target: c.id, effect: e.id, amount: -real, hp: c.hp });
          if (c.hp <= 0) {
            this.knockOut(c, src);
            break;
          }
          this.checkTransform(c);
        } else if (def.kind === 'hot') {
          // Necrosis: the regeneration rots instead.
          if (hasEffectFlag(c, 'necrosis')) {
            if (this.rot(c, c.maxHp * (def.magnitude ?? 0) * effectMod(c, 'healingTaken') * (this.arena?.healing ?? 1))) break;
          } else {
            const heal = Math.min(c.maxHp - c.hp, Math.round(c.maxHp * (def.magnitude ?? 0) * effectMod(c, 'healingTaken') * (this.arena?.healing ?? 1)));
            if (heal > 0) {
              c.hp += heal;
              this.emit({ type: 'effectTick', round: this.round, target: c.id, effect: e.id, amount: heal, hp: c.hp });
            }
          }
        }
        if (def.moralePerRound) this.changeMorale(c, def.moralePerRound);
      }
    }
  }

  /** Touched by grace: a side in trouble may see one of its creatures rise above itself (once a match). */
  private maybeGrace() {
    const g = this.cfg.combat.grace;
    if (!g.chance || this.round < g.minRound) return;
    for (const side of [0, 1] as Side[]) {
      if (this.graceUsed[side]) continue;
      const mine = this.active(side);
      const outnumbered = mine.length < this.active(other(side)).length;
      const trailing = this.judgeScore(other(side)) - this.judgeScore(side) >= g.trailBy;
      if (!trailing && !outnumbered) continue;
      for (const c of mine) {
        if (!this.graceRng.chance((g.chance * (g.courageFloor + c.attrs.courage)) / (g.courageFloor + 10))) continue;
        this.graceUsed[side] = true;
        this.addEffect(c, 'graced', g.rounds, undefined, true);
        c.stamina = Math.min(c.maxStamina, c.stamina + (c.maxStamina - c.stamina) * g.stamina);
        c.hp = Math.min(c.maxHp, Math.round(c.hp + c.maxHp * g.heal));
        c.morale = clamp(c.morale + g.morale, 0, 100);
        this.emit({ type: 'grace', round: this.round, actor: c.id, reason: trailing ? 'trailing' : 'outnumbered', morale: Math.round(c.morale), stamina: Math.round(c.stamina), hp: c.hp });
        break;
      }
    }
  }

  private endOfRound() {
    const cfg = this.cfg;
    for (const c of this.combatants) {
      if (c.state !== 'active') continue;
      c.stamina = Math.min(c.maxStamina, c.stamina + staminaRegen(c, cfg) * (this.arena?.staminaRegen ?? 1));
      // A crowd in a frenzy lifts (or a hostile one sinks) every creature on the sand.
      if (this.arena?.moralePerRound) this.changeMorale(c, this.arena.moralePerRound);
      for (const k of Object.keys(c.cooldowns)) if (c.cooldowns[k]! > 0) c.cooldowns[k]!--;
      for (const e of [...c.effects]) {
        const def = EFFECTS[e.id];
        if (!def || def.kind === 'stun' || def.charm || def.curse || e.remaining >= 999) continue;
        e.remaining--;
        if (e.remaining <= 0) {
          c.effects = c.effects.filter((x) => x !== e);
          // A time bomb goes off when its count runs out.
          if (def.detonate) this.detonate(c, e.id, def.detonate, e.sourceId);
          this.emit({ type: 'effectExpired', round: this.round, target: c.id, effect: e.id });
          if (c.state !== 'active') break;
        }
      }
      if (c.state !== 'active') continue;
      // Morale drifts back toward neutral.
      const m = cfg.combat.morale;
      c.morale += c.morale < 50 ? Math.min(m.driftPerRound, 50 - c.morale) : -Math.min(m.driftPerRound, c.morale - 50);
      if (!c.exhaustedAnnounced && staminaFraction(c) < cfg.combat.fatigue.exhaustedBelow) {
        c.exhaustedAnnounced = true;
        this.emit({ type: 'exhausted', round: this.round, actor: c.id });
      }
    }
    // Leadership: the best leader on each side steadies allies.
    for (const side of [0, 1] as Side[]) {
      const team = this.active(side);
      if (!team.length) continue;
      const leader = team.reduce((a, b) => (b.attrs.leadership > a.attrs.leadership ? b : a));
      const m = cfg.combat.morale;
      const aura = traitSum(leader, 'auraMorale');
      const led = (leader.attrs.leadership - 10) * cfg.combat.hit.perLeadership;
      for (const c of team) c.led = c.id === leader.id ? 0 : led;
      if (leader.attrs.leadership >= m.minLeadership || aura > 0) {
        const boost = Math.max(0, leader.attrs.leadership - m.minLeadership + 1) * m.leadershipAuraPerPoint + aura;
        let lifted = false;
        for (const c of team) {
          if (c.id === leader.id) continue;
          if (c.morale < 50) lifted = true;
          this.changeMorale(c, boost);
        }
        if (lifted && this.rng.chance(0.25)) this.emit({ type: 'moraleShift', round: this.round, side, reason: 'leader', actor: leader.id });
      }
    }
    this.emit({
      type: 'roundEnd',
      round: this.round,
      snapshot: this.snapshot(),
    });
  }

  // ——— A creature's turn ———

  private takeTurn(actor: Combatant) {
    const cfg = this.cfg;
    const m = cfg.combat.morale;
    actor.guarding = false;

    const stun = actor.effects.find((e) => EFFECTS[e.id]?.kind === 'stun');
    if (stun) {
      stun.remaining--;
      if (stun.remaining <= 0) actor.effects = actor.effects.filter((e) => e !== stun);
      this.emit({ type: 'stunned', round: this.round, actor: actor.id, effect: stun.id });
      return;
    }

    // Charmed: this turn it strikes one of its own allies.
    const charm = actor.effects.find((e) => EFFECTS[e.id]?.charm);
    if (charm) {
      charm.remaining--;
      const action = chooseAction(this.charmedAi, actor, { priority: 'nearest', attackOnly: true, hostileOnly: true });
      this.execute(actor, action, true);
      if (charm.remaining <= 0 && actor.effects.includes(charm)) {
        actor.effects = actor.effects.filter((e) => e !== charm);
        this.emit({ type: 'effectExpired', round: this.round, target: actor.id, effect: charm.id });
      }
      return;
    }

    const breakMod = traitSum(actor, 'breakThresholdMod');
    const enraged = hasEffect(actor, 'enraged');
    if (!enraged) {
      const fleeBelow = m.fleeBelow + breakMod;
      if (actor.morale < fleeBelow && hpFraction(actor) < m.fleeHpBelow) {
        const p = m.fleeMaxChance * (1 - actor.attrs.courage / 20) * (1 + breakMod / 20);
        if (this.rng.chance(clamp(p, 0, 0.9))) {
          actor.state = 'fled';
          actor.leftRound = this.round;
          actor.effects = [];
          this.emit({ type: 'flee', round: this.round, actor: actor.id });
          for (const ally of this.active(actor.side)) this.changeMorale(ally, m.allyKo / 2);
          return;
        }
      }
      const hesBelow = m.hesitateBelow + breakMod;
      if (actor.morale < hesBelow) {
        const p = m.hesitateMaxChance * ((hesBelow - actor.morale) / hesBelow) * Math.max(0.1, 1 - actor.attrs.composure * m.composureReductionPerPoint);
        if (this.rng.chance(p)) {
          this.emit({ type: 'hesitate', round: this.round, actor: actor.id });
          return;
        }
      }
      const show = traitSum(actor, 'showboatChance');
      if (show > 0 && this.rng.chance(show)) {
        this.emit({ type: 'showboat', round: this.round, actor: actor.id });
        this.changeMorale(actor, 4);
        return;
      }
    }

    // Orders vs instinct.
    const orders = this.sides[actor.side].orders;
    const instinct = instinctPriority(actor);
    let priority = orders.target;
    let disobeyed = false;
    if (enraged) priority = instinct;
    else if (instinct !== orders.target && this.rng.chance(disobeyChance(actor, cfg))) {
      priority = instinct;
      disobeyed = true;
    }
    const action = chooseAction(this.ai, actor, { priority, attackOnly: enraged });
    if (disobeyed && action.type === 'ability' && action.target && action.target.side !== actor.side) {
      const wanted = chooseAction(this.ai, actor, { priority: orders.target, deterministic: true });
      if (wanted.type === 'ability' && wanted.target && wanted.target.id !== action.target.id && wanted.target.side !== actor.side) {
        this.emit({ type: 'disobey', round: this.round, actor: actor.id, ordered: wanted.target.id, chose: action.target.id });
      }
    }
    this.acting = actor.id;
    this.kills = 0;
    this.execute(actor, action);
    this.maybeRush(actor, priority);
    this.acting = null;
  }

  /** Blood scent: a creature that knocked out a foe in its turn acts again at once (once a round). */
  private maybeRush(actor: Combatant, priority: TeamOrders['target']) {
    if (!this.kills || actor.state !== 'active' || actor.rushRound === this.round || !hasEffectFlag(actor, 'killRush')) return;
    if (!this.active(other(actor.side)).length) return;
    actor.rushRound = this.round;
    this.kills = 0;
    this.emit({ type: 'frenzy', round: this.round, actor: actor.id });
    this.execute(actor, chooseAction(this.ai, actor, { priority, attackOnly: true }));
  }

  private execute(actor: Combatant, action: ChosenAction, charmed = false) {
    const cfg = this.cfg;
    this.riposted = new Set();
    if (action.type === 'rest') {
      const gained = Math.round(Math.min(actor.maxStamina - actor.stamina, staminaRegen(actor, cfg) * cfg.combat.stamina.restMult * (this.arena?.staminaRegen ?? 1)));
      actor.stamina += gained;
      this.emit({ type: 'rest', round: this.round, actor: actor.id, gained });
      return;
    }
    if (action.type === 'guard') {
      actor.guarding = true;
      const before = actor.stamina;
      actor.stamina = Math.max(0, actor.stamina - cfg.combat.guard.staminaCost);
      this.emitSpend(actor, null, before, 0);
      this.emit({ type: 'guard', round: this.round, actor: actor.id });
      return;
    }
    const ability = action.ability;
    const orders = this.sides[actor.side].orders;
    const before = actor.stamina;
    actor.stamina = Math.max(0, actor.stamina - staminaCost(actor, ability, orders, cfg) * arenaCostMult(this.arena));
    if (ability.cooldown > 0) actor.cooldowns[ability.id] = ability.cooldown + 1; // +1: decremented at end of this round
    if (ability.charges) (actor.uses ??= {})[ability.id] = (actor.uses[ability.id] ?? 0) + 1;
    this.emitSpend(actor, ability.id, before, ability.cooldown);
    if (ability.hpCost) {
      const pay = Math.max(0, Math.min(Math.round(actor.maxHp * ability.hpCost), Math.ceil(actor.hp) - 1));
      if (pay > 0) {
        actor.hp -= pay;
        this.emit({ type: 'sacrifice', round: this.round, actor: actor.id, ability: ability.id, amount: pay, hp: Math.round(actor.hp) });
      }
    }

    const hostile = ability.target === 'enemy' || ability.target === 'enemyFront' || ability.target === 'enemyBack' || ability.target === 'allEnemies';
    // Only what hid it before the blow is given away (a strike that ends in camouflage keeps it).
    const cover = actor.effects.filter((x) => EFFECTS[x.id]?.hidden || EFFECTS[x.id]?.consumedOnAttack);
    this.resolveAbility(actor, action, ability, charmed);
    // Striking from cover gives the hidden creature away.
    if (hostile && actor.state === 'active') this.reveal(actor, cover);
  }

  /** Camouflage ends: the creature is in plain sight again. A stance that set up the blow is spent too. */
  private reveal(c: Combatant, cover: Combatant['effects']) {
    for (const e of c.effects.filter((x) => cover.includes(x))) {
      c.effects = c.effects.filter((x) => x !== e);
      this.emit({ type: 'effectExpired', round: this.round, target: c.id, effect: e.id });
    }
  }

  private resolveAbility(actor: Combatant, action: Extract<ChosenAction, { type: 'ability' }>, ability: AbilityDef, charmed = false) {
    const cfg = this.cfg;
    // A charmed creature takes its own allies for the foes.
    const enemies = charmed ? this.active(actor.side).filter((c) => c.id !== actor.id) : this.active(other(actor.side));
    const allies = this.active(actor.side);
    const opts = charmed ? { charmed: true } : {};
    switch (ability.target) {
      case 'enemy': {
        if (!action.target || action.target.state !== 'active') return;
        if (ability.power > 0) {
          // Multi-strike abilities hit again while both are still standing.
          for (let i = 0; i < (ability.hits ?? 1); i++) {
            if (action.target.state !== 'active' || actor.state !== 'active') break;
            this.attack(actor, action.target, ability, false, action.flank, opts);
          }
          if (ability.chain) this.chainFrom(actor, action.target, ability, enemies, charmed);
        } else this.debuff(actor, ability, [action.target]);
        return;
      }
      case 'enemyFront':
      case 'enemyBack':
      case 'allEnemies': {
        // A burrowed creature is out of reach even of area attacks.
        const targets = lineTargets(ability.target, inReach(enemies));
        if (!targets.length) return;
        if (ability.power > 0) for (const t of targets) if (t.state === 'active') this.attack(actor, t, ability, true, false, opts);
        if (ability.power <= 0) this.debuff(actor, ability, targets);
        return;
      }
      case 'fallenAlly': {
        const t = action.target;
        if (t && this.canRaise(t, actor.side)) this.raise(actor, ability, t);
        return;
      }
      case 'ally':
      case 'allAllies':
      case 'self': {
        const targets = ability.target === 'self' ? [actor] : ability.target === 'allAllies' ? allies : action.target ? [action.target] : [];
        if (ability.kind === 'heal') {
          for (const t of targets) {
            // A purifying heal clears the rot before it lands.
            if (ability.cleanse && hasEffectFlag(t, 'necrosis')) this.cleanse(actor, ability, t);
            const roll = healAmount(actor, ability, cfg) * this.rng.range(0.9, 1.1) * effectMod(t, 'healingTaken') * (this.arena?.healing ?? 1);
            if (hasEffectFlag(t, 'necrosis')) {
              // Necrosis: the heal hurts instead.
              if (this.rot(t, roll)) continue;
            } else {
              const amount = Math.round(Math.min(t.maxHp - t.hp, roll));
              t.hp += amount;
              this.emit({ type: 'heal', round: this.round, actor: actor.id, target: t.id, ability: ability.id, amount, targetHp: Math.round(t.hp) });
              if (ability.cleanse) this.cleanse(actor, ability, t);
              this.stopOnHeal(t);
            }
            this.applyAbilityEffects(actor, ability, t, 'target');
          }
        } else {
          this.emit({ type: 'buff', round: this.round, actor: actor.id, ability: ability.id, targets: targets.map((t) => t.id) });
          for (const t of targets) {
            if (ability.cleanse) this.cleanse(actor, ability, t);
            this.applyAbilityEffects(actor, ability, t, 'target');
            // Tempo: the allies' skills come back sooner.
            if ((ability.cooldownShift ?? 0) < 0) this.shiftCooldowns(actor, ability, t);
          }
        }
        this.applyAbilityEffects(actor, ability, actor, 'self');
        return;
      }
    }
  }

  private debuff(actor: Combatant, ability: AbilityDef, targets: Combatant[]) {
    // `affected` is filled below; the event keeps the same array reference.
    const affected: string[] = [];
    this.emit({ type: 'debuff', round: this.round, actor: actor.id, ability: ability.id, targets: targets.map((t) => t.id), affected });
    for (const t of targets) {
      if (t.state !== 'active') continue;
      let hit = false;
      if (ability.fear) {
        this.changeMorale(t, -ability.fear);
        hit = true;
      }
      if ((ability.dispel || ability.steal) && this.dispel(actor, ability, t)) hit = true;
      if (this.applyAbilityEffects(actor, ability, t, 'target')) hit = true;
      if ((ability.cooldownShift ?? 0) > 0 && this.shiftCooldowns(actor, ability, t)) hit = true;
      if (ability.staminaDrain && this.drainStamina(actor, ability, t)) hit = true;
      if (hit) affected.push(t.id);
    }
    this.applyAbilityEffects(actor, ability, actor, 'self');
  }

  /** Applies an ability's effects; resistible by focus for harmful ones. Returns true if any landed. */
  private applyAbilityEffects(actor: Combatant, ability: AbilityDef, target: Combatant, on: 'target' | 'self'): boolean {
    let any = false;
    for (const ref of ability.effects ?? []) {
      if (ref.on !== on || target.state !== 'active') continue;
      const def = EFFECTS[ref.effect];
      if (!def) continue;
      let p = ref.chance;
      if (!def.beneficial && target.side !== actor.side) p *= 1 - target.attrs.focus * 0.015;
      // Two heads: one always keeps watch against stuns and charms.
      if (!def.beneficial && (def.kind === 'stun' || def.charm) && hasEffectFlag(target, 'steadfast')) p *= this.cfg.combat.damage.steadfastMult;
      if (this.rng.chance(p)) {
        // A ward blocks the next harmful effect an enemy lays.
        if (!def.beneficial && target.side !== actor.side && this.ward(target, actor, ref.effect)) continue;
        this.addEffect(target, ref.effect, ref.duration ?? def.defaultDuration, actor.id, false, ref.stacks ?? 1);
        any = true;
      }
    }
    return any;
  }

  private addEffect(target: Combatant, id: string, duration: number, sourceId?: string, silent = false, stacks = 1) {
    const def = EFFECTS[id];
    if (!def) return;
    // A frozen creature cannot gather more cold.
    if (def.onMaxStacks && target.effects.some((e) => e.id === def.onMaxStacks)) return;
    const existing = target.effects.find((e) => e.id === id);
    const shieldHp = def.kind === 'shield' ? Math.round(target.maxHp * (def.magnitude ?? 0)) : undefined;
    if (existing) {
      existing.remaining = Math.max(existing.remaining, duration);
      if (shieldHp !== undefined) existing.shieldHp = Math.max(existing.shieldHp ?? 0, shieldHp);
      if (!def.maxStacks) return;
      const before = existing.stacks ?? 1;
      existing.stacks = Math.min(def.maxStacks, before + stacks);
      if (sourceId) existing.sourceId = sourceId;
      if (existing.stacks === before) return;
      if (!silent) this.emit({ type: 'effectApplied', round: this.round, target: target.id, effect: id, source: sourceId, stacks: existing.stacks });
      this.checkMaxStacks(target, existing, sourceId);
      return;
    }
    const n = def.maxStacks ? Math.min(def.maxStacks, stacks) : undefined;
    const fx = { id, remaining: duration, shieldHp, sourceId, ...(n ? { stacks: n } : {}) };
    target.effects.push(fx);
    if (!silent) this.emit({ type: 'effectApplied', round: this.round, target: target.id, effect: id, source: sourceId, ...(n ? { stacks: n } : {}) });
    this.checkMaxStacks(target, fx, sourceId);
  }

  /** Chill at full charge turns into a freeze. */
  private checkMaxStacks(target: Combatant, fx: Combatant['effects'][number], sourceId?: string) {
    const def = EFFECTS[fx.id];
    if (!def?.onMaxStacks || !def.maxStacks || (fx.stacks ?? 1) < def.maxStacks) return;
    target.effects = target.effects.filter((e) => e !== fx);
    this.emit({ type: 'effectExpired', round: this.round, target: target.id, effect: fx.id });
    const next = EFFECTS[def.onMaxStacks];
    if (next) this.addEffect(target, next.id, next.defaultDuration, sourceId);
  }

  /** Removes every cleansable harmful effect from an ally. */
  private cleanse(actor: Combatant, ability: AbilityDef, target: Combatant) {
    const removed = target.effects.filter((e) => isCleansable(e.id, e.remaining)).map((e) => e.id);
    if (!removed.length) return;
    target.effects = target.effects.filter((e) => !removed.includes(e.id));
    this.emit({ type: 'cleanse', round: this.round, actor: actor.id, target: target.id, ability: ability.id, removed });
  }

  /** Passive wards (runic golem) come back at full strength at each break. */
  private rechargeWards() {
    for (const c of this.combatants) {
      if (c.state !== 'active') continue;
      for (const p of SPECIES[c.speciesId]?.passives ?? []) {
        const def = EFFECTS[p];
        if (!def?.rechargeAtBreak) continue;
        const full = Math.round(c.maxHp * (def.magnitude ?? 0));
        const cur = c.effects.find((e) => e.id === p);
        if (cur && (cur.shieldHp ?? 0) >= full) continue;
        this.addEffect(c, p, 999, undefined, false);
      }
    }
  }

  /** Curses fade at each break. */
  private liftCurses() {
    for (const c of this.combatants) {
      if (c.state !== 'active') continue;
      for (const e of c.effects.filter((x) => EFFECTS[x.id]?.curse)) {
        c.effects = c.effects.filter((x) => x !== e);
        this.emit({ type: 'effectExpired', round: this.round, target: c.id, effect: e.id });
      }
    }
  }

  private attack(
    actor: Combatant,
    initialTarget: Combatant,
    ability: AbilityDef,
    aoe: boolean,
    flank: boolean,
    opts: { chain?: number; riposte?: boolean; charmed?: boolean } = {},
  ) {
    const cfg = this.cfg;
    const kind = attackKind(ability);
    const orders = this.sides[actor.side].orders;
    let target = initialTarget;
    let interceptedFrom: string | undefined;

    // A guard may throw itself in front of a single-target physical attack.
    if (!aoe && !opts.riposte && kind !== 'spell' && !(target.role === 'tank' && target.line === 'front')) {
      const guards = this.active(target.side)
        .filter((g) => g.id !== target.id && g.id !== actor.id && g.role === 'tank' && g.line === 'front' && !hasEffect(g, 'stunned') && !hasEffectFlag(g, 'burrowed'))
        .sort((a, b) => Number(b.guarding) - Number(a.guarding));
      for (const g of guards) {
        if (this.rng.chance(interceptChance(g, cfg, this.sides[g.side].orders))) {
          interceptedFrom = target.id;
          target = g;
          flank = false;
          break;
        }
      }
    }

    const combo = this.ai.comboOn(actor, target);
    const friendCombo = [...(this.hitThisRound.get(target.id) ?? [])].some((id) => actor.bonds[id] === 'friend');
    let p = hitChance(actor, target, ability, { flank, combo, orders, friendCombo, foeOrders: this.sides[target.side].orders }, cfg);
    const arenaHit = kind === 'ranged' ? (this.arena?.rangedHit ?? 0) : kind === 'melee' ? (this.arena?.meleeHit ?? 0) : 0;
    if (arenaHit) p = clamp(p + arenaHit, cfg.combat.hit.min, cfg.combat.hit.max);
    const ambush = hasEffectFlag(actor, 'hidden');
    const base = {
      type: 'attack' as const,
      round: this.round,
      actor: actor.id,
      target: target.id,
      ability: ability.id,
      kind,
      aoe,
      flank,
      interceptedFrom,
      ...(ambush ? { ambush: true } : {}),
      ...(opts.chain ? { chain: opts.chain } : {}),
      ...(opts.riposte ? { riposte: true } : {}),
      ...(opts.charmed ? { charmed: true } : {}),
    };
    // A mirror image takes a single-target blow in the creature's place.
    const image = aoe ? undefined : target.effects.find((e) => EFFECTS[e.id]?.images);
    if (image) {
      image.stacks = (image.stacks ?? 1) - 1;
      this.emit({ ...base, hit: false, damage: 0, crit: false, elementMult: 1, absorbed: 0, targetHp: Math.round(target.hp), decoy: image.id });
      if (image.stacks <= 0) {
        target.effects = target.effects.filter((e) => e !== image);
        this.emit({ type: 'effectExpired', round: this.round, target: target.id, effect: image.id });
      }
      this.maybeRiposte(actor, target, kind, aoe, opts);
      return;
    }
    if (!this.rng.chance(p)) {
      this.emit({ ...base, hit: false, damage: 0, crit: false, elementMult: 1, absorbed: 0, targetHp: Math.round(target.hp) });
      this.maybeRiposte(actor, target, kind, aoe, opts);
      return;
    }

    const element = resolveElement(ability.element, actor);
    const elementMult = elementMultiplier(element, target.elements, cfg);
    const crit = this.rng.chance(critChance(actor, ability, cfg) + (this.arena?.critBonus ?? 0));
    const d = cfg.combat.damage;
    let dmg = rawDamage(actor, ability, { orders, foeOrders: this.sides[target.side].orders, behind: this.ai.behind(actor), solo: !combo }, cfg);
    dmg *= this.rng.range(1 - d.variance, 1 + d.variance);
    dmg *= elementMult;
    dmg *= arenaElementMult(this.arena, element) * (this.arena?.kinds?.[kind] ?? 1);
    if (crit) dmg *= d.critMult;
    if (aoe) dmg *= d.aoeFactor;
    // Each leap of a chain loses some of its strength.
    if (opts.chain) dmg *= Math.pow(d.chainFalloff, opts.chain);
    // Swarms scatter around a single blow but are swept by area attacks; a golden hide turns blades.
    dmg *= takenMult(target, kind, aoe);
    const exec = executeMult(ability, target, cfg);
    dmg *= exec * woundedMult(actor, target, cfg);
    dmg *= coverMult(kind, target, this.coverPoints(target.side), cfg);
    const pack = ability.pack ? this.ai.alliesOn(actor, target) : 0;
    dmg *= packMult(ability, pack, cfg);
    // Momentum: every blow in a row on the same target lands harder.
    const mom = momentumMult(ability, actor, target, cfg);
    const streak = mom > 1 ? Math.min(actor.streak!.n, d.momentumMax) : 0;
    dmg *= mom;
    dmg *= 1 - mitigation(target, kind, this.sides[target.side].orders, cfg);
    let damage = Math.max(1, Math.round(dmg));

    // A creature that drinks this element heals instead (a rotting one is hurt all the same).
    if (element !== 'physical' && drinks(target, element)) {
      const roll = damage * d.absorbHeal * effectMod(target, 'healingTaken') * (this.arena?.healing ?? 1);
      const rotting = hasEffectFlag(target, 'necrosis');
      const drank = rotting ? 0 : Math.round(Math.min(target.maxHp - target.hp, roll));
      target.hp += drank;
      this.emit({ ...base, hit: true, damage: 0, crit, elementMult: round(elementMult, 2), absorbed: 0, targetHp: Math.round(target.hp), ...(drank > 0 ? { drank } : {}) });
      if (rotting) this.rot(target, roll);
      this.maybeRiposte(actor, target, kind, aoe, opts);
      return;
    }

    let absorbed = 0;
    const shield = target.effects.find((e) => e.shieldHp && e.shieldHp > 0);
    if (shield) {
      absorbed = Math.min(shield.shieldHp!, damage);
      shield.shieldHp! -= absorbed;
      damage -= absorbed;
      if (shield.shieldHp! <= 0) {
        target.effects = target.effects.filter((e) => e !== shield);
        this.emit({ type: 'effectExpired', round: this.round, target: target.id, effect: shield.id });
      }
    }
    // Shelter: a guardian of the target's side takes part of the blow under its shell.
    let guardian: Combatant | undefined;
    let sheltered = 0;
    if (damage > 0 && target.side !== actor.side) {
      const sh = target.effects.find((e) => EFFECTS[e.id]?.shelter && e.sourceId && e.sourceId !== target.id);
      const g = sh ? this.byId.get(sh.sourceId!) : undefined;
      if (g && g.state === 'active' && g.side === target.side) {
        guardian = g;
        sheltered = Math.round(damage * EFFECTS[sh!.id]!.shelter!);
        damage -= sheltered;
      }
    }
    const room = this.lethalRoom(target);
    const held = damage >= target.hp && room < target.hp;
    const real = Math.min(damage, room);
    target.hp -= real;
    // Blows on its own side (charmed) are no credit to the attacker.
    if (target.side !== actor.side) actor.damageDealt += real;
    target.lastDamageElement = element;

    let healed: number | undefined;
    let rotted = 0;
    if (ability.lifesteal && real > 0) {
      const drain = real * ability.lifesteal * effectMod(actor, 'healingTaken') * (this.arena?.healing ?? 1);
      // Necrosis: the stolen life rots in the attacker.
      if (hasEffectFlag(actor, 'necrosis')) rotted = drain;
      else {
        healed = Math.round(Math.min(actor.maxHp - actor.hp, drain));
        actor.hp += healed;
      }
    }
    if (ability.momentum) actor.streak = { target: target.id, n: actor.streak?.target === target.id ? actor.streak.n + 1 : 1 };

    if (target.side !== actor.side) {
      if (!this.hitThisRound.has(target.id)) this.hitThisRound.set(target.id, new Set());
      this.hitThisRound.get(target.id)!.add(actor.id);
    }

    this.emit({ ...base, hit: true, damage: real, crit, elementMult: round(elementMult, 2), absorbed, targetHp: Math.round(target.hp), healed, ...(exec > 1 ? { execute: true } : {}), ...(pack > 0 ? { pack } : {}), ...(held ? { undying: true } : {}), ...(streak > 0 ? { momentum: streak } : {}) });
    if (rotted > 0) this.rot(actor, rotted);
    // The guardian's armour softens its share.
    if (guardian && sheltered > 0) {
      this.splash(actor, guardian, Math.round(sheltered * (1 - mitigation(guardian, kind, this.sides[guardian.side].orders, cfg))), 'shelter', target.id);
    }
    // Strings: the blow echoes onto every other strung creature of the target's side.
    const echo = real > 0 ? effectValue(target, 'link') : 0;
    if (echo > 0) {
      for (const o of this.active(target.side)) if (o !== target && effectValue(o, 'link') > 0) this.splash(actor, o, Math.round(real * echo), 'echo', target.id);
    }
    // Thorns: part of a melee blow comes back to the attacker.
    const thorns = kind === 'melee' && real > 0 ? Math.round(real * effectMod(target, 'thorns')) : 0;
    if (thorns > 0) this.reflect(target, actor, thorns);
    // A spell mirror sends part of a spell back to its caster.
    const mirror = kind === 'spell' && real > 0 && actor.state === 'active' ? Math.round(real * effectMod(target, 'spellReflect')) : 0;
    if (mirror > 0) this.reflect(target, actor, mirror, true);

    const m = cfg.combat.morale;
    if (crit) this.changeMorale(actor, m.critDealt);
    if (real >= target.maxHp * m.heavyHitFraction) {
      this.changeMorale(target, m.heavyHitTaken);
      if (target.hp > 0) this.maybeInjure(target, cfg.combat.injury.onHeavyHit);
    }

    if (target.hp <= 0) {
      this.knockOut(target, actor);
      return;
    }
    if (ability.fear) this.changeMorale(target, -ability.fear);
    if (ability.staminaDrain) this.drainStamina(actor, ability, target);
    if (ability.dispel || ability.steal) this.dispel(actor, ability, target);
    this.applyAbilityEffects(actor, ability, target, 'target');
    if ((ability.pull || ability.push) && target.side !== actor.side) this.displace(actor, ability, target);
    if (!aoe && actor.state === 'active') this.applyAbilityEffects(actor, ability, actor, 'self');
    this.checkLowHpRage(target);
    this.checkTransform(target);
    if (actor.state === 'active') {
      this.checkLowHpRage(actor);
      this.checkTransform(actor);
    }
    this.maybeRiposte(actor, target, kind, aoe, opts);
  }

  /** Health a blow may take before the creature falls: all of it, or all but 1 while an undying effect holds. */
  private lethalRoom(c: Combatant): number {
    return hasEffectFlag(c, 'undying') ? Math.max(0, c.hp - 1) : c.hp;
  }

  /** Riposte: a defender on guard may answer a melee attack with its basic attack (once per action, never a riposte to a riposte). */
  private maybeRiposte(attacker: Combatant, defender: Combatant, kind: string, aoe: boolean, opts: { riposte?: boolean }) {
    if (kind !== 'melee' || aoe || opts.riposte || defender.side === attacker.side) return;
    if (defender.state !== 'active' || attacker.state !== 'active' || this.riposted.has(defender.id)) return;
    const p = effectMod(defender, 'riposte');
    if (p <= 0 || defender.effects.some((e) => EFFECTS[e.id]?.kind === 'stun')) return;
    this.riposted.add(defender.id);
    if (!this.rng.chance(p)) return;
    const basic = SPECIES[defender.speciesId]?.basic[0];
    const ab = basic ? ABILITIES[basic] : undefined;
    if (ab) this.attack(defender, attacker, ab, false, false, { riposte: true });
  }

  /** Chain: the blow leaps from its first target to other enemies, weaker at each leap. */
  private chainFrom(actor: Combatant, first: Combatant, ability: AbilityDef, foes: Combatant[], charmed: boolean) {
    let pool = inReach(foes).filter((c) => c.state === 'active' && c.id !== first.id);
    for (let k = 1; k <= (ability.chain ?? 0) && pool.length && actor.state === 'active'; k++) {
      const next = this.rng.pick(pool);
      pool = pool.filter((c) => c !== next);
      this.attack(actor, next, ability, true, false, { chain: k, ...(charmed ? { charmed: true } : {}) });
    }
  }

  /** Dispel: tears the target's beneficial effects off (a steal hands them to the user). Returns true if any. */
  private dispel(actor: Combatant, ability: AbilityDef, target: Combatant): boolean {
    if (target.state !== 'active') return false;
    const gone = target.effects.filter((e) => isDispellable(e.id, e.remaining));
    if (!gone.length) return false;
    target.effects = target.effects.filter((e) => !gone.includes(e));
    const stolen = Boolean(ability.steal) && actor.state === 'active' && actor.side !== target.side;
    this.emit({ type: 'dispel', round: this.round, actor: actor.id, target: target.id, ability: ability.id, removed: gone.map((e) => e.id), ...(stolen ? { stolen: true } : {}) });
    if (stolen) for (const e of gone) this.addEffect(actor, e.id, e.remaining, actor.id, true, e.stacks ?? 1);
    return true;
  }

  /** A time bomb goes off: a share of the creature's health, armour does not help. */
  private detonate(c: Combatant, effect: string, share: number, sourceId?: string) {
    const real = Math.min(Math.max(1, Math.round(c.maxHp * share)), this.lethalRoom(c));
    c.hp -= real;
    const src = sourceId ? this.byId.get(sourceId) : undefined;
    if (src && src.side !== c.side) src.damageDealt += real;
    this.emit({ type: 'effectTick', round: this.round, target: c.id, effect, amount: -real, hp: c.hp });
    if (c.hp <= 0) this.knockOut(c, src);
    else this.checkTransform(c);
  }

  /** Round of the last break before now (0 before the first). */
  private lastBreakRound(): number {
    return Math.max(0, ...this.cfg.match.breakRounds.filter((r) => r < this.round));
  }

  /** A creature of this side knocked out since the last break, still lying in its line. */
  canRaise(c: Combatant, side: Side): boolean {
    return c.side === side && c.state === 'ko' && !c.replaced && (c.leftRound ?? 0) > this.lastBreakRound();
  }

  /** Raise: a fallen ally gets back on its feet. */
  private raise(actor: Combatant, ability: AbilityDef, t: Combatant) {
    t.state = 'active';
    t.leftRound = null;
    t.effects = [];
    t.hp = Math.max(1, Math.round(t.maxHp * (ability.raise ?? 0.3)));
    t.morale = Math.max(t.morale, 50);
    // Species passives come back (a one-time revive already used stays used).
    for (const p of SPECIES[t.speciesId]?.passives ?? []) if (!EFFECTS[p]?.revive) this.addEffect(t, p, 999, undefined, true);
    this.emit({ type: 'revive', round: this.round, target: t.id, effect: ability.id, hp: t.hp, by: actor.id, ability: ability.id, stamina: Math.round(t.stamina) });
    for (const ally of this.active(actor.side)) if (ally.id !== t.id) this.changeMorale(ally, this.cfg.combat.morale.critDealt);
  }

  /** Metamorphosis: below the threshold, the passive gives way to the creature's true form (once). */
  private checkTransform(c: Combatant) {
    if (c.state !== 'active') return;
    const shift = c.effects.find((e) => {
      const def = EFFECTS[e.id];
      return def?.transformBelow !== undefined && def.transformInto && hpFraction(c) < def.transformBelow;
    });
    if (!shift) return;
    const into = EFFECTS[shift.id]!.transformInto!;
    c.effects = c.effects.filter((e) => e !== shift);
    this.emit({ type: 'effectExpired', round: this.round, target: c.id, effect: shift.id });
    this.addEffect(c, into, 999, undefined, true);
    this.emit({ type: 'transform', round: this.round, actor: c.id, effect: into });
  }

  /** Cover points of a side: its creatures standing in the front line (tanks count more). */
  coverPoints(side: Side): number {
    return coverPoints(this.combatants.filter((c) => c.side === side && c.state === 'active' && c.line === 'front'), this.cfg);
  }

  private reflect(from: Combatant, to: Combatant, amount: number, spell = false) {
    if (to.state !== 'active') return;
    const real = Math.min(amount, this.lethalRoom(to));
    to.hp -= real;
    from.damageDealt += real;
    this.emit({ type: 'thorns', round: this.round, actor: from.id, target: to.id, amount: real, hp: Math.round(to.hp), ...(spell ? { spell: true } : {}) });
    if (to.hp <= 0) this.knockOut(to, from);
  }

  /** Removes stamina from a target. Returns true if any was drained. */
  private drainStamina(actor: Combatant, ability: AbilityDef, target: Combatant): boolean {
    if (target.state !== 'active') return false;
    const amount = Math.round(Math.min(target.stamina, ability.staminaDrain ?? 0));
    if (amount <= 0) return false;
    target.stamina -= amount;
    this.emit({ type: 'drain', round: this.round, actor: actor.id, target: target.id, ability: ability.id, amount, stamina: Math.round(target.stamina) });
    return true;
  }

  /** Healing stops effects such as bleeding. */
  private stopOnHeal(target: Combatant) {
    for (const e of target.effects.filter((x) => EFFECTS[x.id]?.endsOnHeal)) {
      target.effects = target.effects.filter((x) => x !== e);
      this.emit({ type: 'effectExpired', round: this.round, target: target.id, effect: e.id });
    }
  }

  private checkLowHpRage(c: Combatant) {
    if (c.lowHpRageUsed || c.state !== 'active') return;
    let threshold = 0;
    for (const t of c.traits) threshold = Math.max(threshold, TRAITS[t]?.combat?.enrageBelowHp ?? 0);
    if (threshold > 0 && hpFraction(c) < threshold) {
      c.lowHpRageUsed = true;
      this.addEffect(c, 'enraged', this.cfg.combat.rage.duration, undefined, true);
      this.emit({ type: 'enrage', round: this.round, actor: c.id, reason: 'lowHp' });
    }
  }

  private knockOut(target: Combatant, by?: Combatant) {
    const cfg = this.cfg;
    // A one-time passive (skeleton) puts it back on its feet instead.
    const revive = target.effects.find((e) => EFFECTS[e.id]?.revive);
    if (revive) {
      target.effects = target.effects.filter((e) => e !== revive);
      target.hp = Math.max(1, Math.round(target.maxHp * EFFECTS[revive.id]!.revive!));
      this.emit({ type: 'revive', round: this.round, target: target.id, effect: revive.id, hp: target.hp });
      return;
    }
    // A living hive bursts open when it falls.
    const burster = target.effects.find((e) => EFFECTS[e.id]?.deathBurst);
    target.hp = 0;
    target.state = 'ko';
    target.leftRound = this.round;
    target.effects = [];
    this.emit({ type: 'ko', round: this.round, target: target.id, by: by?.id });
    if (by && by.id === this.acting && by.side !== target.side) this.kills++;
    this.maybeInjure(target, cfg.combat.injury.onKo);
    const m = cfg.combat.morale;
    for (const ally of this.active(target.side)) {
      this.changeMorale(ally, m.allyKo);
      if (ally.traits.some((t) => TRAITS[t]?.combat?.enrageOnAllyKo) && !hasEffect(ally, 'enraged')) {
        this.addEffect(ally, 'enraged', cfg.combat.rage.duration, undefined, true);
        this.emit({ type: 'enrage', round: this.round, actor: ally.id, reason: 'allyKo' });
      } else if (ally.bonds[target.id] === 'friend' && !hasEffect(ally, 'avenging') && !hasEffect(ally, 'enraged')) {
        // A friend has fallen: the other fights on to avenge it.
        this.addEffect(ally, 'avenging', cfg.combat.bonds.avengeRounds, undefined, true);
        this.emit({ type: 'enrage', round: this.round, actor: ally.id, reason: 'friendKo', friend: target.id });
      }
    }
    for (const enemy of this.active(other(target.side))) this.changeMorale(enemy, m.enemyKo);
    if (burster) this.burst(target, EFFECTS[burster.id]!);
  }

  /** Death burst: the swarm of a fallen creature hits every enemy on the field (armour does not help). */
  private burst(from: Combatant, def: EffectDef) {
    const amount = Math.max(1, Math.round(from.maxHp * (def.deathBurst ?? 0)));
    for (const e of this.active(other(from.side))) {
      this.splash(from, e, amount, 'burst');
      if (def.burstEffect && e.state === 'active' && !this.ward(e, from, def.burstEffect)) {
        this.addEffect(e, def.burstEffect, EFFECTS[def.burstEffect]?.defaultDuration ?? 2, from.id);
      }
    }
  }

  /** Damage passed on to another creature (shelter, strings, burst): no roll, no armour. `by` is credited. */
  private splash(by: Combatant, target: Combatant, amount: number, cause: 'shelter' | 'echo' | 'burst', via?: string) {
    if (target.state !== 'active' || amount <= 0) return;
    const real = Math.min(amount, this.lethalRoom(target));
    if (real <= 0) return;
    target.hp -= real;
    if (by.side !== target.side) by.damageDealt += real;
    this.emit({ type: 'splash', round: this.round, actor: by.id, target: target.id, amount: real, hp: Math.round(target.hp), cause, ...(via ? { via } : {}) });
    if (target.hp <= 0) this.knockOut(target, by);
    else this.checkTransform(target);
  }

  /** Necrosis: healing that hurts instead. Returns true if it knocked the creature out. */
  private rot(c: Combatant, amount: number): boolean {
    const fx = c.effects.find((e) => EFFECTS[e.id]?.necrosis);
    if (!fx || c.state !== 'active') return false;
    const real = Math.min(Math.max(1, Math.round(amount)), this.lethalRoom(c));
    if (real <= 0) return false;
    c.hp -= real;
    const src = fx.sourceId ? this.byId.get(fx.sourceId) : undefined;
    if (src && src.side !== c.side) src.damageDealt += real;
    this.emit({ type: 'effectTick', round: this.round, target: c.id, effect: fx.id, amount: -real, hp: c.hp });
    if (c.hp <= 0) {
      this.knockOut(c, src);
      return true;
    }
    this.checkTransform(c);
    return false;
  }

  /** Grasp (back line → front line) or toss (front line → back line); huge or burrowed creatures stay put. */
  private displace(actor: Combatant, ability: AbilityDef, t: Combatant) {
    const to = ability.pull ? 'front' : 'back';
    if (t.state !== 'active' || t.line === to || !displaceable(t, this.cfg)) return;
    t.line = to;
    this.emit({ type: 'displace', round: this.round, actor: actor.id, target: t.id, ability: ability.id, line: to });
  }

  /**
   * Tempo: rounds added to an enemy's skill cooldowns (resisted with focus, blocked by a ward) or taken off an
   * ally's. Returns true if any cooldown moved.
   */
  private shiftCooldowns(actor: Combatant, ability: AbilityDef, t: Combatant): boolean {
    const shift = ability.cooldownShift ?? 0;
    if (!shift || t.state !== 'active') return false;
    if (t.side !== actor.side && shift > 0) {
      if (!this.rng.chance(this.cfg.combat.damage.tempoChance * (1 - t.attrs.focus * 0.015))) return false;
      if (this.ward(t, actor, null)) return false;
    }
    let moved = false;
    for (const id of t.abilities) {
      const ab = ABILITIES[id];
      if (!ab || ab.cooldown <= 0) continue;
      const cur = t.cooldowns[id] ?? 0;
      const next = Math.max(0, cur + shift);
      if (next === cur) continue;
      t.cooldowns[id] = next;
      moved = true;
    }
    if (!moved) return false;
    const cooldowns = Object.fromEntries(Object.entries(t.cooldowns).filter(([, v]) => v > 0));
    this.emit({ type: 'tempo', round: this.round, actor: actor.id, target: t.id, ability: ability.id, shift, cooldowns });
    return true;
  }

  /** A ward spends one stack to block a harmful effect (or a tempo, `effect` null) an enemy lays. Returns true if blocked. */
  private ward(target: Combatant, by: Combatant, effect: string | null): boolean {
    const w = target.effects.find((e) => EFFECTS[e.id]?.ward);
    if (!w) return false;
    w.stacks = (w.stacks ?? 1) - 1;
    this.emit({ type: 'warded', round: this.round, target: target.id, by: by.id, ward: w.id, effect });
    if (w.stacks <= 0) {
      target.effects = target.effects.filter((e) => e !== w);
      this.emit({ type: 'effectExpired', round: this.round, target: target.id, effect: w.id });
    }
    return true;
  }

  private maybeInjure(c: Combatant, baseChance: number) {
    let mult = (0.5 + c.injuryProneness / 20) * (1 + (c.preFatigue / 100) * this.cfg.combat.fatigue.injuryFromFatigue);
    for (const t of c.traits) mult *= TRAITS[t]?.training?.injuryMult ?? 1;
    if (!this.rng.chance(baseChance * mult * this.cfg.combat.injury.pronenessWeight)) return;
    const pool = Object.values(INJURIES).filter((i) => i.cause === 'any' || i.cause === c.lastDamageElement);
    const inj = this.rng.weighted(pool, (i) => i.weight * (i.cause === c.lastDamageElement ? 2 : 1));
    const weeks = this.rng.int(inj.weeks[0], inj.weeks[1]);
    const list = this.injuries.get(c.id) ?? [];
    if (list.some((x) => x.injuryId === inj.id)) return;
    list.push({ injuryId: inj.id, weeks });
    this.injuries.set(c.id, list);
    this.emit({ type: 'injury', round: this.round, target: c.id, injuryId: inj.id, weeks });
  }

  private changeMorale(c: Combatant, delta: number) {
    c.morale = clamp(c.morale + scaledMoraleDelta(c, delta, this.cfg), 0, 100);
  }

  // ——— Ending ———

  private checkVictory(): boolean {
    const alive0 = this.active(0).length;
    const alive1 = this.active(1).length;
    if (alive0 > 0 && alive1 > 0) return false;
    let winner: Side;
    if (alive0 === 0 && alive1 === 0) winner = this.pointsWinner();
    else winner = alive0 > 0 ? 0 : 1;
    this.finish(winner, 'ko');
    return true;
  }

  /**
   * Judges: share of the opponents' health actually removed — every opponent that entered the arena (those taken off
   * count with the health they had left), healing deducted. A side that heals well keeps its health and the points.
   */
  judgeScore(side: Side): number {
    const opp = this.combatants.filter((c) => c.side === other(side) && c.enteredRound !== null);
    const total = opp.reduce((s, c) => s + c.maxHp, 0);
    const left = opp.reduce((s, c) => s + (c.state === 'ko' ? 0 : Math.max(0, Math.round(c.hp))), 0);
    return total ? clamp(Math.round((100 * (total - left)) / total), 0, 100) : 0;
  }

  private pointsWinner(): Side {
    const s0 = this.judgeScore(0);
    const s1 = this.judgeScore(1);
    if (s0 !== s1) return s0 > s1 ? 0 : 1;
    const h0 = this.teamHealth(0);
    const h1 = this.teamHealth(1);
    if (h0 !== h1) return h0 > h1 ? 0 : 1;
    return this.rng.chance(0.5) ? 0 : 1;
  }

  private endByPoints() {
    this.finish(this.pointsWinner(), 'points');
  }

  private finish(winner: Side, method: MatchOutcome['method']) {
    const score: [number, number] = [this.judgeScore(0), this.judgeScore(1)];
    this.outcome = { winner, method, rounds: this.round, score };
    this.phase = 'ended';
    if (!this.events.some((e) => e.type === 'roundEnd' && e.round === this.round)) {
      this.emit({
        type: 'roundEnd',
        round: this.round,
        snapshot: this.snapshot(),
      });
    }
    this.emit({ type: 'matchEnd', round: this.round, winner, method, score });
  }
}

export function other(side: Side): Side {
  return side === 0 ? 1 : 0;
}

/** Visible attributes + trait and scar modifiers, clamped to 1–20. */
export function effectiveAttributes(cr: Creature): Attributes {
  const out = { ...cr.attributes };
  const all = [...cr.traits.map((t) => TRAITS[t]?.combat?.attrMods), ...(cr.scars ?? []).map((s) => SCARS[s.id]?.attrMods)];
  for (const mods of all) {
    if (!mods) continue;
    for (const k of ATTRIBUTE_KEYS) if (mods[k]) out[k] = clamp(out[k] + mods[k]!, 1, 20);
  }
  return out;
}

export function abilityDef(id: string): AbilityDef {
  const a = ABILITIES[id];
  if (!a) throw new Error(`Unknown ability ${id}`);
  return a;
}

/** Friends and rivals of a creature (its relations past the thresholds of `club.relations`). */
function bondsOf(relations: Record<string, number>, cfg: GameConfig): Record<string, 'friend' | 'rival'> {
  const r = cfg.club.relations;
  const out: Record<string, 'friend' | 'rival'> = {};
  for (const [id, v] of Object.entries(relations)) {
    if (v >= r.friend) out[id] = 'friend';
    else if (v <= r.rival) out[id] = 'rival';
  }
  return out;
}
