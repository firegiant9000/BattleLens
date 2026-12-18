// The tracker: one player's protocol lines in, a plain-data view of what they have shown out.
// The client's Battle is reached only through wrap and unwrap, and never leaves this file.
import { Battle } from '@pkmn/client';
import type { Pokemon, Side } from '@pkmn/client';
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import { Protocol } from '@pkmn/protocol';
import type { PokemonIdent } from '@pkmn/protocol';
import { AdapterError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type {
  TrackedBattle,
  TrackedBoosts,
  TrackedCondition,
  TrackedEffect,
  TrackedFieldEffect,
  TrackedItem,
  TrackedPokemon,
  TrackedSide,
} from './types.js';

declare const trackerBrand: unique symbol;

/** Follows one player's battle. Outside this package it is opaque: use `feed` and `viewOf`. */
export interface Tracker {
  readonly [trackerBrand]: true;
}

interface TrackerState {
  readonly battle: Battle;
  /** The forme the first line that showed a Pokémon gave, keyed `p1|Name`. The client keeps no such thing. */
  readonly firstSpecies: Map<string, string>;
  /** Names (keyed `p1|Name`) whose current item the stream showed came from elsewhere. */
  readonly itemTaken: Set<string>;
  /** Names whose current ability the stream showed came from elsewhere; a switch-in clears it, as the client does. */
  readonly abilityTaken: Set<string>;
  /** Names (keyed `p1|Name`) to the ability id the client guessed for a forme change, until the stream shows one. */
  readonly abilityGuessed: Map<string, string>;
  /** The names in `abilityGuessed` whose guess is the ability a transformer kept because the target's was not shown. */
  readonly transformGuess: Set<string>;
  /** How often each move was shown used, keyed `p1|Name`, then by move id. */
  readonly uses: Map<string, Map<string, number>>;
  /** The turn each Pokémon (keyed `p1|Name`) last came in. */
  readonly entered: Map<string, number>;
  /** What `entered` and `statusBegan` held for a name just before its last arrival; an Illusion reveal restores the disguise's. */
  readonly priorEntered: Map<string, number | null>;
  readonly priorStatusBegan: Map<string, StatusMark | null>;
  /** The sides (`p1`/`p2`) whose Terastallization the stream has shown; never cleared, a faint does not give it back. */
  readonly teraUsed: Set<string>;
  /** How many `|faint|` lines each side (`p1`/`p2`) has had; never lowered, a revived Pokémon stays counted. */
  readonly faints: Map<string, number>;
  /** The item id each Pokémon (keyed `p1|Name`) last ate or used up itself, as the truth's `lastItem` holds it; absent for none. */
  readonly lastItem: Map<string, string>;
  /** The names (keyed `p1|Name`) that ate a berry; never cleared. */
  readonly ateBerry: Set<string>;
  /** The turn each Pokémon's `slp` or `tox` began, and the move its line named. */
  readonly statusBegan: Map<string, StatusMark>;
  /** The effects on each active Pokémon, by effect id. */
  readonly effects: Map<string, Map<string, TrackedEffect>>;
  /** The turn each side condition's first layer began, keyed `p1`/`p2`, then by condition id. */
  readonly conditionBegan: Map<string, Map<string, number>>;
  /** The turn the weather, the terrain and each field effect began, as the lines showed it. */
  weatherBegan: number | null;
  terrainBegan: TrackedFieldEffect | null;
  readonly fieldBegan: Map<string, number>;
  /** Set once a line has failed; the client may be half-updated, so the tracker is not used again. */
  failure: string | null;
}

// An item that arrives by one of these moves or abilities is not the one the Pokémon began with.
const ITEM_SOURCES: ReadonlySet<string> = new Set([
  'trick',
  'switcheroo',
  'thief',
  'covet',
  'pickpocket',
  'magician',
  'bestow',
  'pickup',
]);
// An ability that arrives by one of these is not the one the Pokémon began with.
const ABILITY_SOURCES: ReadonlySet<string> = new Set([
  'skillswap',
  'mummy',
  'lingeringaroma',
  'wanderingspirit',
  'roleplay',
  'entrainment',
  'doodle',
  'worryseed',
  'simplebeam',
  'trace',
  'receiver',
  'powerofalchemy',
]);

/** `p2a: Name` as the key `p2|Name`. */
function keyOf(ident: unknown): string | null {
  if (typeof ident !== 'string' || !/^p[12][a-z]?: /.test(ident)) return null;
  return `${ident.slice(0, 2)}|${ident.slice(ident.indexOf(': ') + 2)}`;
}

/** When a `slp` or `tox` began, and the move its `-status` line named (`[from] move: Rest`), else null. */
interface StatusMark {
  readonly turn: number;
  readonly move: string | null;
}

/** The id of the effect after `move: `, `ability: ` or `item: `. */
function effectId(text: unknown): string {
  return typeof text === 'string' ? idOf(text.replace(/^[^:]*:\s*/, '')) : '';
}

/** The sources of an `-enditem` line after which the holder did not consume its item. */
const NOT_CONSUMED: ReadonlySet<string> = new Set(['knockoff', 'incinerate', 'corrosivegas', 'thief', 'covet', 'trick', 'switcheroo', 'pickpocket']);

/**
 * Notes what the client does not keep: where an item or ability came from, and the moves used. Called
 * once the client has taken the line.
 */
function noteCarried(state: TrackerState, args: readonly unknown[], kwArgs: Record<string, unknown>): void {
  const type = args[0];
  const key = keyOf(args[1]);
  const from = effectId(kwArgs.from);
  if (type === 'switch' || type === 'drag') {
    if (key !== null) {
      state.abilityTaken.delete(key);
      // Transform ends when the Pokémon leaves, and its own ability is then the one it showed.
      if (state.transformGuess.delete(key)) state.abilityGuessed.delete(key);
    }
  } else if (type === '-enditem') {
    // What the truth's `lastItem` and `ateBerry` hold: the item its holder ate or used up (a berry eaten, a gem,
    // Fling), not one knocked off, burned or taken by Bug Bite or Pluck (the thief eats it: `[of]`).
    if (key === null) return;
    if (from === 'stealeat') {
      const eater = keyOf(kwArgs.of);
      if (eater !== null) state.ateBerry.add(eater);
    } else if (!NOT_CONSUMED.has(from) && effectId(args[2]) !== 'airballoon' && !(effectId(args[2]) === 'micleberry' && !kwArgs.eat)) {
      // A popped Air Balloon is removed without being used up: the truth's `lastItem` stays as it was. Micle
      // Berry's boost ending prints an untagged line with the berry (the eating printed `[eat]` earlier).
      state.lastItem.set(key, effectId(args[2]));
      if (kwArgs.eat || kwArgs.weaken) state.ateBerry.add(key);
    }
  } else if (type === '-item') {
    // Harvest and Recycle give the item back, and the truth empties `lastItem` then.
    if (key !== null && (from === 'harvest' || from === 'recycle')) state.lastItem.delete(key);
    if (key !== null && ITEM_SOURCES.has(from)) state.itemTaken.add(key);
  } else if (type === 'detailschange') {
    // The client gives the new forme its first listed ability, which is a guess when the forme has several.
    if (key === null || typeof args[2] !== 'string') return;
    const species = state.battle.gen.species.get(args[2].split(',')[0]!.trim());
    const abilities = new Set(Object.values(species?.abilities ?? {}).map((name) => idOf(name)));
    const first = species?.abilities?.['0'];
    if (abilities.size > 1 && first) state.abilityGuessed.set(key, idOf(first));
    else state.abilityGuessed.delete(key);
  } else if (type === '-transform') {
    // The client gives the transformer the target's ability, which is empty when the stream never showed
    // it, and the view would then fall back to the transformer's own. The copy is not its original ability.
    if (key === null || typeof args[1] !== 'string') return;
    state.abilityTaken.add(key);
    const poke = state.battle.getPokemon(args[1] as PokemonIdent);
    if (poke && !poke.ability && poke.baseAbility) {
      state.abilityGuessed.set(key, poke.baseAbility);
      state.transformGuess.add(key);
    }
  } else if (type === '-ability') {
    if (key !== null) {
      state.abilityGuessed.delete(key);
      state.transformGuess.delete(key);
    }
    if (key !== null && ABILITY_SOURCES.has(from)) state.abilityTaken.add(key);
  } else if (type === '-activate') {
    // Skill Swap and Wandering Spirit change both Pokémon; Mummy and Lingering Aroma change the one in `[of]`.
    const effect = effectId(args[2]);
    if (!ABILITY_SOURCES.has(effect)) return;
    // The client reads the other Pokémon of a swap from the fourth argument; the simulator also writes `[of]`.
    const others = [keyOf(kwArgs.of), keyOf(args[3])];
    for (const other of others) if (other !== null) state.abilityTaken.add(other);
    if (key !== null && (effect === 'skillswap' || effect === 'wanderingspirit')) state.abilityTaken.add(key);
  } else if (type === 'move') {
    // A move another move called carries `[from] move: X`, and a locked move `[from]lockedmove`.
    if (key === null || kwArgs.from !== undefined || typeof args[2] !== 'string') return;
    const id = idOf(args[2]);
    if (id === 'struggle') return;
    const counts = state.uses.get(key) ?? new Map<string, number>();
    counts.set(id, (counts.get(id) ?? 0) + 1);
    state.uses.set(key, counts);
  }
}

// What the client does not hand to a Pokémon that takes over by Baton Pass (its own list, ids as the client keys them).
const NOT_PASSED: ReadonlySet<string> = new Set([
  'airballoon',
  'attract',
  'autotomize',
  'disable',
  'encore',
  'foresight',
  'imprison',
  'laserfocus',
  'mimic',
  'miracleeye',
  'nightmare',
  'saltcure',
  'smackdown',
  'gmaxchistrike',
  'stockpile1',
  'stockpile2',
  'stockpile3',
  'syrupbomb',
  'torment',
  'typeadd',
  'typechange',
  'yawn',
  'transform',
  'formechange',
  'terastallize',
]);

/** What the client held before a line, which the line changes: who was active on the line's side, and the last move of its Pokémon. */
interface Before {
  readonly activeKey: string | null;
  readonly lastMove: string | null;
}

function snapshot(state: TrackerState, args: readonly unknown[]): Before {
  const ident = args[1];
  const type = args[0];
  const none: Before = { activeKey: null, lastMove: null };
  if (typeof ident !== 'string' || !/^p[12][a-z]?: /.test(ident)) return none;
  if (type !== 'switch' && type !== 'drag' && type !== 'replace' && type !== '-start') return none;
  const side = ident.startsWith('p1') ? state.battle.p1 : state.battle.p2;
  const active = side.active[0];
  const last = type === '-start' ? state.battle.getPokemon(ident as PokemonIdent)?.lastMove : undefined;
  return { activeKey: active ? `${ident.slice(0, 2)}|${active.name}` : null, lastMove: last ? idOf(last) : null };
}

function dropSide(map: Map<string, unknown>, side: string): void {
  for (const key of [...map.keys()]) if (key.startsWith(`${side}|`)) map.delete(key);
}

/**
 * Keeps what the client does not: the turn each Pokémon came in, the turn a sleep or bad poison began, and
 * each effect on the active Pokémon with the turn it began and the move it is tied to. The turn is the
 * client's own at the moment the line is fed. Called once the client has taken the line.
 */
function noteTurns(
  state: TrackerState,
  args: readonly unknown[],
  kwArgs: Record<string, unknown>,
  before: Before,
): void {
  const type = args[0];
  const key = keyOf(args[1]);
  if (key === null) return;
  const turn = state.battle.turn;
  const effects = state.effects;
  if (type === 'switch' || type === 'drag' || type === 'faint') {
    // The simulator ends `trapped` without a line when the Pokémon that trapped leaves, in singles the foe.
    const foe = key.startsWith('p1') ? state.battle.p2.active[0] : state.battle.p1.active[0];
    // The client keeps the volatile too, so it is taken from the client (`dropRemoved` then drops the entry).
    foe?.removeVolatile('trapped' as Parameters<NonNullable<typeof foe>['removeVolatile']>[0]);
  }
  if (type === 'switch' || type === 'drag') {
    const out = before.activeKey !== null ? effects.get(before.activeKey) : undefined;
    if (before.activeKey !== null) effects.delete(before.activeKey);
    effects.delete(key);
    // What the name had before this arrival, in case the line turns out to be an Illusion disguise.
    state.priorEntered.set(key, state.entered.get(key) ?? null);
    state.priorStatusBegan.set(key, state.statusBegan.get(key) ?? null);
    state.entered.set(key, turn);
    const from = effectId(kwArgs.from);
    if (type === 'switch' && (from === 'batonpass' || from === 'zbatonpass') && out) {
      const kept = new Map([...out].filter(([id]) => !NOT_PASSED.has(id)));
      if (kept.size > 0) effects.set(key, kept);
    } else if (type === 'switch' && from === 'shedtail') {
      effects.set(key, new Map([['substitute', { id: 'substitute', began: turn, move: null }]]));
    }
  } else if (type === 'replace') {
    // The Illusion user is the Pokémon that was in, under another name: it takes over what the disguise had.
    const old = before.activeKey;
    if (old === null || old === key) return;
    // The reveal is not an arrival: the real Pokémon came in with the disguise, and the disguise's name
    // goes back to what it was before that switch.
    const entered = state.entered.get(old);
    if (entered !== undefined) state.entered.set(key, entered);
    const priorEntered = state.priorEntered.get(old) ?? null;
    if (priorEntered === null) state.entered.delete(old);
    else state.entered.set(old, priorEntered);
    const began = state.statusBegan.get(old);
    // Only a status that began while disguised replaces the real Pokémon's own turn.
    if (began !== undefined) state.statusBegan.set(key, began);
    const priorBegan = state.priorStatusBegan.get(old) ?? null;
    if (priorBegan === null) state.statusBegan.delete(old);
    else state.statusBegan.set(old, priorBegan);
    const mine = effects.get(old);
    effects.delete(old);
    if (mine) effects.set(key, mine);
    else effects.delete(key);
  } else if (type === 'faint') {
    effects.delete(key);
    state.statusBegan.delete(key);
    const sideId = key.slice(0, 2);
    state.faints.set(sideId, (state.faints.get(sideId) ?? 0) + 1);
  } else if (type === '-status') {
    if (args[2] === 'slp' || args[2] === 'tox') {
      const from = kwArgs.from;
      const move = typeof from === 'string' && /^move:/.test(from) ? effectId(from) : null;
      state.statusBegan.set(key, { turn, move });
    }
    else state.statusBegan.delete(key);
  } else if (type === '-curestatus') {
    state.statusBegan.delete(key);
  } else if (type === '-cureteam') {
    dropSide(state.statusBegan, key.slice(0, 2));
  } else if (type === '-start') {
    const id = startedId(effectId(args[2]));
    // The client files these elsewhere than among the volatiles.
    if (id === 'futuresight' || id === 'doomdesire') return;
    const mine = effects.get(key) ?? new Map<string, TrackedEffect>();
    effects.set(key, mine);
    if (id === 'typechange' && state.battle.getPokemon(args[1] as PokemonIdent)?.terastallized) return;
    if (id === 'typechange') mine.delete('typeadd');
    if (id === 'smackdown') {
      mine.delete('magnetrise');
      mine.delete('telekinesis');
    }
    if (mine.has(id)) return;
    let move: string | null = null;
    if (id === 'disable' && typeof args[3] === 'string') move = idOf(args[3]);
    else if (id === 'encore') move = before.lastMove;
    mine.set(id, { id, began: turn, move });
  } else if (type === '-end') {
    effects.get(key)?.delete(effectId(args[2]));
  }
}

/**
 * The client removes a volatile on more lines than `-end` (a status that ends Yawn, a forme change that
 * ends a type change, Gravity grounding a Pokémon). Whatever the client no longer holds on an active
 * Pokémon is dropped here too, so every removal path is covered without mirroring each.
 */
function dropRemoved(state: TrackerState): void {
  for (const [id, side] of [['p1', state.battle.p1], ['p2', state.battle.p2]] as const) {
    const active = side.active[0];
    const mine = active ? state.effects.get(`${id}|${active.name}`) : undefined;
    if (!active || !mine) continue;
    for (const effect of [...mine.keys()]) if (!(effect in active.volatiles)) mine.delete(effect);
  }
}

/**
 * The mirror of `dropRemoved`: the client adds volatiles on more lines than `-start` (`-singlemove` for Destiny
 * Bond, `-mustrecharge`, `-copyboost` for Psych Up, `-singleturn`). Whatever the client holds on an active Pokémon
 * that the tracker does not is added here, dated with the turn the line is fed. `-start` and carried effects run
 * first, so they keep their move and their date. Future Sight and Doom Desire are side conditions in the client,
 * never volatiles, so they cannot appear here.
 */
function noteAdded(state: TrackerState): void {
  // Held by the view elsewhere (the species, the Terastallized type), so an entry would say it twice.
  const inSpecies = new Set([
    'formechange',
    'transform',
    'terastallize',
    // The client's own marks for the held item (`|-enditem|`, `|-item|`), which the view's item field already says.
    'itemremoved',
    'airballoon',
  ]);
  for (const [id, side] of [['p1', state.battle.p1], ['p2', state.battle.p2]] as const) {
    const active = side.active[0];
    if (!active) continue;
    const key = `${id}|${active.name}`;
    let mine = state.effects.get(key);
    for (const effect of Object.keys(active.volatiles)) {
      if (mine?.has(effect) || inSpecies.has(effect)) continue;
      if (!mine) {
        mine = new Map<string, TrackedEffect>();
        state.effects.set(key, mine);
      }
      mine.set(effect, { id: effect, began: state.battle.turn, move: null });
    }
  }
}

/** The id the client files a started effect under: numbered and stat-suffixed ids lose their suffix. */
function startedId(id: string): string {
  if (id.startsWith('stockpile')) return 'stockpile';
  if (id.startsWith('protosynthesis')) return 'protosynthesis';
  if (id.startsWith('quarkdrive')) return 'quarkdrive';
  if (id.startsWith('perish')) return 'perishsong';
  return id;
}

/** Records the forme a `|switch|`, `|drag|` or `|replace|` line shows, the first time it shows that name. */
function noteFirstSpecies(state: TrackerState, args: readonly unknown[]): void {
  if (args[0] !== 'switch' && args[0] !== 'drag' && args[0] !== 'replace') return;
  const ident = args[1];
  const details = args[2];
  if (typeof ident !== 'string' || typeof details !== 'string') return;
  const key = `${ident.slice(0, 2)}|${ident.slice(ident.indexOf(': ') + 2)}`;
  if (!state.firstSpecies.has(key)) state.firstSpecies.set(key, details.split(',')[0]!.trim());
}

function wrap(state: TrackerState): Tracker {
  return state as unknown as Tracker;
}

function unwrap(tracker: Tracker): TrackerState {
  return tracker as unknown as TrackerState;
}

// The filter keeps National Dex data. Built once: it is large and read-only.
const generations = new Generations(Dex, (d) => !!d.exists);

export function createTracker(): Tracker {
  return wrap({
    battle: new Battle(generations),
    firstSpecies: new Map(),
    itemTaken: new Set(),
    abilityTaken: new Set(),
    abilityGuessed: new Map(),
    transformGuess: new Set(),
    uses: new Map(),
    entered: new Map(),
    priorEntered: new Map(),
    priorStatusBegan: new Map(),
    teraUsed: new Set(),
    faints: new Map(),
    lastItem: new Map(),
    ateBerry: new Set(),
    statusBegan: new Map(),
    effects: new Map(),
    conditionBegan: new Map([['p1', new Map()], ['p2', new Map()]]),
    weatherBegan: null,
    terrainBegan: null,
    fieldBegan: new Map(),
    failure: null,
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Applies the lines in order. `add` alone is enough: the client updates its state as each line is
 * added (its README feeds it line by line and calls nothing else per chunk).
 *
 * The client drops, without a word, text that is not a protocol line, a line whose type the protocol
 * library does not know, and a weather it has no name for. All three are refused here instead, so that
 * none can pass for "nothing happened". What the client does with a line of a known type is its own: a
 * line that names a Pokémon the stream never showed is applied to the active one, and an HP text it
 * cannot read changes nothing.
 */
export function feed(tracker: Tracker, lines: readonly string[]): void {
  const state = unwrap(tracker);
  if (state.failure !== null) {
    throw new AdapterError('protocol-exception', `the tracker is broken: ${state.failure}`);
  }
  lines.forEach((line, index) => {
    try {
      // Text with no leading `|` is chat to the protocol library, which the client has no handler for.
      // The simulator writes none, so here it is a protocol line that lost its beginning.
      if (!line.startsWith('|')) throw new Error('a protocol line starts with |');
      const { args, kwArgs } = Protocol.parseBattleLine(line);
      if (Protocol.key(args) === undefined) {
        throw new Error('the protocol library does not know this type of line');
      }
      if (args[0] === '-weather' && !WEATHER_LINE_IDS.has(idOf(args[1]))) {
        throw new Error('the weather is not one this tracker knows');
      }
      if ((args[0] === '-fieldstart' || args[0] === '-fieldend') && fieldIdOf(args[1]) === null) {
        throw new Error('the terrain or field effect is not one this tracker knows');
      }
      const before = snapshot(state, args);
      state.battle.add(args, kwArgs);
      noteTurns(state, args, kwArgs as Record<string, unknown>, before);
      if (args[0] === '-terastallize' && typeof args[1] === 'string') state.teraUsed.add(args[1].slice(0, 2));
      dropRemoved(state);
      noteAdded(state);
      noteField(state, args, kwArgs as Record<string, unknown>);
      noteFirstSpecies(state, args);
      noteCarried(state, args, kwArgs as Record<string, unknown>);
    } catch (error) {
      const message = `line ${index} of the chunk, ${JSON.stringify(line)}: ${describe(error)}`;
      state.failure = `it failed earlier on ${message}`;
      throw new AdapterError('protocol-exception', message, { cause: error });
    }
  });
}

// The terrains the client knows, by the id the simulator writes.
const TERRAIN_IDS: ReadonlySet<string> = new Set(['electricterrain', 'grassyterrain', 'psychicterrain', 'mistyterrain']);

/**
 * The id a `|-fieldstart|` or `|-fieldend|` line names (`move: Trick Room` is `trickroom`), or `null` when the
 * dex has no condition of that name, or it is a terrain the client has no name for.
 */
function fieldIdOf(effect: unknown): string | null {
  if (typeof effect !== 'string') return null;
  const id = idOf(effect.replace(/^[^:]*:\s*/, ''));
  if (!Dex.conditions.get(id).exists) return null;
  if (id.endsWith('terrain') && !TERRAIN_IDS.has(id)) return null;
  return id;
}

/**
 * Keeps the turn each side condition, the weather, the terrain and each field effect began, from the line
 * that started it. The turn is the client's own when the line is fed. Called once the client has taken the line.
 * What is present is the client's to say: whatever it no longer holds is dropped here, and the lines give only
 * the turn.
 */
function noteField(state: TrackerState, args: readonly unknown[], kwArgs: Record<string, unknown>): void {
  const { battle } = state;
  const turn = battle.turn;
  const type = args[0];
  if (type === '-sidestart' || type === '-sideend') {
    const began = state.conditionBegan.get(String(args[1]).slice(0, 2));
    const id = idOf(String(args[2]).replace(/^[^:]*:\s*/, ''));
    if (began && type === '-sidestart' && !began.has(id)) began.set(id, turn);
    if (began && type === '-sideend') began.delete(id);
  } else if (type === '-swapsideconditions') {
    const one = state.conditionBegan.get('p1')!;
    const two = state.conditionBegan.get('p2')!;
    // The client swaps only the conditions on its list; the others stay where they are.
    for (const id of SWAPPED_CONDITIONS) {
      const a = one.get(id);
      const b = two.get(id);
      if (b === undefined) one.delete(id);
      else one.set(id, b);
      if (a === undefined) two.delete(id);
      else two.set(id, a);
    }
  } else if (type === '-weather' && !kwArgs.upkeep) {
    state.weatherBegan = args[1] === 'none' ? null : turn;
  } else if (type === '-fieldstart') {
    const id = fieldIdOf(args[1])!;
    if (TERRAIN_IDS.has(id)) state.terrainBegan = { id, began: turn };
    else if (!state.fieldBegan.has(id)) state.fieldBegan.set(id, turn);
  } else if (type === '-fieldend') {
    const id = fieldIdOf(args[1])!;
    if (TERRAIN_IDS.has(id)) state.terrainBegan = null;
    else state.fieldBegan.delete(id);
  }
  // The client's presence wins.
  for (const [side, began] of state.conditionBegan) {
    const held = side === 'p1' ? battle.p1.sideConditions : battle.p2.sideConditions;
    for (const id of [...began.keys()]) if (!(id in held)) began.delete(id);
  }
  if (!battle.field.weather) state.weatherBegan = null;
  if (state.terrainBegan !== null && terrainOf(battle) !== state.terrainBegan.id) state.terrainBegan = null;
  for (const id of [...state.fieldBegan.keys()]) if (!(id in battle.field.pseudoWeather)) state.fieldBegan.delete(id);
}

// The conditions the client's `swapSideConditions` moves between the sides.
const SWAPPED_CONDITIONS: readonly string[] = [
  'mist', 'lightscreen', 'reflect', 'spikes', 'safeguard', 'tailwind', 'toxicspikes', 'stealthrock',
  'waterpledge', 'firepledge', 'grasspledge', 'stickyweb', 'auroraveil', 'gmaxsteelsurge', 'gmaxcannonade',
  'gmaxvinelash', 'gmaxwildfire',
];

/** The terrain the client holds, as the simulator's id. */
function terrainOf(battle: Battle): string | null {
  const name = battle.field.terrain;
  return name ? `${name.toLowerCase()}terrain` : null;
}

// The client keeps a display name for the weather. This turns it back into the protocol id.
const WEATHER_IDS = new Map<string, string>([
  ['Sun', 'sunnyday'],
  ['Rain', 'raindance'],
  ['Sand', 'sandstorm'],
  ['Hail', 'hail'],
  ['Snow', 'snowscape'],
  ['Harsh Sunshine', 'desolateland'],
  ['Heavy Rain', 'primordialsea'],
  ['Strong Winds', 'deltastream'],
]);

// What a `|-weather|` line may name: one of those ids, or `none` when the weather ends.
const WEATHER_LINE_IDS: ReadonlySet<string> = new Set([...WEATHER_IDS.values(), 'none']);

/** A name as an id, the way the protocol does it: lower case, letters and digits only. */
function idOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function weatherOf(battle: Battle): string | null {
  const name = battle.field.weather;
  if (!name) return null;
  const id = WEATHER_IDS.get(name);
  if (id === undefined) {
    throw new AdapterError(
      'protocol-exception',
      `the client holds a weather this tracker does not know: ${JSON.stringify(name)}`,
    );
  }
  return id;
}

function boostsOf(pokemon: Pokemon): TrackedBoosts {
  const stage = (key: keyof TrackedBoosts): number => pokemon.boosts[key] ?? 0;
  return {
    atk: stage('atk'),
    def: stage('def'),
    spa: stage('spa'),
    spd: stage('spd'),
    spe: stage('spe'),
    accuracy: stage('accuracy'),
    evasion: stage('evasion'),
  };
}

function itemOf(pokemon: Pokemon, original: boolean): TrackedItem {
  if (pokemon.item) return { state: 'held', id: pokemon.item, original };
  // `lastItem` is the id the stream named when the item left; it is empty only if none was ever named.
  if (pokemon.lastItem) return { state: 'gone', id: pokemon.lastItem, original };
  return { state: 'unseen' };
}

function pokemonOf(pokemon: Pokemon, firstSpecies: string, key: string, state: TrackerState): TrackedPokemon {
  const moves = pokemon.side.battle.gen.moves;
  const moveIds = pokemon.moveSlots.filter((slot) => !moves.get(slot.id)?.isZ).map((slot) => slot.id);
  const counts = state.uses.get(key);
  const shown = pokemon.ability || pokemon.baseAbility;
  const abilityId = state.abilityGuessed.get(key) === shown ? '' : shown;
  return {
    name: pokemon.name,
    firstSpecies,
    level: pokemon.level,
    gender: pokemon.gender === 'N' ? '' : pokemon.gender,
    lastItem: state.lastItem.get(key) ?? '',
    ateBerry: state.ateBerry.has(key),
    transformedInto: pokemon.volatiles.transform ? pokemon.speciesForme : null,
    fainted: pokemon.fainted,
    species: pokemon.speciesForme,
    hp: pokemon.hp,
    maxHp: pokemon.maxhp,
    status: pokemon.status ?? '',
    boosts: boostsOf(pokemon),
    // The client turns a signature Z-Move and a status Z-Move back into the move that was powered up,
    // but it lists a type-based Z-Move (Gigavolt Havoc) under its own name. That is no move slot: the
    // stream shows the Z-Move's type and not which move it came from, so it is left out.
    moves: moveIds,
    item: itemOf(pokemon, !state.itemTaken.has(key)),
    ability: abilityId ? { id: abilityId, original: !state.abilityTaken.has(key) } : null,
    teraType: pokemon.terastallized ?? null,
    moveUses: Object.fromEntries(moveIds.map((id) => [id, counts?.get(id) ?? 0])),
    enteredTurn: state.entered.get(key) ?? null,
    statusBegan: pokemon.status === 'slp' || pokemon.status === 'tox' ? (state.statusBegan.get(key)?.turn ?? null) : null,
    statusSource: pokemon.status === 'slp' || pokemon.status === 'tox' ? (state.statusBegan.get(key)?.move ?? null) : null,
    effects: [], // sideOf fills in the active Pokémon's
  };
}

const PENDING_MOVES: ReadonlySet<string> = new Set(['futuresight', 'doomdesire']);

/**
 * The side's team, one entry per name. The client can hold two entries for one Pokémon (a Terastallized
 * Pokémon's search id is rewritten with its slot letter, so a later switch-in misses it and adds another).
 * The later entry is the one the later lines were applied to, so it gives the state; the moves of every
 * entry are kept, in the order shown.
 */
function teamOf(side: Side, id: SideId, state: TrackerState): TrackedPokemon[] {
  const team: TrackedPokemon[] = [];
  const indexOfName = new Map<string, number>();
  // The client object whose state each entry holds. The client's active Pokémon is the one the later lines
  // were applied to, so its state wins even when it is the earlier of two entries of one name (an Illusion
  // user's disguise and the real Pokémon it imitates, which the stream names alike, are such a pair).
  const owner: Pokemon[] = [];
  const activeObject = side.active[0];
  for (const pokemon of side.team) {
    const key = `${id}|${pokemon.name}`;
    const entry = pokemonOf(pokemon, state.firstSpecies.get(key) ?? pokemon.baseSpeciesForme, key, state);
    const index = indexOfName.get(pokemon.name);
    if (index === undefined) {
      indexOfName.set(pokemon.name, team.length);
      owner.push(pokemon);
      team.push(entry);
    } else {
      const earlier = team[index]!;
      const keepEarlier = owner[index] === activeObject;
      const [base, other] = keepEarlier ? [earlier, entry] : [entry, earlier];
      const moves = [...earlier.moves, ...entry.moves.filter((move) => !earlier.moves.includes(move))];
      // What the winning entry has not seen is still on the other one: it was shown before the Pokémon left.
      // A fainted Pokémon has no Tera type: the client clears it on the entry the faint line reached. Only the
      // merged entry's own faint counts: a fainted disguise entry must not wipe the live Pokémon's Tera type.
      // A faint is shown under the name, and an Illusion user shares its name with the Pokémon it imitates, so
      // a faint on either entry of a name holds for the merged entry, unless that entry is the active Pokémon
      // (alive, as it was shown after the faint).
      const active = (keepEarlier ? owner[index] : pokemon) === activeObject;
      const fainted = base.fainted || (other.fainted && !active);
      team[index] = {
        ...base,
        ...(fainted && !base.fainted ? { fainted, hp: 0 } : {}),
        firstSpecies: earlier.firstSpecies,
        moves,
        moveUses: Object.fromEntries(moves.map((move) => [move, state.uses.get(key)?.get(move) ?? 0])),
        item: base.item.state === 'unseen' ? other.item : base.item,
        ability: base.ability ?? other.ability,
        teraType: fainted ? null : (base.teraType ?? other.teraType),
      };
      if (!keepEarlier) owner[index] = pokemon;
    }
  }
  return team;
}

function sideOf(side: Side, id: SideId, state: TrackerState): TrackedSide {
  const team = teamOf(side, id, state);
  const activePokemon = side.active[0];
  const index = activePokemon ? team.findIndex((member) => member.name === activePokemon.name) : -1;
  if (index >= 0) {
    const held = state.effects.get(`${id}|${team[index]!.name}`);
    const effects = [...(held?.values() ?? [])].map((effect) => ({ ...effect })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    team[index] = { ...team[index]!, effects };
  }
  const conditions = Object.keys(side.sideConditions)
    .filter((id) => !PENDING_MOVES.has(id))
    .sort();
  return {
    active: index >= 0 ? team[index]! : null,
    activeIndex: index >= 0 ? index : null,
    team,
    size: side.totalPokemon,
    faintedCount: team.filter((member) => member.fainted).length,
    totalFainted: state.faints.get(id) ?? 0,
    teraUsed: state.teraUsed.has(id),
    // The client deletes a condition when it ends, so every key is in effect. It also files a pending
    // Future Sight or Doom Desire under the user's side; that is no side condition, and is left out.
    conditions,
    conditionStates: conditions.map((condition): TrackedCondition => ({
      id: condition,
      layers: side.sideConditions[condition]?.level ?? 1,
      began: state.conditionBegan.get(id)?.get(condition) ?? state.battle.turn,
    })),
  };
}

export function viewOf(tracker: Tracker): TrackedBattle {
  const state = unwrap(tracker);
  if (state.failure !== null) {
    throw new AdapterError('protocol-exception', `the tracker is broken: ${state.failure}`);
  }
  const { battle } = state;
  const sides: Record<SideId, TrackedSide> = {
    p1: sideOf(battle.p1, 'p1', state),
    p2: sideOf(battle.p2, 'p2', state),
  };
  const weather = weatherOf(battle);
  const terrain = terrainOf(battle);
  const fieldEffects: TrackedFieldEffect[] = Object.keys(battle.field.pseudoWeather)
    .sort()
    .map((id) => ({ id, began: state.fieldBegan.get(id) ?? battle.turn }));
  return {
    turn: battle.turn,
    weather,
    weatherBegan: weather === null ? null : (state.weatherBegan ?? battle.turn),
    terrain: terrain === null ? null : { id: terrain, began: state.terrainBegan?.began ?? battle.turn },
    fieldEffects,
    sides,
  };
}
