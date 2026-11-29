import type { EffectDef } from './schema.ts';

export const EFFECTS: Record<string, EffectDef> = {
  /** Short and fierce; also halves the healing received. */
  burning: {
    id: 'burning', name: 'Burning', kind: 'dot', beneficial: false, defaultDuration: 3, magnitude: 0.056,
    mods: { healingTaken: 0.4 }, description: 'Loses a lot of health every round, and healing received is cut by 60 %.',
  },
  /** Stacks up to 5 doses; each dose drains health every round (armour does not help). */
  poisoned: {
    id: 'poisoned', name: 'Poisoned', kind: 'dot', beneficial: false, defaultDuration: 4, magnitude: 0.032, maxStacks: 5,
    mods: { damageMult: 0.95 },
    description: 'Loses health every round for each dose (up to 5, armour does not help) and hits a little softer. Every new dose renews the duration.',
  },
  /** Stacks up to 3 wounds; any healing ability closes them all. */
  bleeding: {
    id: 'bleeding', name: 'Bleeding', kind: 'dot', beneficial: false, defaultDuration: 4, magnitude: 0.025, maxStacks: 3, endsOnHeal: true,
    description: 'Loses health every round for each wound (up to 3). Any healing stops the bleeding at once.',
  },
  stunned: {
    id: 'stunned', name: 'Stunned', kind: 'stun', beneficial: false, defaultDuration: 1,
    mods: { dodgeBonus: -0.15 }, description: 'Loses its next turn.',
  },
  slowed: {
    id: 'slowed', name: 'Slowed', kind: 'mods', beneficial: false, defaultDuration: 2,
    mods: { initiativeMult: 0.6, dodgeBonus: -0.12, hitBonus: -0.04 }, description: 'Acts later, dodges worse and aims less well.',
  },
  weakened: {
    id: 'weakened', name: 'Weakened', kind: 'mods', beneficial: false, defaultDuration: 2,
    mods: { damageMult: 0.75 }, description: 'Deals reduced damage.',
  },
  terrified: {
    id: 'terrified', name: 'Terrified', kind: 'mods', beneficial: false, defaultDuration: 2,
    mods: { hitBonus: -0.12 }, moralePerRound: -6, description: 'Morale drains every round and aim falters.',
  },
  exposed: {
    id: 'exposed', name: 'Exposed', kind: 'mods', beneficial: false, defaultDuration: 2,
    mods: { mitigation: -0.15, dodgeBonus: -0.1 }, description: 'Guard broken: takes more damage.',
  },
  shielded: {
    id: 'shielded', name: 'Shielded', kind: 'shield', beneficial: true, defaultDuration: 3, magnitude: 0.18,
    description: 'A barrier absorbs incoming damage.',
  },
  fortified: {
    id: 'fortified', name: 'Fortified', kind: 'mods', beneficial: true, defaultDuration: 2,
    mods: { mitigation: 0.2 }, description: 'Takes reduced damage.',
  },
  rallied: {
    id: 'rallied', name: 'Rallied', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { damageMult: 1.12, hitBonus: 0.05 }, moralePerRound: 4, description: 'Fired up: hits harder and truer.',
  },
  avenging: {
    id: 'avenging', name: 'Avenging', kind: 'mods', beneficial: true, defaultDuration: 4,
    mods: { damageMult: 1.1 }, description: 'A friend has fallen: hits harder to avenge it.',
  },
  /** Touched by grace (see `combat.grace`): a creature of a side in trouble suddenly rises above itself. */
  graced: {
    id: 'graced', name: 'Touched by grace', kind: 'mods', beneficial: true, defaultDuration: 20,
    mods: { damageMult: 1.7, hitBonus: 0.15, dodgeBonus: 0.15, critBonus: 0.1 },
    description: 'Rises above itself when all seems lost, until the end of the match: hits much harder and truer, slips past blows.',
  },
  enraged: {
    id: 'enraged', name: 'Enraged', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { damageMult: 1.3, mitigation: -0.1, critBonus: 0.05 },
    description: 'Blind fury: big damage, poor guard, ignores orders.',
  },
  evasive: {
    id: 'evasive', name: 'Evasive', kind: 'mods', beneficial: true, defaultDuration: 2,
    mods: { dodgeBonus: 0.22, initiativeMult: 1.2 }, description: 'Darts around, hard to pin down.',
  },
  /** Mantis stance: waits for the opening, then strikes. Spent by the next attack. */
  poised: {
    id: 'poised', name: 'Poised', kind: 'mods', beneficial: true, defaultDuration: 3, consumedOnAttack: true,
    mods: { dodgeBonus: 0.15, damageMult: 1.6, critBonus: 0.2 },
    description: 'Sways, hard to hit, waiting for the opening: its next attack deals 60 % more with a better chance of a critical hit, then the stance is spent.',
  },
  /** Three charges of cold freeze the target solid. */
  chilled: {
    id: 'chilled', name: 'Chilled', kind: 'mods', beneficial: false, defaultDuration: 3, maxStacks: 3, onMaxStacks: 'frozen',
    mods: { initiativeMult: 0.85 }, description: 'Acts a little later. At 3 charges of cold, freezes solid.',
  },
  frozen: {
    id: 'frozen', name: 'Frozen', kind: 'stun', beneficial: false, defaultDuration: 1,
    mods: { dodgeBonus: -0.2 }, description: 'Frozen solid: loses its next turn and cannot dodge well. Cannot be chilled while frozen.',
  },
  // ——— Curses: last until the next break (or the end of the match), cannot be cleansed ———
  hexed: {
    id: 'hexed', name: 'Hexed', kind: 'mods', beneficial: false, defaultDuration: 1, curse: true,
    mods: { damageMult: 0.8 }, description: 'Curse: deals 20 % less damage until the next break.',
  },
  frailty: {
    id: 'frailty', name: 'Frailty', kind: 'mods', beneficial: false, defaultDuration: 1, curse: true,
    mods: { mitigation: -0.15 }, description: 'Curse: armour and spell resistance reduced until the next break.',
  },
  blighted: {
    id: 'blighted', name: 'Blighted', kind: 'mods', beneficial: false, defaultDuration: 1, curse: true,
    mods: { healingTaken: 0.5 }, description: 'Curse: receives half healing until the next break.',
  },
  jinxed: {
    id: 'jinxed', name: 'Jinxed', kind: 'mods', beneficial: false, defaultDuration: 1, curse: true,
    mods: { hitBonus: -0.1, critBonus: -0.05 }, description: 'Curse: misses more and lands fewer critical hits until the next break.',
  },
  regenerating: {
    id: 'regenerating', name: 'Regenerating', kind: 'hot', beneficial: true, defaultDuration: 3, magnitude: 0.05,
    description: 'Recovers health every round.',
  },
  /** Stamina drained: recovers less of it. */
  sapped: {
    id: 'sapped', name: 'Sapped', kind: 'mods', beneficial: false, defaultDuration: 3,
    mods: { staminaRegenMult: 0.5 }, description: 'Recovers half as much stamina each round.',
  },
  /** Buff: thorns that hurt melee attackers. */
  thorned: {
    id: 'thorned', name: 'Thorns', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { thorns: 0.2 }, description: 'Sends 20 % of the melee damage it takes back to the attacker.',
  },
  /** Bramble horror passive. */
  thornhide: {
    id: 'thornhide', name: 'Thorn Hide', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { thorns: 0.15 }, description: 'Covered in thorns: sends 15 % of the melee damage it takes back to the attacker.',
  },
  /** Ogre passive: hits harder the more it is hurt. */
  bloodlust: {
    id: 'bloodlust', name: 'Bloodlust', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { fury: 0.3 }, description: 'The more wounded, the harder it hits: up to +30 % damage near 0 health.',
  },
  frenzied: {
    id: 'frenzied', name: 'Frenzied', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { fury: 0.4 }, description: 'Up to +40 % damage, the more wounded the stronger.',
  },
  /** Troll passive: permanent, weaker regeneration. */
  trollblood: {
    id: 'trollblood', name: 'Troll Blood', kind: 'hot', beneficial: true, defaultDuration: 999, magnitude: 0.025,
    description: 'Wounds close by themselves.',
  },
  stoneform: {
    id: 'stoneform', name: 'Stone Body', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { mitigation: 0.05 }, description: 'Made of rock: shrugs off part of every blow.',
  },
  incorporeal: {
    id: 'incorporeal', name: 'Incorporeal', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { dodgeBonus: 0.08 }, description: 'Half there, half not: blows pass through.',
  },
  /** Phoenix passive: its flame keeps rekindling. */
  rekindling: {
    id: 'rekindling', name: 'Rekindling', kind: 'hot', beneficial: true, defaultDuration: 999, magnitude: 0.02,
    description: 'Its flame keeps rekindling.',
  },
  /** Hydra passive: heads grow back. */
  regrowth: {
    id: 'regrowth', name: 'Regrowth', kind: 'hot', beneficial: true, defaultDuration: 999, magnitude: 0.03,
    description: 'Severed heads grow back: heals 3 % of its health every round.',
  },
  /** Skeleton passive: gets back up once. */
  reassembling: {
    id: 'reassembling', name: 'Reassembling', kind: 'mods', beneficial: true, defaultDuration: 999, revive: 0.3,
    description: 'The first time it is knocked out, its bones pull back together: it gets up with 30 % of its health.',
  },
  // ——— Wave 5: wards, silence, provocation, camouflage, corrosion, spell mirrors, metamorphosis ———
  /** Runic golem passive: a ward that comes back at every break. */
  'rune-ward': {
    id: 'rune-ward', name: 'Rune Ward', kind: 'shield', beneficial: true, defaultDuration: 999, magnitude: 0.14, rechargeAtBreak: true,
    description: 'Carved runes absorb damage worth 14 % of its health; the ward comes back at full strength at every break.',
  },
  silenced: {
    id: 'silenced', name: 'Silenced', kind: 'mods', beneficial: false, defaultDuration: 2, silence: true,
    description: 'Cannot cast spells nor heal. Melee and ranged attacks still work.',
  },
  provoking: {
    id: 'provoking', name: 'Provocation', kind: 'mods', beneficial: true, defaultDuration: 2, taunt: true,
    mods: { mitigation: 0.1 },
    description: 'Draws every blow: enemies must aim their single-target attacks at it when they can reach it. Takes a little less damage.',
  },
  camouflaged: {
    id: 'camouflaged', name: 'Camouflaged', kind: 'mods', beneficial: true, defaultDuration: 2, hidden: true,
    mods: { damageMult: 1.3 },
    description: 'Out of sight: single-target abilities cannot pick it (area attacks still hit). Its next attack deals 30 % more and reveals it.',
  },
  /** Stacks up to 4: each dose eats away 6 % of armour. */
  corroded: {
    id: 'corroded', name: 'Corroded', kind: 'mods', beneficial: false, defaultDuration: 3, maxStacks: 4,
    mods: { mitigation: -0.07 },
    description: 'Armour eaten away: 7 % less protection per dose (up to 4). Every new dose renews the duration.',
  },
  'spell-mirror': {
    id: 'spell-mirror', name: 'Spell Mirror', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { spellReflect: 0.4 },
    description: 'Sends 40 % of the spell damage it takes back to the caster.',
  },
  /** Qilin passive. */
  'mirror-hide': {
    id: 'mirror-hide', name: 'Mirror Hide', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { spellReflect: 0.3 },
    description: 'Its shining hide sends 30 % of the spell damage it takes back to the caster.',
  },
  /** Kelpie passive: below half health, it drops the horse's shape. */
  'kelpie-shift': {
    id: 'kelpie-shift', name: 'Shapeshifter', kind: 'mods', beneficial: true, defaultDuration: 999, transformBelow: 0.5, transformInto: 'kelpie-form',
    description: 'Below half health, it drops its horse shape and becomes a water monster.',
  },
  'kelpie-form': {
    id: 'kelpie-form', name: 'Water Monster', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { damageMult: 1.3, initiativeMult: 1.2, mitigation: -0.1 },
    description: 'True form: hits 30 % harder and acts sooner, but guards worse.',
  },
  /** Werebear passive. */
  'bear-shift': {
    id: 'bear-shift', name: 'Bear Blood', kind: 'mods', beneficial: true, defaultDuration: 999, transformBelow: 0.5, transformInto: 'bear-form',
    description: 'Below half health, it turns into a huge bear.',
  },
  'bear-form': {
    id: 'bear-form', name: 'Bear Form', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { damageMult: 1.15, mitigation: 0.12, initiativeMult: 0.85 },
    description: 'A huge bear: hits harder and takes less damage, but acts later.',
  },
  // ——— Wave 6: undying, charm, swarms, time bombs, mirror images, burrowing, ripostes, two heads ———
  /** Dwarf / sun lion: cannot fall for a while. */
  'last-stand': {
    id: 'last-stand', name: 'Last Stand', kind: 'mods', beneficial: true, defaultDuration: 3, undying: true,
    mods: { damageMult: 1.15 },
    description: 'Refuses to fall: its health cannot drop below 1 while it lasts, and it hits 15 % harder.',
  },
  /** Valkyrie / lamassu blessing on an ally. */
  vowed: {
    id: 'vowed', name: 'Sacred Vow', kind: 'mods', beneficial: true, defaultDuration: 3, undying: true,
    description: 'Sworn to stand: its health cannot drop below 1 while the vow lasts.',
  },
  charmed: {
    id: 'charmed', name: 'Charmed', kind: 'mods', beneficial: false, defaultDuration: 1, charm: true,
    description: 'Spellbound: on its next turn it attacks one of its own allies (it helps and heals nobody).',
  },
  possessed: {
    id: 'possessed', name: 'Possessed', kind: 'mods', beneficial: false, defaultDuration: 1, charm: true,
    mods: { dodgeBonus: -0.05 },
    description: 'A spirit has taken hold of it: on its next turn it attacks one of its own allies.',
  },
  'ticking-bomb': {
    id: 'ticking-bomb', name: 'Ticking Bomb', kind: 'mods', beneficial: false, defaultDuration: 3, detonate: 0.18,
    description: 'A clockwork bomb ticks on it: when the time runs out it explodes for 18 % of its health. Purifying defuses it.',
  },
  'seed-pod': {
    id: 'seed-pod', name: 'Seed Pod', kind: 'mods', beneficial: false, defaultDuration: 3, detonate: 0.14,
    mods: { initiativeMult: 0.9 },
    description: 'A pod swells on it, slowing it a little: when the time runs out it bursts for 14 % of its health. Purifying removes it.',
  },
  haunted: {
    id: 'haunted', name: 'Haunted', kind: 'mods', beneficial: false, defaultDuration: 2, detonate: 0.11,
    mods: { hitBonus: -0.05 },
    description: 'A spirit clings to it and spoils its aim: next round it lashes out for 11 % of its health. Purifying drives it off.',
  },
  'mirror-images': {
    id: 'mirror-images', name: 'Mirror Images', kind: 'mods', beneficial: true, defaultDuration: 4, images: true, maxStacks: 3,
    description: 'Illusory doubles (up to 3): each one takes a single-target blow in its place and vanishes. Area attacks ignore them.',
  },
  burrowed: {
    id: 'burrowed', name: 'Burrowed', kind: 'mods', beneficial: true, defaultDuration: 2, hidden: true, burrowed: true,
    mods: { damageMult: 1.4 },
    description: 'Under the sand: no attack can reach it, not even area ones (damage over time still does). Its next attack bursts out for 40 % more.',
  },
  submerged: {
    id: 'submerged', name: 'Submerged', kind: 'mods', beneficial: true, defaultDuration: 2, hidden: true, burrowed: true,
    mods: { damageMult: 1.4 },
    description: 'Under the water: no attack can reach it, not even area ones (damage over time still does). Its next attack surges out for 40 % more.',
  },
  /** Locusts / rats passive. */
  'swarm-body': {
    id: 'swarm-body', name: 'Swarm', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { singleTaken: 0.55, areaTaken: 1.35 },
    description: 'Thousands of little bodies: a single blow only catches some of them (−45 % damage), but area attacks sweep through (+35 %).',
  },
  'sticky-hide': {
    id: 'sticky-hide', name: 'Sticky Hide', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { riposte: 0.5, mitigation: 0.08 },
    description: 'Glue and teeth: takes a little less damage, and half the time it bites back at whoever comes at it in melee.',
  },
  parrying: {
    id: 'parrying', name: 'Parrying', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { riposte: 0.65, dodgeBonus: 0.06 },
    description: 'On guard: harder to hit, and most melee attacks against it are answered by a counter-attack.',
  },
  /** Ettin passive. */
  'two-heads': {
    id: 'two-heads', name: 'Two Heads', kind: 'mods', beneficial: true, defaultDuration: 999, steadfast: true,
    description: 'One head always keeps watch: stuns, freezes and charms land on it half as often.',
  },
  /** Pixie passive. */
  'fey-flight': {
    id: 'fey-flight', name: 'Fey Flight', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { dodgeBonus: 0.1 },
    description: 'Tiny and never still: harder to hit.',
  },
  /** Sun lion passive. */
  'golden-hide': {
    id: 'golden-hide', name: 'Golden Hide', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { physicalTaken: 0.88 },
    description: 'Blades and arrows slide off its golden hide: 12 % less damage from melee and ranged attacks (spells hit it normally).',
  },

  // ——— Wave 7 ———
  /** Giant squid ink. */
  inked: {
    id: 'inked', name: 'Inked', kind: 'mods', beneficial: false, defaultDuration: 2,
    mods: { hitBonus: -0.15 },
    description: 'Blinded by a cloud of ink: aims much less well.',
  },
  /** Abyssal turtle: an ally under its shell. */
  sheltered: {
    id: 'sheltered', name: 'Sheltered', kind: 'mods', beneficial: true, defaultDuration: 3, shelter: 0.5,
    description: 'Under a guardian’s shell: half the damage of every blow goes to the guardian instead (its armour applies).',
  },
  /** Living hive passive. */
  'hive-burst': {
    id: 'hive-burst', name: 'Living Hive', kind: 'mods', beneficial: true, defaultDuration: 999, deathBurst: 0.12, burstEffect: 'poisoned',
    description: 'When it falls, the swarm bursts out: every enemy takes 12 % of the hive’s health and a dose of poison.',
  },
  /** Giant porcupine passive. */
  'quill-coat': {
    id: 'quill-coat', name: 'Quill Coat', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { thorns: 0.12 },
    description: 'Bristling with quills: sends 12 % of the melee damage it takes back to the attacker.',
  },
  /** War rhino. */
  unstoppable: {
    id: 'unstoppable', name: 'Unstoppable', kind: 'mods', beneficial: true, defaultDuration: 3, steadfast: true,
    mods: { initiativeMult: 1.15 },
    description: 'Head down and charging: acts sooner, and stuns, freezes and charms land on it half as often.',
  },
  /** Dream sloth passive. */
  languid: {
    id: 'languid', name: 'Languid', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { initiativeMult: 0.75, mitigation: 0.06 },
    description: 'Never in a hurry: acts late, but a thick coat softens every blow.',
  },
  /** Sage owl. */
  forewarned: {
    id: 'forewarned', name: 'Forewarned', kind: 'mods', beneficial: true, defaultDuration: 2,
    mods: { dodgeBonus: 0.1 },
    description: 'Warned of what is coming: harder to hit.',
  },
  /** Dune shark passive. */
  'blood-scent': {
    id: 'blood-scent', name: 'Blood Scent', kind: 'mods', beneficial: true, defaultDuration: 999, killRush: true,
    description: 'When it knocks out a foe in its turn, the smell of blood drives it straight on: it acts again at once (once a round).',
  },
  /** Reaper. */
  necrotic: {
    id: 'necrotic', name: 'Necrosis', kind: 'mods', beneficial: false, defaultDuration: 3, necrosis: true,
    description: 'The flesh rots: any healing received hurts instead (heals, regeneration, life drain).',
  },
  /** Cursed marionette. */
  strung: {
    id: 'strung', name: 'Strung', kind: 'mods', beneficial: false, defaultDuration: 3, link: 0.4,
    description: 'Tied to the marionette’s strings: 40 % of the damage it takes echoes onto every other strung creature of its side.',
  },
  /** Storm jelly passive. */
  'storm-drinker': {
    id: 'storm-drinker', name: 'Storm Drinker', kind: 'mods', beneficial: true, defaultDuration: 999, absorb: 'air',
    description: 'Drinks lightning: air attacks heal it for half their damage instead of hurting it.',
  },
  /** Sacred scarab. */
  sealed: {
    id: 'sealed', name: 'Sun Seal', kind: 'mods', beneficial: true, defaultDuration: 4, ward: true, maxStacks: 2,
    description: 'A seal of the sun (up to 2): each one blocks the next harmful effect an enemy would lay on it.',
  },
  /** Giant flytrap passive. */
  rooted: {
    id: 'rooted', name: 'Rooted', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { mitigation: 0.06, initiativeMult: 0.85 },
    description: 'Deep roots: shrugs off part of every blow, but acts a little later.',
  },
  /** Armoured pangolin passive. */
  'overlapping-scales': {
    id: 'overlapping-scales', name: 'Overlapping Scales', kind: 'mods', beneficial: true, defaultDuration: 999,
    mods: { physicalTaken: 0.85 },
    description: 'Plates over plates: 15 % less damage from melee and ranged attacks (spells hit it normally).',
  },
  /** Armoured pangolin. */
  'rolled-up': {
    id: 'rolled-up', name: 'Rolled Up', kind: 'mods', beneficial: true, defaultDuration: 3,
    mods: { physicalTaken: 0.55, initiativeMult: 0.8 },
    description: 'Curled into an armoured ball: 45 % less damage from melee and ranged attacks, but acts later.',
  },
  // ——— Wave 8: buffs that sharpen the allies' blows ———
  /** Lynx, chameleon. */
  'keen-sighted': {
    id: 'keen-sighted', name: 'Keen Sight', kind: 'mods', beneficial: true, defaultDuration: 4,
    mods: { hitBonus: 0.15 }, description: 'Sees every opening: much better aim (+15 % to hit).',
  },
  /** Vulture, totem. */
  'killer-instinct': {
    id: 'killer-instinct', name: 'Killer Instinct', kind: 'mods', beneficial: true, defaultDuration: 4,
    mods: { critBonus: 0.25 }, description: 'Knows where the foe will break: lands critical hits far more often (+25 %).',
  },
};
