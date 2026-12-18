import { AdapterError } from '@battlelens/core';
import type { Seed, SideId } from '@battlelens/core';
import type { OwnPokemon, PlayerView } from '@battlelens/player-view';
import { moveInfo, speciesInfo } from '@battlelens/sim-adapter';
import type { LookingPokemon, OpposingPokemon, PositionDescription, PositionEffect, PositionSet } from '@battlelens/sim-adapter';

/*
 * What a player's view cannot give, and what describeView puts there instead (decision 0042 copies this list):
 *   slotConditions       []  on both sides (the tracker never sees Wish and drops Future Sight and Doom Desire)
 *   shiny                false (the request's details are not parsed for ', shiny'; it changes no rule of play)
 *   lastMove             null
 *   opposing benched Pokémon that are not fainted and have the ability regenerator (tracked, else the set's) and are below full
 *   HP: the numerator is raised by floor(maxHp / 3) of the display (at most the whole), as the silent heal on switching out did
 *   (the real figure after it is that or one more: an approximation)
 *   lastItem, ateBerry, transformedInto, and baseSpecies (the first species seen) when transformed: from the tracker
 *   statusSource         the move the tracker saw the `slp` or `tox` line name (`rest`), else unset
 *   statusAttempts, types, illusion, baseAbility: left unset (rebuild falls back)
 *   PP of a Pokémon whose request lists none (own bench, both opposing): the maximum less the uses the tracker counted, so
 *   what Pressure took beyond one a use, and what Spite or Eerie Spell took, is missing
 *   exact, exactState    never set
 *   own Pokémon under an Illusion: taken from the tracker's active entry (the stream names it as the disguise); the own
 *   Pokémon the disguise is named after is described as not seen, whatever it did before (the tracker's one entry is the disguise's)
 *   own fainted Pokémon with no maximum HP in the request, and none from the tracker or one that does not fit the request species'
 *   HP stat range (Terapagos, whose tracked maximum is that of another forme): the HP stat from the species' base HP, the
 *   request's level, IV 31 and EV 84 (the random-battle default), shared with no rule of play but Revival Blessing
 *   own bench Pokémon the tracker has not seen: appeared false, enteredTurn null, zero boosts (only an active one throws; a fainted one
 *   gets appeared false and the HP stand-in above)
 *   own choicelock: read from the request (choiceLockOf); under Struggle only, the locked move is the one with the largest share
 *   of its PP used (at least half), at 0 PP. Three false cases: (a) a move disabled another way (Taunt, Torment, Disable,
 *   Imprison, Throat Chop, Heal Block, Gravity, Gigaton Hammer, Blood Moon) that leaves the same request is taken for a Choice
 *   lock (unless every other move is at 0 PP, which the simulator disables too: then there is no lock); (b) the largest share used can name a move the real lock was not on, because Pressure drains two PP a use and the
 *   tracker counts one; (c) a transformed holder offered only Struggle is not locked (its uses are counted over the battle
 *   against the original move's PP, and the request lists no copied move), so rebuild gives the copied moves 5 PP and offers
 *   one the real battle does not
 * Silent volatiles the tracker never sees (lockedmove, the opposing choicelock, twoturnmove, truant, unburden, stall, ...) are missing
 * from the description as well; and `typechange` / `typeadd` leave `types` unset (see EFFECT_IDS).
 */

/**
 * The simulator's id for each effect id the tracker can show, or null for one that is no state of the simulator at a
 * request. An id of the tracker with no row makes `describeView` throw. A row whose id `rebuild` does not set (the second
 * block) is kept on purpose: `rebuild` refuses the description, so the position is never silently changed.
 */
export const EFFECT_IDS: Readonly<Record<string, string | null>> = {
  // Volatiles, side conditions, weather, terrain and field effects `rebuild` sets, by the same id.
  aquaring: 'aquaring', attract: 'attract', charge: 'charge', confusion: 'confusion', curse: 'curse', destinybond: 'destinybond',
  disable: 'disable', dragoncheer: 'dragoncheer', embargo: 'embargo', encore: 'encore', flashfire: 'flashfire',
  focusenergy: 'focusenergy', gastroacid: 'gastroacid', glaiverush: 'glaiverush', healblock: 'healblock', imprison: 'imprison',
  ingrain: 'ingrain', laserfocus: 'laserfocus', leechseed: 'leechseed', magnetrise: 'magnetrise', minimize: 'minimize',
  mustrecharge: 'mustrecharge', nightmare: 'nightmare', noretreat: 'noretreat', octolock: 'octolock', perishsong: 'perishsong',
  protosynthesis: 'protosynthesis', quarkdrive: 'quarkdrive', saltcure: 'saltcure', slowstart: 'slowstart', smackdown: 'smackdown',
  substitute: 'substitute', syrupbomb: 'syrupbomb', tarshot: 'tarshot', taunt: 'taunt', telekinesis: 'telekinesis',
  throatchop: 'throatchop', torment: 'torment', yawn: 'yawn',
  commanded: 'commanded', lockedmove: 'lockedmove', choicelock: 'choicelock', twoturnmove: 'twoturnmove', truant: 'truant',
  unburden: 'unburden', stall: 'stall', partiallytrapped: 'partiallytrapped',
  // Mean Look, Block, Spider Web, Anchor Shot, Jaw Lock and the like (the simulator's `trapped` condition): the trapper holds the linked `trapper`.
  trapped: 'trapped',
  bounce: 'bounce', dig: 'dig', dive: 'dive', electroshot: 'electroshot', fly: 'fly', freezeshock: 'freezeshock', geomancy: 'geomancy',
  iceburn: 'iceburn', meteorbeam: 'meteorbeam', phantomforce: 'phantomforce', razorwind: 'razorwind', shadowforce: 'shadowforce',
  skullbash: 'skullbash', skyattack: 'skyattack', solarbeam: 'solarbeam', solarblade: 'solarblade',
  auroraveil: 'auroraveil', lightscreen: 'lightscreen', luckychant: 'luckychant', mist: 'mist', reflect: 'reflect',
  safeguard: 'safeguard', spikes: 'spikes', stealthrock: 'stealthrock', stickyweb: 'stickyweb', tailwind: 'tailwind',
  toxicspikes: 'toxicspikes',
  hail: 'hail', raindance: 'raindance', sandstorm: 'sandstorm', snowscape: 'snowscape', sunnyday: 'sunnyday',
  electricterrain: 'electricterrain', grassyterrain: 'grassyterrain', mistyterrain: 'mistyterrain', psychicterrain: 'psychicterrain',
  fairylock: 'fairylock', gravity: 'gravity', iondeluge: 'iondeluge', magicroom: 'magicroom', mudsport: 'mudsport',
  trickroom: 'trickroom', watersport: 'watersport', wonderroom: 'wonderroom',

  // The client's names for a trapping move; the simulator's volatile is partiallytrapped, with the move.
  bind: 'partiallytrapped', clamp: 'partiallytrapped', firespin: 'partiallytrapped',
  infestation: 'partiallytrapped', magmastorm: 'partiallytrapped', sandtomb: 'partiallytrapped', snaptrap: 'partiallytrapped',
  thundercage: 'partiallytrapped', whirlpool: 'partiallytrapped', wrap: 'partiallytrapped',
  // G-Max Centiferno and G-Max Sandblast add `partiallytrapped` with the Max move as its source effect (moves.ts, `self.onHit`).
  gmaxcentiferno: 'partiallytrapped', gmaxsandblast: 'partiallytrapped',

  // Real state of the simulator that `rebuild` cannot set: it refuses the description, so none of these is dropped.
  stockpile: 'stockpile', bide: 'bide', uproar: 'uproar', rollout: 'rollout', iceball: 'iceball', autotomize: 'autotomize',
  foresight: 'foresight', miracleeye: 'miracleeye', mimic: 'mimic', lockon: 'lockon', rage: 'rage', echoedvoice: 'echoedvoice',
  powertrick: 'powertrick', desolateland: 'desolateland', primordialsea: 'primordialsea', deltastream: 'deltastream',
  waterpledge: 'waterpledge', firepledge: 'firepledge', grasspledge: 'grasspledge',
  // Grudge's volatile lasts until its user's next move (`onBeforeMove` removes it), so it is in a position; the description cannot carry it.
  grudge: 'grudge',

  // Type state, not a volatile: `types` is left unset (a named gap).
  typechange: null, typeadd: null,

  // Supreme Overlord's count is the ability's state, not a volatile: it is the Pokémon's `fallen` (fallenOf).
  fallen1: null, fallen2: null, fallen3: null, fallen4: null, fallen5: null,

  // One-turn states that end before the next request, so they cannot be in a position a player decides from.
  protect: null, endure: null, roost: null, helpinghand: null, followme: null, ragepowder: null, focuspunch: null,
  shelltrap: null, beakblast: null, magiccoat: null, snatch: null, powder: null, spotlight: null, kingsshield: null,
  spikyshield: null, banefulbunker: null, obstruct: null, silktrap: null, burningbulwark: null, detect: null,
  quickguard: null, wideguard: null, craftyshield: null, matblock: null,
  // Electrify and Max Guard have `duration: 1` (their condition data); Instruct adds no volatile, only a `-singleturn` line.
  electrify: null, maxguard: null, instruct: null,

  // Client-only markers: the forme is in the species, and the item (knocked off, or an Air Balloon) in the item field; the simulator has no volatile for them.
  formechange: null, itemremoved: null, airballoon: null,
};

/** The effect ids whose simulator volatile is `partiallytrapped`: the tracked id is the trapping move. */
const TRAPPING = new Set(Object.keys(EFFECT_IDS).filter((id) => EFFECT_IDS[id] === 'partiallytrapped' && id !== 'partiallytrapped'));

type Tracked = PlayerView['tracked'];
type TrackedPokemon = Tracked['sides'][SideId]['team'][number];

function fail(message: string, cause?: unknown): never {
  throw new AdapterError('position-exception', message, cause === undefined ? undefined : { cause });
}

/** The simulator's id for a tracked effect id, or null when it is none; throws for an id with no row. */
function simulatorId(id: string): string | null {
  if (!Object.hasOwn(EFFECT_IDS, id)) fail(`the tracker shows the effect ${JSON.stringify(id)}, which has no row in EFFECT_IDS`);
  return EFFECT_IDS[id] as string | null;
}

function effect(id: string, began: number, move?: string | null, layers?: number): PositionEffect | null {
  const mapped = simulatorId(id);
  if (mapped === null) return null;
  const named = TRAPPING.has(id) ? id : move ?? undefined;
  return { id: mapped, began, ...(named !== undefined && { move: named }), ...(layers !== undefined && layers > 1 && { layers }) };
}

function present(effects: readonly (PositionEffect | null)[]): PositionEffect[] {
  return effects.filter((e): e is PositionEffect => e !== null);
}

function effectsOf(pokemon: TrackedPokemon | undefined): PositionEffect[] {
  return present((pokemon?.effects ?? []).map((e) => effect(e.id, e.began, e.move)));
}

/** Supreme Overlord's count from the tracked `fallen1` to `fallen5`, as the `fallen` field; none when the tracker shows none. */
function fallenOf(pokemon: TrackedPokemon | undefined): { fallen: number } | Record<string, never> {
  const shown = (pokemon?.effects ?? []).map((e) => /^fallen([1-5])$/.exec(e.id)?.[1]).find((n) => n !== undefined);
  return shown === undefined ? {} : { fallen: Number(shown) };
}

function conditionsOf(side: Tracked['sides'][SideId]): PositionEffect[] {
  return present(side.conditionStates.map((c) => effect(c.id, c.began, null, c.layers)));
}

/**
 * The maximum HP of a fainted own Pokémon neither the request nor the tracker gives one for (a disguised Zoroark that fainted
 * with no `|replace|`): the HP stat of the species' base HP at the request's level, IV 31 and EV 84, as the random-battle teams
 * have it (gen9 teams.js: ev 85 for HP, floor(85 / 4) = floor(84 / 4)). It matters only for Revival Blessing; a team that
 * lowered the HP EV to fit its item makes it a little high.
 */
function standInMaxHp(format: PlayerView['format'], own: OwnPokemon): number {
  const base = speciesInfo(format, own.species).baseStats.hp;
  if (base === 1) return 1;
  return Math.floor(((2 * base + 31 + Math.floor(84 / 4)) * own.level) / 100) + own.level + 10;
}

/** Whether `maxHp` is an HP stat the Pokémon's species can have at its level (IV 0 to 31, EV 0 to 252). */
function hpStatFits(format: PlayerView['format'], own: OwnPokemon, maxHp: number): boolean {
  const base = speciesInfo(format, own.species).baseStats.hp;
  if (base === 1) return maxHp === 1;
  const stat = (iv: number, ev: number): number => Math.floor(((2 * base + iv + Math.floor(ev / 4)) * own.level) / 100) + own.level + 10;
  return maxHp >= stat(0, 0) && maxHp <= stat(31, 252);
}

/**
 * The move an own active Pokémon holding a Choice item is locked into, as its request shows it: every move but one disabled,
 * or only Struggle offered with a move the tracker counted used at least half its maximum PP (Pressure can drain two a use):
 * then the locked move ran out, the request names none, and the move with the largest share of its PP used stands for it,
 * with 0 PP. `empty` is the second case. Null when the request shows no lock, or Struggle comes with no move that used.
 * A move disabled some other way (Taunt, Torment, Disable, Imprison, Throat Chop, Heal Block, Gravity, Gigaton Hammer and
 * Blood Moon) can show the same request, and is then described as a Choice lock: decision 0042 names it. Moves at 0 PP are
 * disabled too, so when every other move is at 0 PP the one usable move is no lock.
 */
function choiceLockOf(view: PlayerView, own: OwnPokemon, tracker: TrackedPokemon | undefined): { move: string; empty: boolean } | null {
  const listed = view.activeRequest?.moves ?? [];
  if (!own.active || !own.item.startsWith('choice') || own.moves.length < 2) return null;
  if (listed.length === 1 && listed[0]?.id === 'struggle') {
    const uses = tracker?.moveUses ?? {};
    const spent = own.moves
      .map((m) => ({ id: m.id, share: (uses[m.id] ?? 0) / moveInfo(view.format, m.id).maxPp }))
      .filter((m) => m.share >= 0.5)
      .sort((a, b) => b.share - a.share)[0];
    return spent === undefined ? null : { move: spent.id, empty: true };
  }
  const usable = listed.filter((m) => !m.disabled);
  // The simulator disables a move at 0 PP too: when every other move is out of PP, the one usable move is no lock.
  const others = listed.filter((m) => m.disabled);
  const outOfPp = others.length > 0 && others.every((m) => m.pp === 0);
  const move = usable.length === 1 && listed.length === own.moves.length && !outOfPp ? usable[0]?.id : undefined;
  // A move the slots do not hold (a copied or Mimicked one) is no lock the description can name.
  return move !== undefined && own.moves.some((m) => m.id === move) ? { move, empty: false } : null;
}

/**
 * The forme an own active Pokémon is in when a change that does not last (Shields Down's Minior-Meteor, Stance Change, Zen
 * Mode...) left the request's details at the forme it reverts to, while the request's stats are the current forme's: the
 * tracker's species, when it is another forme of the same species. Null otherwise (the request's species stands; an Illusion's
 * disguise is another species). The change ends on switching out, so a benched Pokémon keeps the request's.
 */
function formeNow(view: PlayerView, own: OwnPokemon, tracker: TrackedPokemon | undefined): string | null {
  if (!own.active || tracker === undefined || tracker.transformedInto !== null || tracker.species === own.species) return null;
  const base = (species: string): string => speciesInfo(view.format, species).baseSpecies;
  return base(tracker.species) === base(own.species) ? tracker.species : null;
}

function lookingPokemon(view: PlayerView, own: OwnPokemon, tracker: TrackedPokemon | undefined): LookingPokemon {
  if (tracker === undefined && own.active) {
    fail(`the tracker has no Pokémon of the name ${own.name} on the ${view.side} side, though it is active`);
  }
  // The tracker's maximum HP belongs to the forme it saw: a Terapagos that Terastallized to Stellar and fainted is back to its base
  // forme in the request (the tracker's species may be that base forme too), whose HP stat range does not hold the Stellar figure,
  // so the tracker's figure serves only where the request's species can have it.
  let maxHp = own.maxHp ?? (tracker !== undefined && hpStatFits(view.format, own, tracker.maxHp) ? tracker.maxHp : undefined);
  if (maxHp === undefined || maxHp === null) {
    if (!own.fainted) fail(`the request gives no maximum HP for ${own.name} and the tracker has none, or its figure does not fit the species`);
    maxHp = standInMaxHp(view.format, own);
  }
  const activeMoves = own.active ? view.activeRequest?.moves ?? [] : [];
  // choicelock is silent in the stream; the request shows it (see choiceLockOf).
  const lock = choiceLockOf(view, own, tracker);
  const forme = formeNow(view, own, tracker);
  return {
    name: own.name,
    // As for the opposing side: the request's details keep the base species of a transformed Pokémon.
    species: tracker?.transformedInto ?? forme ?? own.species,
    hp: { numerator: own.hp, denominator: maxHp },
    fainted: own.fainted,
    shiny: false,
    appeared: tracker !== undefined,
    status: own.status,
    statusBegan: tracker?.statusBegan ?? null,
    ...(tracker?.statusSource != null && { statusSource: tracker.statusSource }),
    item: own.item,
    lastItem: tracker?.lastItem ?? '',
    ateBerry: tracker?.ateBerry ?? false,
    ability: own.ability,
    terastallized: own.terastallized,
    // The request lists PP only for the active Pokémon's moves; for the bench, rebuild takes the maximum less these uses. A
    // transformed Pokémon's slots are the copied moves at 5 PP each time it transforms, and rebuild sets them from the uses
    // alone: those are what its request shows used, not the tracker's count over the whole battle.
    moveUses:
      tracker?.transformedInto != null
        ? Object.fromEntries(activeMoves.flatMap((a) => (a.pp === null || a.maxPp === null ? [] : [[a.id, a.maxPp - a.pp]])))
        : tracker?.moveUses ?? {},
    lastMove: null,
    transformedInto: tracker?.transformedInto ?? null,
    ...(tracker?.transformedInto != null ? { baseSpecies: tracker.firstSpecies } : forme !== null && { baseSpecies: own.species }),
    active: own.active,
    enteredTurn: tracker?.enteredTurn ?? null,
    boosts: tracker?.boosts ?? { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 },
    effects: own.active
      ? [...effectsOf(tracker).filter((e) => lock === null || e.id !== 'choicelock'), ...(lock === null ? [] : [{ id: 'choicelock', began: null, move: lock.move }])]
      : [],
    ...(own.active && fallenOf(tracker)),
    level: own.level,
    gender: own.gender,
    maxHp,
    stats: own.stats,
    moves: own.moves.map((m) => ({ id: m.id, pp: lock?.empty === true && lock.move === m.id ? 0 : m.pp ?? activeMoves.find((a) => a.id === m.id)?.pp ?? null })),
    teraType: own.teraType,
  };
}

/**
 * The tracked ability, else the set's. The stream names Calyrex's ability `asone` (its message), which is no ability of the
 * simulator, and then `unnerve` (the second line of As One, which the client keeps): the set's `asoneglastrier` or
 * `asonespectrier` stands for either.
 */
function abilityOf(tracked: TrackedPokemon, set: PositionSet): string {
  const id = tracked.ability?.id;
  if (id === undefined) return set.ability;
  return (id === 'asone' || id === 'unnerve') && set.ability.startsWith('asone') ? set.ability : id;
}

function opposingPokemon(tracked: TrackedPokemon, set: PositionSet, active: boolean): OpposingPokemon {
  if (active && tracked.enteredTurn === null) fail(`the opposing active ${tracked.name} has no turn it came in`);
  const item = tracked.item;
  const ability = abilityOf(tracked, set);
  // A benched Regenerator holder healed a third of its HP silently when it switched out; the tracked HP is the one shown before.
  const healed = !active && !tracked.fainted && ability === 'regenerator' && tracked.hp < tracked.maxHp;
  const numerator = healed ? Math.min(tracked.maxHp, tracked.hp + Math.floor(tracked.maxHp / 3)) : tracked.hp;
  return {
    name: tracked.name,
    // A transformed Pokémon's species is the one it copied (rebuild checks the rebuilt one against it); the tracker and the
    // switch details keep the base species, which goes in `baseSpecies`.
    species: tracked.transformedInto ?? tracked.species,
    hp: { numerator, denominator: tracked.maxHp },
    fainted: tracked.fainted,
    shiny: false,
    appeared: true,
    status: tracked.status,
    statusBegan: tracked.statusBegan,
    ...(tracked.statusSource !== null && { statusSource: tracked.statusSource }),
    item: item.state === 'gone' ? '' : item.state === 'held' ? item.id : set.item,
    lastItem: tracked.lastItem,
    ateBerry: tracked.ateBerry,
    ability,
    terastallized: tracked.teraType,
    moveUses: tracked.moveUses,
    lastMove: null,
    transformedInto: tracked.transformedInto,
    ...(tracked.transformedInto !== null && { baseSpecies: tracked.firstSpecies }),
    active,
    enteredTurn: tracked.enteredTurn,
    boosts: tracked.boosts,
    effects: active ? effectsOf(tracked) : [],
    ...(active && fallenOf(tracked)),
    gender: tracked.gender,
    set,
  };
}

/**
 * A description of the position a player is deciding in, from what it knows: its own request, the tracked stream, and a
 * set for each opposing Pokémon the stream has shown. `sets[i]` is the set of the i-th Pokémon of the opposing side's
 * tracked team. Throws `AdapterError('position-exception')` for a request that is not an ordinary move request, sets of the
 * wrong length, an own Pokémon the tracker has not seen that is active, an opposing active with no turn it came
 * in, and an effect with no row in EFFECT_IDS. It never sets `exact` or `exactState`, and it does not call `rebuild`.
 */
export function describeView(view: PlayerView, sets: readonly PositionSet[], seed: Seed): PositionDescription {
  if (view.requestKind !== 'move' || view.activeRequest === null) {
    fail(`the request is a ${view.requestKind} request, not an ordinary move request`);
  }
  const lookingSide = view.side;
  const foeSide: SideId = lookingSide === 'p1' ? 'p2' : 'p1';
  const own = view.tracked.sides[lookingSide];
  const foe = view.tracked.sides[foeSide];
  if (sets.length !== foe.team.length) fail(`${sets.length} sets were given for ${foe.team.length} opposing Pokémon`);

  // An own Pokémon under an Illusion is shown by the stream under the name it imitates, which may be another Pokémon of the own
  // team (the last one of the party). The request's active Pokémon, when the tracker has no entry of its name, is then the
  // tracker's active entry, and the Pokémon named like that entry is described as not yet seen (its entry is the disguise's).
  // Whenever the names differ the active is the tracker's active entry (an entry of the request's name, kept from before a reveal,
  // is stale), and only an Illusion can make them differ.
  const requested = view.team.find((p) => p.active);
  let disguise: TrackedPokemon | undefined;
  if (requested !== undefined && own.active !== null && own.active.name !== requested.name) {
    if (requested.ability !== 'illusion') {
      fail(`the request's active ${requested.name} is tracked as ${own.active.name}, and its ability is ${requested.ability}, not illusion`);
    }
    disguise = own.active;
  }
  const team = view.team.map((pokemon) => {
    if (disguise === undefined) return lookingPokemon(view, pokemon, own.team.find((t) => t.name === pokemon.name));
    return lookingPokemon(view, pokemon, pokemon.active ? disguise : pokemon.name === disguise.name ? undefined : own.team.find((t) => t.name === pokemon.name));
  });
  const opposingTeam = foe.team.map((pokemon, i) => opposingPokemon(pokemon, sets[i] as PositionSet, foe.activeIndex === i));
  const weather = view.tracked.weather === null ? null : effect(view.tracked.weather, view.tracked.weatherBegan ?? view.turn);
  const terrain = view.tracked.terrain === null ? null : effect(view.tracked.terrain.id, view.tracked.terrain.began);
  if (view.tracked.weather !== null && weather === null) fail(`the weather ${view.tracked.weather} is no state of the simulator`);
  if (view.tracked.terrain !== null && terrain === null) fail(`the terrain ${view.tracked.terrain.id} is no state of the simulator`);

  return {
    format: view.format,
    turn: view.turn,
    seed,
    lookingSide,
    looking: {
      team,
      conditions: conditionsOf(own),
      slotConditions: [],
      teraUsed: view.tracked.sides[lookingSide].teraUsed,
      // Every `|faint|` line, a Pokémon revived by Revival Blessing still counted (Supreme Overlord reads it). T01-5.
      totalFainted: view.tracked.sides[lookingSide].totalFainted,
    },
    opposing: {
      team: opposingTeam,
      left: foe.size - foe.faintedCount,
      conditions: conditionsOf(foe),
      slotConditions: [],
      teraUsed: foe.teraUsed,
      totalFainted: foe.totalFainted,
    },
    weather,
    terrain,
    field: present(view.tracked.fieldEffects.map((f) => effect(f.id, f.began))),
  };
}
