import { describe, expect, it } from 'vitest';
import { Rng, deriveSeed } from '../src/core/rng.ts';
import { ABILITIES } from '../src/data/abilities.ts';
import { DEFAULT_CONFIG } from '../src/data/config/index.ts';
import { EFFECTS } from '../src/data/effects.ts';
import { FR_ABILITIES, FR_EFFECTS, FR_SPECIES } from '../src/data/i18n/fr.ts';
import { SPECIES } from '../src/data/species.ts';
import { Combat } from '../src/engine/combat/combat.ts';
import { critChance, hitChance } from '../src/engine/combat/formulas.ts';
import { simulateMatch } from '../src/engine/combat/simulate.ts';
import { applyEvent, initialView } from '../src/engine/combat/view.ts';
import { Commentator } from '../src/engine/commentary/commentator.ts';
import type { Combatant, MatchSetup } from '../src/engine/combat/types.ts';
import { DEFAULT_ORDERS, generateTeam } from '../src/engine/team/team.ts';
import { SPECIES_ICONS } from '../src/ui/icons/gameIcons.ts';
import { effectMark } from '../src/ui/screens/arena/matchFx.ts';

const WAVE8 = ['lynx', 'chameleon', 'vulture', 'totem'];

function setup(seed: string | number, pool?: string[], pool2?: string[]): MatchSetup {
  const rng = new Rng(deriveSeed('w8-teams', seed));
  return {
    seed,
    teams: [generateTeam(rng, { quality: 'professional', speciesPool: pool }), generateTeam(rng, { quality: 'professional', speciesPool: pool2 })],
  };
}

function cast(c: Combat, actor: Combatant, ability: string, target: Combatant | null) {
  actor.stamina = actor.maxStamina;
  c['execute'](actor, { type: 'ability', ability: ABILITIES[ability]!, target, flank: false, score: 1 });
}

describe('wave 8 species', () => {
  it('four new species, each with a basic attack, five known skills, an icon and French texts', () => {
    for (const id of WAVE8) {
      const sp = SPECIES[id]!;
      expect(sp, id).toBeDefined();
      expect(sp.skills.length).toBe(5);
      for (const a of [...sp.basic, ...sp.skills]) {
        expect(ABILITIES[a], `${id}: ${a}`).toBeDefined();
        expect(FR_ABILITIES[a], `${id}: ${a}`).toBeDefined();
      }
      expect(SPECIES_ICONS[id], id).toBeDefined();
      expect(FR_SPECIES[id], id).toBeDefined();
    }
    for (const e of ['keen-sighted', 'killer-instinct']) {
      expect(FR_EFFECTS[e], e).toBeDefined();
      expect(effectMark(e), e).toBeDefined();
    }
  });

  it('matches between the new species end, every event is narrated without a placeholder, and the view follows', () => {
    for (let i = 0; i < 10; i++) {
      const s = setup(`mix-${i}`, WAVE8, ['orc', 'elf', 'troll', 'goblin', 'centaur']);
      const r = simulateMatch(s);
      expect(r.outcome.rounds).toBeGreaterThan(0);
      for (const lang of ['en', 'fr'] as const) {
        const lines = new Commentator(r.seed, r.roster, [s.teams[0].name, s.teams[1].name], undefined, lang).narrateAll(r.events);
        for (const l of lines) expect(l.text, l.text).not.toMatch(/\{\w+\}|undefined|NaN/);
      }
      let view = initialView(r.roster);
      for (const e of r.events) view = applyEvent(view, e);
      expect(view.ended).toBe(true);
    }
  });

  it('the new buffs are used in matches', () => {
    const used = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const r = simulateMatch(setup(`use-${i}`, WAVE8, ['orc', 'troll', 'minotaur']));
      for (const e of r.events) if (e.type === 'buff') used.add(e.ability);
    }
    for (const a of ['lend-sight', 'call-the-openings', 'circling-omen', 'hunters-spirit']) expect(used.has(a), a).toBe(true);
  });
});

describe('wave 8 buffs', () => {
  it('keen sight: every ally aims better', () => {
    const c = new Combat(setup(1, ['chameleon'], ['goblin']));
    const [chameleon, ally] = c.active(0);
    const foe = c.active(1)[0]!;
    // A clumsy striker against a quick target, far from the cap.
    ally!.attrs.attack = 4;
    ally!.attrs.accuracy = 4;
    foe.attrs.speed = 20;
    foe.attrs.defense = 18;
    const ctx = { flank: false, combo: false, orders: DEFAULT_ORDERS };
    const ability = ABILITIES[SPECIES[ally!.speciesId]!.basic[0]!]!;
    const before = hitChance(ally!, foe, ability, ctx, DEFAULT_CONFIG);
    cast(c, chameleon!, 'call-the-openings', null);
    expect(ally!.effects.some((e) => e.id === 'keen-sighted')).toBe(true);
    expect(hitChance(ally!, foe, ability, ctx, DEFAULT_CONFIG)).toBeGreaterThan(before);
  });

  it('killer instinct: the ally it is given to lands more critical hits', () => {
    const c = new Combat(setup(2, ['totem'], ['troll']));
    const [totem, ally] = c.active(0);
    const ability = ABILITIES[SPECIES[ally!.speciesId]!.basic[0]!]!;
    const before = critChance(ally!, ability, DEFAULT_CONFIG);
    cast(c, totem!, 'hunters-spirit', ally!);
    expect(ally!.effects.some((e) => e.id === 'killer-instinct')).toBe(true);
    expect(critChance(ally!, ability, DEFAULT_CONFIG)).toBeCloseTo(before + EFFECTS['killer-instinct']!.mods!.critBonus!, 5);
  });

  it('the same seed and teams replay the same match', () => {
    const s = setup('replay', WAVE8, WAVE8);
    expect(simulateMatch(s).events).toEqual(simulateMatch(s).events);
  });
});
