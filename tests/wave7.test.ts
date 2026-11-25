import { describe, expect, it } from 'vitest';
import { Rng, deriveSeed } from '../src/core/rng.ts';
import { ABILITIES } from '../src/data/abilities.ts';
import { EFFECTS } from '../src/data/effects.ts';
import { FR_SPECIES } from '../src/data/i18n/fr.ts';
import { SPECIES } from '../src/data/species.ts';
import { chooseAction } from '../src/engine/combat/ai.ts';
import { Combat } from '../src/engine/combat/combat.ts';
import { simulateMatch } from '../src/engine/combat/simulate.ts';
import { applyEvent, initialView } from '../src/engine/combat/view.ts';
import { Commentator } from '../src/engine/commentary/commentator.ts';
import type { Combatant, MatchEvent, MatchSetup } from '../src/engine/combat/types.ts';
import { generateTeam } from '../src/engine/team/team.ts';
import { SPECIES_ICONS } from '../src/ui/icons/gameIcons.ts';

const WAVE7 = [
  'giant-squid', 'mammoth', 'abyssal-turtle', 'living-hive', 'giant-porcupine', 'war-rhino', 'dream-sloth', 'sage-owl',
  'dune-shark', 'reaper', 'cursed-marionette', 'storm-jelly', 'sacred-scarab', 'smilodon', 'abyssal-angler', 'cultist',
  'scarecrow', 'giant-flytrap', 'pangolin', 'giant-crab',
];

function setup(seed: string | number, pool?: string[], pool2?: string[]): MatchSetup {
  const rng = new Rng(deriveSeed('w7-teams', seed));
  return {
    seed,
    teams: [generateTeam(rng, { quality: 'professional', speciesPool: pool }), generateTeam(rng, { quality: 'professional', speciesPool: pool2 })],
  };
}

function addEffect(c: Combat, target: Combatant, id: string, source?: Combatant, stacks = 1) {
  c['addEffect'](target, id, EFFECTS[id]!.defaultDuration, source?.id, false, stacks);
}

function strike(c: Combat, actor: Combatant, ability: string, target: Combatant | null) {
  actor.stamina = actor.maxStamina;
  c['execute'](actor, { type: 'ability', ability: ABILITIES[ability]!, target, flank: false, score: 1 });
}

/** Strikes until an event of this type shows up (blows can miss), keeping both creatures standing. */
function strikeUntil(c: Combat, actor: Combatant, ability: string, target: Combatant, type: MatchEvent['type'], tries = 30): boolean {
  for (let i = 0; i < tries; i++) {
    const before = c.events.length;
    target.hp = target.maxHp;
    strike(c, actor, ability, target);
    if (c.events.slice(before).some((e) => e.type === type)) return true;
  }
  return false;
}

const since = (c: Combat, n: number) => c.events.slice(n);

describe('wave 7 species', () => {
  it('twenty new species, each with a basic attack, five known skills, an icon and a French name', () => {
    for (const id of WAVE7) {
      const sp = SPECIES[id]!;
      expect(sp, id).toBeDefined();
      expect(sp.skills.length).toBe(5);
      for (const a of [...sp.basic, ...sp.skills]) expect(ABILITIES[a], `${id}: ${a}`).toBeDefined();
      for (const p of sp.passives ?? []) expect(EFFECTS[p], `${id}: ${p}`).toBeDefined();
      expect(SPECIES_ICONS[id], id).toBeDefined();
      expect(FR_SPECIES[id], id).toBeDefined();
    }
  });

  it('matches between the new species end, every event is narrated without a placeholder, and the view follows', () => {
    for (let i = 0; i < 12; i++) {
      const s = setup(`mix-${i}`, WAVE7, WAVE7);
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

  it('the same seed and teams replay the same match', () => {
    const s = setup('replay', WAVE7, WAVE7);
    expect(simulateMatch(s).events).toEqual(simulateMatch(s).events);
  });
});

describe('wave 7 mechanics', () => {
  it('grasp: a foe hit in the back line is dragged into the front line; a huge one stays put', () => {
    const c = new Combat(setup(1, ['giant-squid'], ['elf']));
    const squid = c.active(0)[0]!;
    const elf = c.active(1)[0]!;
    elf.line = 'back';
    expect(strikeUntil(c, squid, 'grasping-tentacle', elf, 'displace')).toBe(true);
    expect(elf.line).toBe('front');

    const c2 = new Combat(setup(2, ['giant-squid'], ['mammoth']));
    const mammoth = c2.active(1)[0]!;
    mammoth.line = 'back';
    expect(strikeUntil(c2, c2.active(0)[0]!, 'grasping-tentacle', mammoth, 'displace', 15)).toBe(false);
    expect(mammoth.line).toBe('back');
  });

  it('toss: a foe hit in the front line is thrown into the back line', () => {
    const c = new Combat(setup(3, ['mammoth'], ['orc']));
    const orc = c.active(1)[0]!;
    orc.line = 'front';
    expect(strikeUntil(c, c.active(0)[0]!, 'tusk-toss', orc, 'displace')).toBe(true);
    expect(orc.line).toBe('back');
  });

  it('shelter: the guardian takes part of every blow on the ally it shelters', () => {
    const c = new Combat(setup(4, ['abyssal-turtle', 'elf'], ['orc']));
    const [turtle, ally] = c.active(0);
    const orc = c.active(1)[0]!;
    addEffect(c, ally!, 'sheltered', turtle);
    const n = c.events.length;
    expect(strikeUntil(c, orc, 'axe-swing', ally!, 'splash')).toBe(true);
    const sp = since(c, n).find((e) => e.type === 'splash');
    expect(sp?.type === 'splash' && sp.cause === 'shelter' && sp.target === turtle!.id && sp.via === ally!.id).toBe(true);
  });

  it('death burst: a fallen hive hurts and poisons every enemy', () => {
    const c = new Combat(setup(5, ['living-hive'], ['orc']));
    const hive = c.active(0)[0]!;
    const n = c.events.length;
    c['knockOut'](hive, c.active(1)[0]);
    const bursts = since(c, n).filter((e) => e.type === 'splash' && e.cause === 'burst');
    expect(bursts.length).toBe(c.active(1).length);
    for (const e of c.active(1)) expect(e.effects.some((x) => x.id === 'poisoned')).toBe(true);
  });

  it('charges: a limited ability is never chosen once spent', () => {
    const c = new Combat(setup(6, ['giant-porcupine'], ['orc']));
    const p = c.active(0)[0]!;
    p.abilities = ['quill-jab', 'quill-storm'];
    const t = c.active(1)[0]!;
    strike(c, p, 'quill-storm', t);
    strike(c, p, 'quill-storm', t);
    expect(p.uses?.['quill-storm']).toBe(2);
    p.cooldowns = {};
    p.stamina = p.maxStamina;
    for (let i = 0; i < 20; i++) {
      const a = chooseAction(c['ai'], p, { priority: 'nearest' });
      expect(a.type === 'ability' && a.ability.id === 'quill-storm').toBe(false);
    }
  });

  it('momentum: each blow in a row on the same target counts', () => {
    const c = new Combat(setup(7, ['war-rhino'], ['troll']));
    const rhino = c.active(0)[0]!;
    const t = c.active(1)[0]!;
    const n = c.events.length;
    for (let i = 0; i < 12; i++) {
      t.hp = t.maxHp;
      strike(c, rhino, 'horn-thrust', t);
    }
    const counts = since(c, n).filter((e) => e.type === 'attack' && e.hit).map((e) => (e.type === 'attack' ? (e.momentum ?? 0) : 0));
    expect(counts[0]).toBe(0);
    expect(Math.max(...counts)).toBe(3);
  });

  it('tempo: a lullaby delays a foe’s skills, wise counsel brings an ally’s back sooner', () => {
    const c = new Combat(setup(8, ['dream-sloth', 'sage-owl'], ['orc']));
    const [sloth, owl] = c.active(0);
    const orc = c.active(1)[0]!;
    orc.attrs.focus = 1;
    expect(strikeUntil(c, sloth!, 'lullaby', orc, 'tempo')).toBe(true);
    const skill = orc.abilities.find((id) => (ABILITIES[id]?.cooldown ?? 0) > 0)!;
    expect(orc.cooldowns[skill]).toBeGreaterThan(0);

    if (!sloth!.abilities.includes('lullaby')) sloth!.abilities.push('lullaby');
    sloth!.cooldowns = { lullaby: 4 };
    strike(c, owl!, 'wise-counsel', sloth!);
    expect(sloth!.cooldowns.lullaby).toBe(2);
  });

  it('blood scent: a dune shark that knocks a foe out acts again at once', () => {
    const c = new Combat(setup(9, ['dune-shark'], ['goblin']));
    const shark = c.active(0)[0]!;
    for (const f of c.active(1)) f.hp = 1;
    shark.stamina = shark.maxStamina;
    for (let i = 0; i < 10 && !c.events.some((e) => e.type === 'frenzy'); i++) {
      shark.rushRound = undefined;
      c['takeTurn'](shark);
    }
    expect(c.events.some((e) => e.type === 'frenzy' && e.actor === shark.id)).toBe(true);
  });

  it('necrosis: a heal hurts a rotting creature instead', () => {
    const c = new Combat(setup(10, ['unicorn'], ['reaper']));
    const healer = c.active(0)[0]!;
    const ally = c.active(0)[1] ?? healer;
    addEffect(c, ally, 'necrotic', c.active(1)[0]);
    ally.hp = Math.round(ally.maxHp / 2);
    const before = ally.hp;
    const n = c.events.length;
    c['resolveAbility'](healer, { type: 'ability', ability: ABILITIES['healing-waters'] ?? ABILITIES['fey-mend']!, target: ally, flank: false, score: 1 }, ABILITIES['fey-mend']!);
    expect(ally.hp).toBeLessThan(before);
    expect(since(c, n).some((e) => e.type === 'heal')).toBe(false);
    expect(since(c, n).some((e) => e.type === 'effectTick' && e.effect === 'necrotic' && e.amount < 0)).toBe(true);
  });

  it('strings: a blow on a strung creature echoes onto the other strung ones', () => {
    const c = new Combat(setup(11, ['cursed-marionette'], ['orc']));
    const m = c.active(0)[0]!;
    const [a, b] = c.active(1);
    addEffect(c, a!, 'strung', m);
    addEffect(c, b!, 'strung', m);
    const n = c.events.length;
    expect(strikeUntil(c, c.active(0)[0]!, 'string-lash', a!, 'splash')).toBe(true);
    const echo = since(c, n).find((e) => e.type === 'splash');
    expect(echo?.type === 'splash' && echo.cause === 'echo' && echo.target === b!.id).toBe(true);
  });

  it('bind strings: one cast ties two foes together', () => {
    let tied = 0;
    for (let i = 0; i < 20 && tied < 2; i++) {
      const c = new Combat(setup(`bind-${i}`, ['cursed-marionette'], ['orc']));
      for (const f of c.active(1)) f.attrs.focus = 1;
      strike(c, c.active(0)[0]!, 'bind-strings', c.active(1)[0]!);
      tied = c.active(1).filter((f) => f.effects.some((e) => e.id === 'strung')).length;
    }
    expect(tied).toBe(2);
  });

  it('storm drinker: air attacks heal the storm jelly', () => {
    const c = new Combat(setup(12, ['storm-jelly'], ['storm-jelly']));
    const jelly = c.active(1)[0]!;
    jelly.hp = Math.round(jelly.maxHp / 2);
    const before = jelly.hp;
    const n = c.events.length;
    for (let i = 0; i < 20 && !since(c, n).some((e) => e.type === 'attack' && e.drank); i++) strike(c, c.active(0)[0]!, 'static-sting', jelly);
    expect(since(c, n).some((e) => e.type === 'attack' && e.drank)).toBe(true);
    expect(jelly.hp).toBeGreaterThan(before);
  });

  it('seal: a ward blocks the next harmful effect', () => {
    const c = new Combat(setup(13, ['orc'], ['sacred-scarab']));
    const t = c.active(1)[0]!;
    addEffect(c, t, 'sealed', t);
    t.attrs.focus = 1;
    const a = c.active(0)[0]!;
    const n = c.events.length;
    for (let i = 0; i < 30 && !since(c, n).some((e) => e.type === 'warded'); i++) strike(c, a, 'dirty-trick', t);
    expect(since(c, n).some((e) => e.type === 'warded' && e.target === t.id)).toBe(true);
    const first = since(c, n).find((e) => e.type === 'warded');
    const idx = c.events.indexOf(first!);
    // The blocked effect never landed with that blow.
    expect(c.events.slice(idx, idx + 2).some((e) => e.type === 'effectApplied' && e.target === t.id && e.effect === 'weakened')).toBe(false);
  });
});
