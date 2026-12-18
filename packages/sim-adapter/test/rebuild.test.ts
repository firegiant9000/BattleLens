import { describe, expect, it } from 'vitest';
import { SimulatorError, toFormatId, toSeed } from '@battlelens/core';
import type { Seed, SideId } from '@battlelens/core';
import {
  create,
  importTeam,
  isDeadEnd,
  legalActions,
  logOf,
  REBUILD_EFFECTS,
  rebuild,
  requestOf,
  restore,
  snapshot,
  statusOf,
  step,
  truthOf,
} from '@battlelens/sim-adapter';
import type { EffectTruth, LookingPokemon, PokemonTruth, PositionDescription, PositionEffect, PositionPokemon, SimBattle, StepActions } from '@battlelens/sim-adapter';
import { currentTier, describeTruth, mulberry32, randomActions, randomTeam, seed4, tierSize } from '@battlelens/testkit';
import { unwrap } from '../src/handle.js';
import { findSpread } from '../src/rebuild.js';
import { classify, heroIdents, ILLUSION_LEVEL_HINT, nextTurn, withoutClock } from './next-turn.js';

const RANDOM = toFormatId('gen9randombattle');
const SIDES: readonly SideId[] = ['p1', 'p2'];
const GAMES = tierSize({ smoke: 14, full: 70 });
// Each test below plays GAMES seeded games. At the full tier CI took up to about 140 s for one of them (Windows),
// so the limit is the one rebuild-fidelity.test.ts uses, well inside the nightly job's 30 minutes.
const SLOW = 600_000;

function newBattle(game: number): SimBattle {
  return create({
    format: RANDOM,
    seed: seed4(7000 + game),
    teams: { p1: randomTeam(RANDOM, 2 * game + 400), p2: randomTeam(RANDOM, 2 * game + 401) },
  });
}

function hasMoveRequest(battle: SimBattle, side: SideId): boolean {
  const text = requestOf(battle, side);
  if (text === null) return false;
  const request = JSON.parse(text) as Record<string, unknown>;
  return request['teamPreview'] !== true && request['forceSwitch'] === undefined && request['wait'] !== true;
}

/** Plays one seeded game, calling `visit` at every decision point where both sides have a move request. */
function play(game: number, visit: (battle: SimBattle) => void): void {
  const battle = newBattle(game);
  const random = mulberry32(game * 37 + 11);
  while (!statusOf(battle).ended && statusOf(battle).turn < 100) {
    if (hasMoveRequest(battle, 'p1') && hasMoveRequest(battle, 'p2')) visit(battle);
    step(battle, randomActions(battle, random));
  }
}

/** True when `rebuild` can build the description today: nothing in effect anywhere. */
function plain(description: PositionDescription): boolean {
  const pokemon = [...description.looking.team, ...description.opposing.team];
  return (
    description.weather === null &&
    description.terrain === null &&
    description.field.length === 0 &&
    description.looking.conditions.length === 0 &&
    description.looking.slotConditions.length === 0 &&
    description.opposing.conditions.length === 0 &&
    description.opposing.slotConditions.length === 0 &&
    pokemon.every((p) => p.effects.length === 0 && p.transformedInto === null)
  );
}

/** The state the four-number generator of a battle is in now, as a seed. */
function prngSeedOf(battle: SimBattle): Seed {
  const state = (JSON.parse(snapshot(battle)) as { prng: string }).prng;
  return toSeed(state.split(',').map(Number));
}

let positionCounter = 0;

/** Visits the plain positions of seeded games with the description (looking side alternating) and the real battle. */
function eachPlain(games: number, visit: (real: SimBattle, description: PositionDescription, looking: SideId) => void): number {
  let count = 0;
  for (let game = 0; game < games; game++) {
    play(game, (real) => {
      const looking = SIDES[positionCounter++ % 2] as SideId;
      const description = describeTruth(real, looking, prngSeedOf(real));
      count++;
      visit(real, description, looking);
    });
  }
  return count;
}

const other = (side: SideId): SideId => (side === 'p1' ? 'p2' : 'p1');

/** A plain description of the start of a seeded game. */
function startOf(game: number): { real: SimBattle; description: PositionDescription } {
  for (let g = game; ; g++) {
    const real = newBattle(g);
    const description = describeTruth(real, 'p1', seed4(g));
    if (plain(description)) return { real, description };
  }
}

function team(battle: SimBattle, side: SideId): readonly PokemonTruth[] {
  return truthOf(battle).sides[side].team;
}

/** What `rebuild` sets, as a plain value, for comparing the rebuilt Pokémon with the real one. */
function stateOf(pokemon: PokemonTruth, active: boolean) {
  const { stage, time, startTime } = pokemon.statusState ?? {};
  return {
    name: pokemon.name,
    species: pokemon.species,
    baseSpecies: pokemon.baseSpecies,
    level: pokemon.level,
    gender: pokemon.gender,
    shiny: pokemon.shiny,
    hp: pokemon.hp,
    maxHp: pokemon.maxHp,
    fainted: pokemon.fainted,
    status: pokemon.status,
    statusState: { stage, time, startTime },
    item: pokemon.item,
    lastItem: pokemon.lastItem,
    ateBerry: pokemon.ateBerry,
    itemKnockedOff: pokemon.itemKnockedOff,
    ability: pokemon.ability,
    baseAbility: pokemon.baseAbility,
    abilityState: pokemon.abilityState,
    boosts: pokemon.boosts,
    moves: pokemon.moves,
    terastallized: pokemon.terastallized,
    canTerastallize: pokemon.canTerastallize,
    types: pokemon.types,
    timesAttacked: pokemon.timesAttacked,
    illusion: pokemon.illusion,
    lastMove: pokemon.lastMove,
    // A bench Pokémon keeps what it had when it left, which a description does not carry.
    activeTurns: active ? pokemon.activeTurns : null,
    activeMoveActions: active ? pokemon.activeMoveActions : null,
  };
}

function moveRequestOf(battle: SimBattle, side: SideId): Record<string, unknown> {
  const text = requestOf(battle, side);
  if (text === null) throw new Error(`${side} has no request`);
  return JSON.parse(text) as Record<string, unknown>;
}

/** What a request shows of each Pokémon of the side (details include `, shiny`, gender and level). */
function pokemonOf(request: Record<string, unknown>) {
  return (request['side'] as { pokemon: Record<string, unknown>[] }).pokemon.map((p) => ({
    ident: p['ident'],
    details: p['details'],
    condition: p['condition'],
    active: p['active'],
    stats: p['stats'],
    moves: p['moves'],
    baseAbility: p['baseAbility'],
    item: p['item'],
    ability: p['ability'],
    teraType: p['teraType'],
    terastallized: p['terastallized'],
  }));
}

/** The next turn of the real battle and of the rebuilt one compared with the shared classifier: null when identical, else the difference and its group (null when none explains it). */
function nextTurnDifference(real: SimBattle, description: PositionDescription, looking: SideId, game: number): { line: string; group: string | null } | null {
  const result = nextTurn(real, description, looking, game);
  if ('identical' in result) return null;
  if ('group' in result) return { line: `a line in one log only: ${result.group}`, group: result.group };
  return { line: result.unexplained, group: null };
}

/** A team as the importer reads it. */
function lines(headline: string, details: string[], moves: string[]): string {
  return [headline, ...details, ...moves.map((m) => `- ${m}`)].join('\n');
}

const AG = toFormatId('gen9nationaldexag');

/** A seeded `gen9nationaldexag` battle of two single-Pokémon teams. */
function scripted(p1: string, p2: string): SimBattle {
  const battle = create({ format: AG, seed: seed4(21), teams: { p1: importTeam(p1), p2: importTeam(p2) } });
  step(battle, { p1: { kind: 'default' }, p2: { kind: 'default' } });
  return battle;
}

describe('rebuild', () => {
  it('the rebuilt battle is at the described turn, with a move request for both sides', { timeout: SLOW }, () => {
    const count = eachPlain(GAMES, (_real, description) => {
      const rebuilt = rebuild(description);
      expect(statusOf(rebuilt).turn).toBe(description.turn);
      expect(statusOf(rebuilt).ended).toBe(false);
      for (const side of SIDES) expect(hasMoveRequest(rebuilt, side)).toBe(true);
    });
    expect(count).toBeGreaterThan(tierSize({ smoke: 40, full: 200 }));
  });

  it("the looking side's request shows the stats, HP and moves of the real request", { timeout: SLOW }, () => {
    eachPlain(GAMES, (real, description, looking) => {
      const rebuilt = rebuild(description);
      const want = moveRequestOf(real, looking);
      const got = moveRequestOf(rebuilt, looking);
      expect(pokemonOf(got)).toEqual(pokemonOf(want));
      expect(got['active']).toEqual(want['active']);
    });
  });

  it('HP, fainted flags, status, stat stages, items, PP and Tera are the described ones', { timeout: SLOW }, () => {
    let opposingStatsKnown = 0;
    eachPlain(GAMES, (real, description, looking) => {
      const rebuilt = rebuild(description);
      const want = truthOf(real);
      const got = truthOf(rebuilt);
      for (const side of SIDES) {
        expect(got.sides[side].pokemonLeft, `${side} left`).toBe(want.sides[side].pokemonLeft);
        // The description gives the count, a Pokémon brought back by Revival Blessing included (T01-5).
        expect(got.sides[side].totalFainted, `${side} fainted`).toBe(want.sides[side].totalFainted);
        expect(got.sides[side].active?.name).toBe(want.sides[side].active?.name);
        const wantTeam = team(real, side);
        const gotTeam = team(rebuilt, side);
        expect(gotTeam.map((p, i) => stateOf(p, i === 0))).toEqual(wantTeam.map((p, i) => stateOf(p, i === 0)));
      }
      // The opposing side's stats come from its set; they are the real ones.
      const opposing = other(looking);
      team(rebuilt, opposing).forEach((p, i) => {
        expect(p.stats).toEqual(team(real, opposing)[i]?.stats);
        opposingStatsKnown++;
      });
    });
    expect(opposingStatsKnown).toBeGreaterThan(0);
  });

  it('a bad poison keeps its stage, from exact and from the turn it began', { timeout: SLOW }, () => {
    let fromExact = 0;
    let fromTurn = 0;
    const wrong: string[] = [];
    // Without exact the stage is the turns since the later of the turn the poison began and the turn the Pokémon came in.
    // The poison began on the turn before the first position at which it shows, seen as it happens.
    const strip = <T extends PositionPokemon>(p: T, began: number): T => {
      const { statusExact: _exact, ...rest } = p;
      return { ...rest, statusBegan: began } as T;
    };
    for (let game = 0; game < GAMES * 3; game++) {
      const looking: SideId = game % 2 === 0 ? 'p1' : 'p2';
      const cleanOn = new Map<string, number>();
      const began = new Map<string, number>();
      play(game, (real) => {
        const turn = statusOf(real).turn;
        const description = describeTruth(real, looking, prngSeedOf(real));
        const listed = [
          ...description.looking.team.map((p) => ({ kind: 'looking' as const, p })),
          ...description.opposing.team.map((p) => ({ kind: 'opposing' as const, p })),
        ];
        for (const { kind, p } of listed) {
          const key = `${kind}:${p.name}`;
          if (p.status !== 'tox') {
            cleanOn.set(key, turn);
            began.delete(key);
          } else if (!began.has(key) && cleanOn.get(key) === turn - 1) {
            began.set(key, turn - 1);
          }
        }
        if (!plain(description)) return;
        for (const { kind, p } of listed) {
          if (p.status !== 'tox' || !p.active) continue;
          const side = kind === 'looking' ? looking : other(looking);
          const stage = (battle: SimBattle) => team(battle, side)[0]?.statusState?.stage;
          expect(stage(rebuild(description)), 'from exact').toBe(p.statusExact?.stage);
          fromExact++;
          const since = began.get(`${kind}:${p.name}`);
          if (since === undefined) continue;
          const bare: PositionDescription =
            kind === 'looking'
              ? { ...description, looking: { ...description.looking, team: description.looking.team.map((q) => (q.name === p.name ? strip(q, since) : q)) } }
              : { ...description, opposing: { ...description.opposing, team: description.opposing.team.map((q) => (q.name === p.name ? strip(q, since) : q)) } };
          // A Pokémon that came in after the poison began may have come in after that turn's damage (a replacement for a
          // fainted one), which a description cannot show: its stage is then one less than the count.
          const reentered = (p.enteredTurn ?? 0) > since;
          const got = stage(rebuild(bare)) ?? -1;
          const want = p.statusExact?.stage ?? -2;
          if (got !== want && !(reentered && got === want + 1)) {
            wrong.push(`began ${since}, entered ${p.enteredTurn}, turn ${turn}, item ${p.item}: stage ${want}, got ${got}`);
          }
          fromTurn++;
        }
      });
    }
    expect(wrong).toEqual([]);
    expect(fromExact).toBeGreaterThan(0);
    expect(fromTurn).toBeGreaterThan(0);
  });

  it('opposing HP from a fraction follows the rounding rule and is never 0 for a Pokémon that has not fainted', () => {
    const { description } = startOf(1);
    const maxHp = description.opposing.team.map((p) => p.hp.denominator);
    const fractions: [number, number][] = [
      [1, 1000],
      [1, 100],
      [37, 100],
      [99, 100],
      [48, 48],
    ];
    for (const [numerator, denominator] of fractions) {
      const shown: PositionDescription = {
        ...description,
        opposing: {
          ...description.opposing,
          team: description.opposing.team.map((p) => ({ ...p, hp: { numerator, denominator } })),
        },
      };
      const rebuilt = rebuild(shown);
      team(rebuilt, other(description.lookingSide)).forEach((p, i) => {
        const most = maxHp[i] as number;
        expect(p.maxHp).toBe(most);
        if (numerator === denominator) expect(p.hp).toBe(most);
        if (denominator === 100) {
          // The rebuilt HP shows as the percent it came from: 100 only at full, otherwise at most 99.
          const shownAgain = p.hp === most ? 100 : Math.min(99, Math.ceil((100 * p.hp) / most));
          expect(shownAgain).toBe(numerator);
          if (numerator === 99) expect(p.hp).toBe(Math.floor((most - 1 + Math.floor((98 * most) / 100) + 1) / 2));
        }
        expect(p.hp).toBeGreaterThan(0);
        expect(p.fainted).toBe(false);
      });
    }
    // Exactly the numerator when the denominator is the maximum HP.
    const exact: PositionDescription = {
      ...description,
      opposing: {
        ...description.opposing,
        team: description.opposing.team.map((p) => ({ ...p, hp: { numerator: 7, denominator: p.hp.denominator } })),
      },
    };
    for (const p of team(rebuild(exact), other(description.lookingSide))) expect(p.hp).toBe(7);
    // A fainted one has 0.
    const fainted: PositionDescription = {
      ...description,
      opposing: {
        ...description.opposing,
        team: description.opposing.team.map((p) => (p.active ? p : { ...p, fainted: true, hp: { numerator: 0, denominator: 100 } })),
        left: 1,
        totalFainted: description.opposing.team.filter((p) => !p.active).length,
      },
    };
    for (const p of team(rebuild(fainted), other(description.lookingSide))) {
      expect(p.hp === 0).toBe(p.fainted);
    }
  });

  // T01-5. A Pokémon revived by Revival Blessing is no longer fainted, but the simulator's count (Supreme Overlord's) keeps it.
  it("a side's described totalFainted is the rebuilt count; without one it is the fainted Pokémon now, and fewer than those is refused", () => {
    const { description } = startOf(3);
    const opposing = other(description.lookingSide);
    // Two benched opposing Pokémon fainted, so 4 are left.
    const bench = description.opposing.team.filter((p) => !p.active).slice(0, 2).map((p) => p.name);
    const team = description.opposing.team.map((p) => (bench.includes(p.name) ? { ...p, fainted: true, hp: { numerator: 0, denominator: 100 } } : p));
    // describeTruth gives the count (0 at the start); it is taken out to test the fallback.
    const { totalFainted: _given, ...side } = description.opposing;
    const withCount = (totalFainted?: number): PositionDescription => ({
      ...description,
      opposing: { ...side, team, left: 4, ...(totalFainted !== undefined && { totalFainted }) },
    });
    expect(truthOf(rebuild(withCount())).sides[opposing].totalFainted).toBe(2);
    expect(truthOf(rebuild(withCount(3))).sides[opposing].totalFainted).toBe(3);
    expect(() => rebuild(withCount(1))).toThrow(/fainted 1 times in all, but lists 2 fainted/);
    const looking = { ...description, looking: { ...description.looking, totalFainted: 2 } };
    expect(truthOf(rebuild(looking)).sides[description.lookingSide].totalFainted).toBe(2);
  });

  it('opposing Pokémon that have not appeared are absent, and the side still has what the description says is left', { timeout: SLOW }, () => {
    const { description: base } = startOf(2);
    const looking = base.lookingSide;
    const opposing = other(looking);
    const description: PositionDescription = {
      ...base,
      looking: {
        ...base.looking,
        team: base.looking.team.map((p) => ({
          ...p,
          hp: { numerator: p.maxHp, denominator: p.maxHp },
        })),
      },
      opposing: {
        ...base.opposing,
        team: base.opposing.team.slice(0, 2).map((p) => ({ ...p, hp: { numerator: 1, denominator: p.hp.denominator } })),
        left: 5,
      },
    };
    const rebuilt = rebuild(description);
    expect(team(rebuilt, opposing)).toHaveLength(2);
    expect(truthOf(rebuilt).sides[opposing].pokemonLeft).toBe(5);
    const random = mulberry32(99);
    for (let turn = 0; turn < 100 && !team(rebuilt, opposing).every((p) => p.fainted); turn++) {
      const actions: { -readonly [S in SideId]?: StepActions[S] } = {};
      for (const side of SIDES) {
        const legal = legalActions(rebuilt, side, 'omniscient');
        if (legal.length === 0) continue;
        const moves = legal.filter((action) => action.kind === 'move');
        const pool = side === looking && moves.length > 0 ? moves : legal;
        actions[side] = pool[Math.floor(random() * pool.length)];
      }
      step(rebuilt, actions);
    }
    // Both listed Pokémon are out and the battle has not ended: three more are left, none of which has appeared.
    expect(team(rebuilt, opposing).every((p) => p.fainted)).toBe(true);
    expect(statusOf(rebuilt).ended).toBe(false);
    expect(truthOf(rebuilt).sides[opposing].pokemonLeft).toBe(3);
    // The leaf: the last listed Pokémon has fainted with others left, so the position holds a fainted active.
    expect(isDeadEnd(rebuilt)).toBe(true);
    expect(isDeadEnd(rebuild(description))).toBe(false);
  });

  it('an ordinary forced switch after a faint is not a dead end, nor is an ordinary position', () => {
    const minnow = lines('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const garchomp = lines('Garchomp @ Choice Band', ['Ability: Rough Skin'], ['Earthquake']);
    const real = scripted(`${minnow}\n\n${blissey}`, garchomp);
    expect(isDeadEnd(real)).toBe(false);
    step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
    expect(team(real, 'p1')[0]?.fainted).toBe(true);
    expect(statusOf(real).ended).toBe(false);
    expect(isDeadEnd(real)).toBe(false);
  });

  it('a Zoroark rebuilt without exact numbers keeps its disguise; a disguise naming itself or a missing Pokémon is refused', () => {
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const zoroark = lines('Zoroark @ Leftovers', ['Ability: Illusion'], ['Night Daze']);
    const real = scripted(`${blissey}\n\n${zoroark}`, blissey);
    step(real, { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 1 } });
    const truth = describeTruth(real, 'p1', prngSeedOf(real));
    const bare = (p: LookingPokemon): LookingPokemon => {
      const { exactState: _exactState, ...rest } = p;
      return rest as LookingPokemon;
    };
    const description = { ...truth, looking: { ...truth.looking, team: truth.looking.team.map(bare) } };
    const disguised = (description.looking.team as LookingPokemon[]).find((p) => p.active) as LookingPokemon;
    expect(disguised.illusion).toBe('Blissey');
    const rebuilt = rebuild(description);
    expect(team(rebuilt, 'p1').find((p) => p.name === 'Zoroark')?.illusion).toBe(team(real, 'p1').find((p) => p.name === 'Zoroark')?.illusion);
    expect(pokemonOf(moveRequestOf(rebuilt, 'p1'))).toEqual(pokemonOf(moveRequestOf(real, 'p1')));
    const edited = (illusion: string) => ({
      ...description,
      looking: { ...description.looking, team: description.looking.team.map((p) => (p.active ? { ...p, illusion } : p)) },
    });
    expect(() => rebuild(edited('Zoroark'))).toThrow(SimulatorError);
    expect(() => rebuild(edited('Missingno'))).toThrow(/not on its side/);
  });

  it('a transformed Pokémon without a base species is refused', () => {
    const ditto = lines('Ditto @ Leftovers', ['Ability: Imposter'], ['Transform']);
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const real = scripted(ditto, blissey);
    const truth = describeTruth(real, 'p1', prngSeedOf(real));
    const { baseSpecies: _baseSpecies, ...own } = truth.looking.team[0] as LookingPokemon;
    expect(own.transformedInto).toBe('Blissey');
    const description = { ...truth, looking: { ...truth.looking, team: [own as LookingPokemon, ...truth.looking.team.slice(1)] } };
    expect(() => rebuild(description)).toThrow(/no base species/);
    // Untyped input may carry null.
    const nulled = { ...own, baseSpecies: null } as unknown as LookingPokemon;
    expect(() => rebuild({ ...truth, looking: { ...truth.looking, team: [nulled, ...truth.looking.team.slice(1)] } })).toThrow(/no base species/);
  });

  it('the same description gives the same next turn, and a JSON copy of it does too', { timeout: SLOW }, () => {
    let played = 0;
    eachPlain(Math.ceil(GAMES / 2), (_real, description) => {
      const copy = JSON.parse(JSON.stringify(description)) as PositionDescription;
      const first = rebuild(description);
      const second = rebuild(description);
      const third = rebuild(copy);
      const random = mulberry32(statusOf(first).turn * 13 + 1);
      const actions = randomActions(first, random);
      step(first, actions);
      step(second, actions);
      step(third, actions);
      expect(withoutClock(logOf(second))).toEqual(withoutClock(logOf(first)));
      expect(withoutClock(logOf(third))).toEqual(withoutClock(logOf(first)));
      expect(truthOf(second)).toEqual(truthOf(first));
      expect(truthOf(third)).toEqual(truthOf(first));
      played++;
    });
    expect(played).toBeGreaterThan(0);
  });

  describe('classify', () => {
    const move = '|move|p1a: Snorlax|Splash|p1a: Snorlax';
    const heroLine = '|-activate|p2a: Palafin|ability: Zero to Hero';
    const heroes = ['p2: Palafin'];

    it('identical logs are identical', () => {
      expect(classify([move, heroLine], [move, heroLine], heroes)).toEqual({ identical: true });
    });

    it('a Hero line only in the real log is set aside, for a described benched Palafin-Hero of that side only', () => {
      expect(classify([move, heroLine], [move], heroes)).toEqual({ group: 'palafin-hero-message' });
      expect(classify([heroLine, move], [move], heroes)).toEqual({ group: 'palafin-hero-message' });
      expect('unexplained' in classify([move, heroLine], [move], [])).toBe(true);
      expect('unexplained' in classify([move, heroLine], [move], ['p1: Palafin'])).toBe(true);
    });

    it('a Hero line only in the rebuilt log is unexplained', () => {
      expect('unexplained' in classify([move], [move, heroLine], heroes)).toBe(true);
    });

    it('any other extra line in either log is unexplained, and a Hero set-aside hides nothing else', () => {
      const damage = '|-damage|p2a: Palafin|50/100';
      expect(classify([move, damage], [move], heroes)).toMatchObject({ unexplained: expect.stringContaining('log line 1') });
      expect(classify([move], [move, damage], heroes)).toMatchObject({ unexplained: expect.stringContaining('log line 1') });
      expect('unexplained' in classify([move, heroLine, damage], [move], heroes)).toBe(true);
    });

    it('the Illusion hint in one log only is grouped, from either log; in both it is not set aside', () => {
      expect(classify([ILLUSION_LEVEL_HINT, move], [move])).toEqual({ group: 'illusion-level-mod-hint' });
      expect(classify([move], [ILLUSION_LEVEL_HINT, move])).toEqual({ group: 'illusion-level-mod-hint' });
      expect(classify([ILLUSION_LEVEL_HINT, move], [ILLUSION_LEVEL_HINT, move])).toEqual({ identical: true });
      expect('unexplained' in classify([ILLUSION_LEVEL_HINT, move], [move, ILLUSION_LEVEL_HINT])).toBe(true);
    });

    it('heroIdents lists only the appeared benched Palafin-Hero of each side', () => {
      const { description } = startOf(0);
      const pokemon = (p: PositionPokemon) => ({ ...p, species: 'Palafin-Hero', name: 'Palafin' });
      const [first, second, third] = description.looking.team;
      const idents = heroIdents({
        ...description,
        lookingSide: 'p2',
        looking: { ...description.looking, team: [{ ...pokemon(first as PositionPokemon), active: false, appeared: true } as never, { ...pokemon(second as PositionPokemon), active: true, appeared: true } as never, { ...pokemon(third as PositionPokemon), active: false, appeared: false } as never] },
        opposing: { ...description.opposing, team: [] },
      });
      expect(idents).toEqual(['p2: Palafin']);
      // A benched, appeared Pokémon of another species is not listed; the opposing side's appeared benched Palafin-Hero is.
      const mixed = heroIdents({
        ...description,
        lookingSide: 'p2',
        looking: { ...description.looking, team: [{ ...first as PositionPokemon, species: 'Blissey', name: 'Blissey', active: false, appeared: true } as never, { ...second as PositionPokemon, active: true } as never] },
        opposing: { ...description.opposing, team: [{ ...pokemon(third as PositionPokemon), active: false, appeared: true } as never] },
      });
      expect(mixed).toEqual(['p1: Palafin']);
    });
  });

  it('the next turn of the rebuilt battle is the real next turn: same log, same request', { timeout: SLOW }, () => {
    const unexplained: string[] = [];
    const groups: Record<string, number> = {};
    let identical = 0;
    let positions = 0;
    let game = 0;
    eachPlain(GAMES, (real, description, looking) => {
      positions++;
      const difference = nextTurnDifference(real, description, looking, game++);
      if (difference === null) {
        identical++;
        return;
      }
      if (difference.group === null) unexplained.push(`position ${positions}: ${difference.line}`);
      else groups[difference.group] = (groups[difference.group] ?? 0) + 1;
    });
    console.log(`next turn: ${positions} positions, ${identical} identical, groups ${JSON.stringify(groups)}, ${unexplained.length} unexplained`);
    // A group is a difference the description cannot carry; anything else is reported, never loosened.
    expect(unexplained).toEqual([]);
    expect(positions).toBeGreaterThan(tierSize({ smoke: 40, full: 200 }));
    // Pinned at smoke size: the sample is seeded, so these are exact (the full tier prints its own counts).
    const pinned =
      currentTier() === 'full'
        ? { positions: 4060, identical: 4055, groups: { 'illusion-level-mod-hint': 4, 'palafin-hero-message': 1 } }
        : { positions: 754, identical: 751, groups: { 'illusion-level-mod-hint': 3 } };
    expect({ positions, identical, groups }).toEqual(pinned);
    expect(identical + Object.values(groups).reduce((a, b) => a + b, 0)).toBe(positions);
  });

  it('the described stats survive the looking side switching out and back in, as in the real battle', { timeout: SLOW }, () => {
    const namesOf = (battle: SimBattle, side: SideId) => pokemonOf(moveRequestOf(battle, side)).map((p) => ({ ident: p.ident, stats: p.stats }));
    const slotOf = (battle: SimBattle, side: SideId, name: string) =>
      pokemonOf(moveRequestOf(battle, side)).findIndex((p) => String(p.ident).endsWith(`: ${name}`)) + 1;
    let checked = 0;
    const wanted = tierSize({ smoke: 8, full: 30 });
    eachPlain(GAMES, (real, description, looking) => {
      if (checked >= wanted) return;
      const copy = restore(snapshot(real));
      const rebuilt = rebuild(description);
      const active = description.looking.team.find((p) => p.active)?.name as string;
      const bench = description.looking.team.find((p) => !p.active && !p.fainted)?.name;
      if (bench === undefined) return;
      const move = (battle: SimBattle) => legalActions(battle, other(looking), 'omniscient').find((a) => a.kind === 'move');
      const rival = move(copy);
      if (rival === undefined || move(rebuilt) === undefined) return;
      const turn = (battle: SimBattle, name: string) =>
        step(battle, { [looking]: { kind: 'switch', slot: slotOf(battle, looking, name) }, [other(looking)]: rival } as StepActions);
      for (const battle of [copy, rebuilt]) turn(battle, bench);
      if (!hasMoveRequest(copy, looking) || !hasMoveRequest(rebuilt, looking)) return;
      if (!hasMoveRequest(copy, other(looking)) || !hasMoveRequest(rebuilt, other(looking))) return;
      if (legalActions(copy, looking, 'omniscient').every((a) => a.kind !== 'switch') || slotOf(copy, looking, active) < 1) return;
      // Both battles must agree: both refuse the switch back in (skip the position), or both take it. One refusing is a failure.
      const refused = [copy, rebuilt].map((battle) => {
        try {
          turn(battle, active);
          return false;
        } catch {
          return true;
        }
      });
      if (refused[0] === true && refused[1] === true) return;
      expect(refused).toEqual([false, false]);
      checked++;
      expect(namesOf(rebuilt, looking).sort((a, b) => String(a.ident).localeCompare(String(b.ident)))).toEqual(
        namesOf(copy, looking).sort((a, b) => String(a.ident).localeCompare(String(b.ident))),
      );
    });
    expect(checked).toBeGreaterThan(2);
  });

  it('findSpread reproduces the described stats, including those of a Pokémon with 0 Attack IVs', () => {
    const { real } = startOf(5);
    const battle = unwrap(real);
    const species = battle.dex.species.get('Gengar');
    // Level 80 Gengar: a spread with 0 Atk IVs and 252 SpA EVs, from the simulator's own formula.
    const set = { level: 80, nature: 'Serious', evs: { hp: 4, atk: 0, def: 0, spa: 252, spd: 0, spe: 252 }, ivs: { hp: 31, atk: 0, def: 31, spa: 31, spd: 31, spe: 31 } };
    const stats = battle.spreadModify(species.baseStats, set as never);
    const found = findSpread(battle, species, {
      name: 'Gengar',
      level: 80,
      maxHp: stats.hp,
      stats: { atk: stats.atk, def: stats.def, spa: stats.spa, spd: stats.spd, spe: stats.spe },
    });
    const again = battle.spreadModify(species.baseStats, { level: 80, nature: 'Serious', evs: found.evs, ivs: found.ivs } as never);
    expect(again).toEqual(stats);
    // The random-battle spread of an unused Attack, 0 EVs and 0 IVs, is tried third, before 252 down to 1: it is the one
    // found, not an EV that gives the same stat (here 7, the old order's first), and the search stays short.
    expect([found.evs.atk, found.ivs.atk]).toEqual([0, 0]);
    // A stat no spread gives is refused.
    expect(() =>
      findSpread(battle, species, { name: 'Gengar', level: 80, maxHp: stats.hp, stats: { atk: 9999, def: 1, spa: 1, spd: 1, spe: 1 } }),
    ).toThrow(/atk/);
  });

  it('a sleep without exact numbers draws a length of at least one turn left, the same for a seed; Rest keeps its exact numbers', () => {
    const { description } = startOf(6);
    const asleep = (exactTime?: number) => {
      const team = description.opposing.team.map((p) =>
        p.active
          ? { ...p, status: 'slp', statusBegan: description.turn, ...(exactTime !== undefined ? { statusExact: { time: exactTime, startTime: exactTime } } : {}) }
          : p,
      );
      return rebuild({ ...description, opposing: { ...description.opposing, team } });
    };
    const state = (battle: SimBattle) => team(battle, other(description.lookingSide)).find((p) => p.status === 'slp')?.statusState;
    const first = state(asleep());
    expect(first?.time).toBeGreaterThanOrEqual(1);
    expect(first).toEqual(state(asleep()));
    expect(state(asleep(3))).toMatchObject({ time: 3, startTime: 3 });
  });

  describe('a description without exactState or exact numbers', () => {
    /** The description as a player's view would give it: the hidden-state record is gone from every Pokémon. */
    const noExact = <T extends PositionPokemon>(p: T): T => {
      const { exactState: _exactState, ...rest } = p;
      return rest as T;
    };
    const viewOf = (real: SimBattle, side: SideId): PositionDescription => {
      const d = describeTruth(real, side, prngSeedOf(real));
      return { ...d, looking: { ...d.looking, team: d.looking.team.map(noExact) }, opposing: { ...d.opposing, team: d.opposing.team.map(noExact) } };
    };
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled', 'Seismic Toss', 'Soak']);
    const ditto = lines('Ditto @ Leftovers', ['Ability: Imposter'], ['Transform']);

    it('our own transformed Ditto rebuilds with the real request stats and plays the next turn identically', () => {
      const real = scripted(ditto, blissey);
      const description = viewOf(real, 'p1');
      const own = description.looking.team[0] as PositionPokemon;
      expect(own.transformedInto).toBe('Blissey');
      expect(own.baseSpecies).toBe('Ditto');
      const rebuilt = rebuild(description);
      expect(pokemonOf(moveRequestOf(rebuilt, 'p1'))).toEqual(pokemonOf(moveRequestOf(real, 'p1')));
      expect(nextTurnDifference(real, description, 'p1', 0)?.line).toBeUndefined();
    });

    // T01-3. The opposing set is a sample: its move order, and even its moves, need not be the real ones.
    it('our own transformed Ditto keeps its request slot order when the sample has other move order or lacks a copied move', () => {
      const real = scripted(ditto, blissey);
      const description = viewOf(real, 'p1');
      const withMoves = (moves: (m: readonly string[]) => string[]): PositionDescription => ({
        ...description,
        opposing: { ...description.opposing, team: description.opposing.team.map((p) => ({ ...p, set: { ...p.set, moves: moves(p.set.moves) } })) },
      });
      const realRequest = pokemonOf(moveRequestOf(real, 'p1'));
      expect(realRequest[0]?.moves).toEqual(['softboiled', 'seismictoss', 'soak']);
      const reversed = withMoves((m) => [...m].reverse());
      // Only the request is compared: the reversed sample also reorders the opposing Blissey's own slots.
      expect(pokemonOf(moveRequestOf(rebuild(reversed), 'p1'))).toEqual(realRequest);
      const lacking = rebuild(withMoves((m) => [...m].reverse().map((id) => (id === 'soak' ? 'toxic' : id))));
      expect(pokemonOf(moveRequestOf(lacking, 'p1'))).toEqual(realRequest);
      // Soak is not in the sample: its slot is made as Transform makes one, at 5 PP.
      expect(team(lacking, 'p1')[0]?.moves).toEqual(['softboiled', 'seismictoss', 'soak'].map((id) => ({ id, pp: 5, maxPp: 5 })));
    });

    it("an opposing Imposter Ditto has the real maximum HP, not the copied species'", () => {
      const real = scripted(ditto, blissey);
      const rebuilt = rebuild(viewOf(real, 'p2'));
      expect(team(rebuilt, 'p1')[0]?.maxHp).toBe(team(real, 'p1')[0]?.maxHp);
      expect(team(rebuilt, 'p1')[0]?.species).toBe('Blissey');
    });

    it('a type change keeps the changed types', () => {
      const real = scripted(blissey, blissey);
      step(real, { p1: { kind: 'move', slot: 3 }, p2: { kind: 'move', slot: 2 } });
      const description = viewOf(real, 'p2');
      const own = description.looking.team[0] as PositionPokemon;
      expect(own.types).toEqual(['Water']);
      const rebuilt = rebuild(description);
      expect(team(rebuilt, 'p2')[0]?.types).toEqual(['Water']);
      expect(nextTurnDifference(real, description, 'p2', 1)?.line).toBeUndefined();
    });

    it("Double Shock's '???' type is accepted and kept", () => {
      const pawmot = lines('Pawmot @ Leftovers', ['Ability: Volt Absorb'], ['Double Shock', 'Close Combat']);
      const ferrothorn = lines('Ferrothorn @ Leftovers', ['Ability: Iron Barbs'], ['Iron Defense']);
      const real = scripted(pawmot, ferrothorn);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const description = viewOf(real, 'p1');
      const own = description.looking.team[0] as PositionPokemon;
      expect(own.types).toEqual(['???', 'Fighting']);
      expect(team(rebuild(description), 'p1')[0]?.types).toEqual(['???', 'Fighting']);
      expect(nextTurnDifference(real, description, 'p1', 1)?.line).toBeUndefined();
    });

    describe("Supreme Overlord's count", () => {
      const magikarp = lines('Magikarp', ['Ability: Swift Swim'], ['Splash']);
      const kingambit = lines('Kingambit @ Leftovers', ['Ability: Supreme Overlord'], ['Iron Head', 'Kowtow Cleave']);
      const garchomp = lines('Garchomp @ Leftovers', ['Ability: Rough Skin'], ['Earthquake']);
      /** Magikarp faints to Earthquake and Kingambit comes in with one fallen ally: p1 is looking, the count given or not. */
      const overlord = (fallen: number | undefined): { real: SimBattle; description: PositionDescription } => {
        const real = scripted(`${magikarp}\n\n${kingambit}`, garchomp);
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
        step(real, { p1: { kind: 'switch', slot: 2 } });
        const d = viewOf(real, 'p1');
        const listed = d.looking.team.map((p) => (p.active ? { ...p, ...(fallen !== undefined && { fallen }) } : p));
        return { real, description: { ...d, looking: { ...d.looking, team: listed } } };
      };

      it('is set from the description, so the next turn is the real one', () => {
        const { real, description } = overlord(1);
        expect(team(real, 'p1')[0]?.abilityState).toMatchObject({ fallen: 1 });
        expect(team(rebuild(description), 'p1')[0]?.abilityState).toMatchObject({ fallen: 1 });
        expect(nextTurnDifference(real, description, 'p1', 2)?.line).toBeUndefined();
      });

      it('is 0 when the description gives none, and then the next turn is not the real one', () => {
        const { real, description } = overlord(undefined);
        expect(team(rebuild(description), 'p1')[0]?.abilityState['fallen']).toBeUndefined();
        expect(nextTurnDifference(real, description, 'p1', 3)).not.toBeNull();
      });

      it('is refused out of 1 to 5, on a bench Pokémon, or without Supreme Overlord', () => {
        expect(() => rebuild(overlord(0).description)).toThrow(/from 1 to 5/);
        expect(() => rebuild(overlord(6).description)).toThrow(/from 1 to 5/);
        expect(() => rebuild(overlord(1.5).description)).toThrow(/from 1 to 5/);
        const { description } = overlord(1);
        const benched = overlord(undefined).description.looking.team.map((p) => (p.active ? p : { ...p, fallen: 1 }));
        expect(() => rebuild({ ...description, looking: { ...description.looking, team: benched } })).toThrow(/not active but has fallen/);
        const other = description.looking.team.map((p) => (p.active ? { ...p, ability: 'pressure' } : p));
        expect(() => rebuild({ ...description, looking: { ...description.looking, team: other } })).toThrow(/its ability is pressure/);
      });
    });

    it('an Aegislash in Blade forme returns to Shield when it switches out', () => {
      const aegislash = lines('Aegislash @ Leftovers', ['Ability: Stance Change'], ['Shadow Ball', "King's Shield"]);
      const real = scripted(`${aegislash}\n\n${blissey}`, blissey);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const description = viewOf(real, 'p1');
      expect((description.looking.team[0] as PositionPokemon).species).toBe('Aegislash-Blade');
      const rebuilt = rebuild(description);
      const out = { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 1 } } as StepActions;
      step(rebuilt, out);
      step(real, out);
      const shield = (b: SimBattle) => team(b, 'p1').find((p) => p.name === 'Aegislash')?.species;
      expect(shield(real)).toBe('Aegislash');
      expect(shield(rebuilt)).toBe('Aegislash');
    });

    // T01-4. Sleep Clause skips a sleeper whose sleep it gave itself (Rest); one with any other source blocks the next sleep.
    it('a benched sleeper from Rest does not count for Sleep Clause; one put to sleep by the foe does', () => {
      const snorlax = lines('Snorlax', ['Ability: Thick Fat'], ['Body Slam']);
      const blissey = lines('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled']);
      const amoonguss = lines('Amoonguss', ['Ability: Regenerator'], ['Spore', 'Protect']);
      const real = create({ format: RANDOM, seed: seed4(21), teams: { p1: importTeam(`${snorlax}\n\n${blissey}`), p2: importTeam(amoonguss) } });
      // A random battle has no team preview: this plays turn 1, with no one put to sleep.
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
      expect(team(real, 'p1').map((p) => p.status)).toEqual(['', '']);
      const d = viewOf(real, 'p1');
      const benchAsleep = (edit: Partial<PositionPokemon>): PositionDescription => ({
        ...d,
        looking: { ...d.looking, team: d.looking.team.map((p) => (p.active ? p : ({ ...p, status: 'slp', statusBegan: null, ...edit } as typeof p))) },
      });
      const sporedStatus = (description: PositionDescription) => {
        const rebuilt = rebuild(description);
        step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
        return { status: team(rebuilt, 'p1').find((p) => p.name === 'Snorlax')?.status, log: logOf(rebuilt).join('\n') };
      };
      const rested = sporedStatus(benchAsleep({ statusSource: 'rest' }));
      expect(rested.status, rested.log).toBe('slp');
      const foe = sporedStatus(benchAsleep({}));
      expect(foe.status, foe.log).toBe('');
    });

    describe('sleep', () => {
      const sleeper = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Rest', 'Seismic Toss']);
      const asleep = (real: SimBattle, edit: Partial<PositionPokemon>, seed?: number): PositionDescription => {
        const d = viewOf(real, 'p1');
        const team = d.looking.team.map((p) => {
          if (!p.active) return p;
          const { statusExact: _statusExact, ...rest } = p;
          return { ...rest, ...edit } as typeof p;
        });
        return { ...d, ...(seed !== undefined ? { seed: seed4(seed) } : {}), looking: { ...d.looking, team } };
      };

      it('a Rest has 3 turns at the next request, rebuilt without exact numbers, and plays the next turn identically', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        expect(team(real, 'p1')[0]?.statusState).toMatchObject({ time: 3, startTime: 3 });
        const description = asleep(real, { statusSource: 'rest', statusBegan: statusOf(real).turn - 1 });
        const rebuilt = rebuild(description);
        expect(team(rebuilt, 'p1')[0]?.statusState).toMatchObject({ time: 3, startTime: 3 });
        expect(nextTurnDifference(real, description, 'p1', 2)?.line).toBeUndefined();
        // With the tries given (none yet) and with them left out, the next request shows 3 turns.
        const given = asleep(real, { statusSource: 'rest', statusBegan: statusOf(real).turn - 1, statusAttempts: 0 });
        expect(team(rebuild(given), 'p1')[0]?.statusState).toMatchObject({ time: 3, startTime: 3 });
        const { statusAttempts: _statusAttempts, ...rest } = given.looking.team[0] as LookingPokemon;
        const left = { ...given, looking: { ...given.looking, team: [rest as LookingPokemon, ...given.looking.team.slice(1)] } };
        expect(team(rebuild(left), 'p1')[0]?.statusState).toMatchObject({ time: 3, startTime: 3 });
      });

      it('an Early Bird sleeper that has tried once has the time the simulator has, and describeTruth counts the tries, not the drop', () => {
        const dodrio = lines('Dodrio @ Leftovers', ['Ability: Early Bird'], ['Tri Attack', 'Protect']);
        const breloom = lines('Breloom @ Leftovers', ['Ability: Technician'], ['Spore', 'Seed Bomb']);
        const real = scripted(dodrio, breloom);
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
        expect(team(real, 'p1')[0]?.status).toBe('slp');
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const state = team(real, 'p1')[0]?.statusState;
        expect(team(real, 'p1')[0]?.status).toBe('slp');
        const description = asleep(real, {});
        expect((description.looking.team[0] as PositionPokemon).statusAttempts).toBe(1);
        expect((state?.startTime ?? 0) - (state?.time ?? 0)).toBe(2);
        const rebuilt = rebuild(description);
        // After one try an Early Bird holder has lost 2 of a length of 3 or 4 (2 is drawn from 2..4 and 2 less than 2 would have woken it).
        expect([1, 2]).toContain(state?.time);
        expect([3, 4]).toContain(state?.startTime);
        const time = team(rebuilt, 'p1')[0]?.statusState;
        expect([1, 2]).toContain(time?.time);
        expect((time?.startTime ?? 0) - (time?.time ?? 0)).toBe(2);
      });

      it('a Rest sleeper far enough past its Rest with no tries given has its tries capped at 2, so it is accepted with 1 turn left', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const d = asleep(real, { statusSource: 'rest', statusBegan: 0 });
        const { statusAttempts: _statusAttempts, ...rest } = d.looking.team[0] as LookingPokemon;
        const description = { ...d, turn: 5, looking: { ...d.looking, team: [rest as LookingPokemon, ...d.looking.team.slice(1)] } };
        expect(team(rebuild(description), 'p1')[0]?.statusState).toMatchObject({ time: 1, startTime: 3 });
      });

      it('a recharge turn is no try: a sleeper in play since before it fell asleep, 4 certain turns and no tries given, is accepted with 1 turn left', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const d = asleep(real, { status: 'slp', statusBegan: 0, enteredTurn: 0 });
        const { statusAttempts: _statusAttempts, statusSource: _statusSource, ...rest } = d.looking.team[0] as LookingPokemon;
        const description = { ...d, turn: 5, looking: { ...d.looking, team: [rest as LookingPokemon, ...d.looking.team.slice(1)] } };
        expect(team(rebuild(description), 'p1')[0]?.statusState).toMatchObject({ time: 1, startTime: 4 });
      });

      it('a Rest sleeper that was benched for turns and came back with no tries given is accepted, and so is one in play the whole time (its tries capped)', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const noTries = (edit: Partial<PositionPokemon>): PositionDescription => {
          const d = asleep(real, { statusSource: 'rest', ...edit });
          const { statusAttempts: _statusAttempts, ...rest } = d.looking.team[0] as LookingPokemon;
          return { ...d, turn: 5, looking: { ...d.looking, team: [rest as LookingPokemon, ...d.looking.team.slice(1)] } };
        };
        const back = rebuild(noTries({ statusBegan: 0, enteredTurn: 4 }));
        expect(team(back, 'p1')[0]?.statusState).toMatchObject({ startTime: 3 });
        expect(team(rebuild(noTries({ statusBegan: 0, enteredTurn: 0 })), 'p1')[0]?.statusState).toMatchObject({ time: 1, startTime: 3 });
      });

      it('an ordinary sleeper that switched in after it fell asleep has its first try on the turn after it came in, so 3 tries are accepted and 4 are capped at 3', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const ordinary = (turn: number): PositionDescription => {
          const d = asleep(real, { status: 'slp', statusBegan: 0, enteredTurn: 1 });
          const { statusAttempts: _statusAttempts, statusSource: _statusSource, ...rest } = d.looking.team[0] as LookingPokemon;
          return { ...d, turn, looking: { ...d.looking, team: [rest as LookingPokemon, ...d.looking.team.slice(1)] } };
        };
        // Turn 5 is 4 turns after it came in: 3 tries, so it is still asleep with 1 or 2 turns left.
        const accepted = team(rebuild(ordinary(5)), 'p1')[0]?.statusState;
        expect(accepted?.time).toBeGreaterThanOrEqual(1);
        expect([4, 5]).toContain(accepted?.startTime);
        // Turn 6 is 5 turns after it came in: 4 certain turns, but it is described asleep, so some were no try (a recharge): capped at 3.
        expect(team(rebuild(ordinary(6)), 'p1')[0]?.statusState).toMatchObject({ time: 1, startTime: 4 });
      });

      it('a Rest that has been tried once has 2 turns left; more tries than it can have are refused', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 2 } });
        const once = rebuild(asleep(real, { statusSource: 'rest', statusAttempts: 1 }, 1));
        expect(team(once, 'p1')[0]?.statusState).toMatchObject({ time: 2, startTime: 3 });
        expect(() => rebuild(asleep(real, { statusSource: 'rest', statusAttempts: 3 }, 1))).toThrow(/woken/);
      });

      it('a sleeper that tried to move twice has its length drawn from the range that excludes the tries already made', () => {
        const real = scripted(sleeper, blissey);
        step(real, { p1: { kind: 'move', slot: 2 }, p2: { kind: 'move', slot: 2 } });
        const starts = new Set<number>();
        for (let n = 1; n <= 40; n++) {
          const state = team(rebuild(asleep(real, { status: 'slp', statusAttempts: 2, statusBegan: 0 }, n)), 'p1')[0]?.statusState;
          expect(state?.time).toBeGreaterThanOrEqual(1);
          expect((state?.startTime ?? 0) - (state?.time ?? 0)).toBe(2);
          starts.add(state?.startTime ?? 0);
        }
        expect([...starts].sort()).toEqual([3, 4]);
        // Known tries win over the turns since it fell asleep.
        const known = team(rebuild(asleep(real, { status: 'slp', statusAttempts: 0, statusBegan: 0 }, 1)), 'p1')[0]?.statusState;
        expect(known?.startTime).toBe(known?.time);
      });
    });
  });

  it('a Terastallized Ogerpon, and an Aegislash in Blade forme, rebuild with their formes, and play the same next turn', () => {
    const ogerpon = lines('Ogerpon-Wellspring @ Wellspring Mask', ['Ability: Water Absorb', 'Tera Type: Water', 'Level: 50'], ['Ivy Cudgel', 'Swords Dance']);
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const aegislash = lines('Aegislash @ Leftovers', ['Ability: Stance Change'], ['Shadow Ball', "King's Shield"]);
    const cases = [
      { real: scripted(ogerpon, blissey), actions: { p1: { kind: 'move', slot: 2, modifier: 'terastallize' }, p2: { kind: 'move', slot: 1 } } as StepActions, tera: true },
      { real: scripted(aegislash, blissey), actions: { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } } as StepActions, tera: false },
    ];
    cases.forEach(({ real, actions, tera }, i) => {
      step(real, actions);
      const description = describeTruth(real, 'p1', prngSeedOf(real));
      const active = description.looking.team[0] as PositionPokemon;
      if (tera) expect(active.terastallized).toBe('Water');
      else expect(active.species, logOf(real).join('\n')).toBe('Aegislash-Blade');
      expect(active.baseSpecies).toBe(tera ? 'Ogerpon-Wellspring-Tera' : 'Aegislash');
      const rebuilt = rebuild(description);
      expect(team(rebuilt, 'p1').map((p) => stateOf(p, true))).toEqual(team(real, 'p1').map((p) => stateOf(p, true)));
      expect(pokemonOf(moveRequestOf(rebuilt, 'p1'))).toEqual(pokemonOf(moveRequestOf(real, 'p1')));
      expect(nextTurnDifference(real, description, 'p1', i)?.line).toBeUndefined();
    });
  });

  // T01-2. The opposing side's maximum HP is computed, so a permanent forme with other base HP must give its own.
  // Terapagos-Stellar is packed as Terapagos-Terastal (95 base HP, Stellar 160); Zygarde-Complete (216, Zygarde 108)
  // is packed as itself, and guards that a permanent forme reached without Terastallizing keeps its maximum.
  it('an opposing Terapagos-Stellar and Zygarde-Complete rebuild with the maximum HP of their permanent forme', () => {
    const terapagos = lines('Terapagos', ['Ability: Tera Shift', 'Tera Type: Stellar'], ['Calm Mind']);
    const zygarde = lines('Zygarde', ['Ability: Power Construct', 'Level: 10'], ['Coil']);
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const kingambit = lines('Kingambit', ['Ability: Defiant'], ['False Swipe']);
    const cases = [
      { real: scripted(terapagos, blissey), actions: { p1: { kind: 'move', slot: 1, modifier: 'terastallize' }, p2: { kind: 'move', slot: 1 } } as StepActions, species: 'Terapagos-Stellar', full: true },
      { real: scripted(zygarde, kingambit), actions: { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } } as StepActions, species: 'Zygarde-Complete', full: false },
    ];
    for (const { real, actions, species, full } of cases) {
      const before = team(real, 'p1')[0]!.maxHp;
      step(real, actions);
      const truth = team(real, 'p1')[0]!;
      expect(truth.species, logOf(real).join('\n')).toBe(species);
      expect(truth.maxHp).toBeGreaterThan(before);
      const rebuilt = team(rebuild(describeTruth(real, 'p2', prngSeedOf(real))), 'p1')[0]!;
      expect(rebuilt.species).toBe(species);
      expect(rebuilt.maxHp).toBe(truth.maxHp);
      // At full HP the shown 100% gives the HP exactly; below it, the rebuilt HP is the middle of the shown range.
      if (full) expect(rebuilt.hp).toBe(truth.hp);
    }
  });

  describe('effects', () => {
    const effect = (id: string, exact: EffectTruth = {}, extra: Partial<PositionEffect> = {}): PositionEffect => ({ id, began: null, exact, ...extra });
    // A choice item keeps a choice lock (the simulator drops the lock of a holder that has none).
    const withEffects = (d: PositionDescription, effects: PositionEffect[]): PositionDescription => ({
      ...d,
      looking: { ...d.looking, team: d.looking.team.map((p) => (p.active ? { ...p, effects, item: 'choiceband' } : p)) },
    });
    const activeMoves = (d: PositionDescription) => (d.looking.team.find((p) => p.active) as PositionDescription['looking']['team'][number]).moves;
    const volatiles = (b: SimBattle, side: SideId) => truthOf(b).sides[side].active?.volatiles ?? {};
    const enabled = (b: SimBattle) =>
      ((moveRequestOf(b, 'p1')['active'] as { moves: { id: string; disabled?: boolean }[] }[])[0]?.moves ?? []).filter((m) => !m.disabled).map((m) => m.id);
    const playOn = (b: SimBattle, n: number) => step(b, randomActions(b, mulberry32(n)));
    const blissey = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Soft-Boiled']);

    it('Encore: the rebuilt side may only choose the encored move', () => {
      const d = startOf(3).description;
      const move = activeMoves(d)[1]?.id as string;
      const rebuilt = rebuild(withEffects(d, [effect('encore', { duration: 3, move })]));
      expect(volatiles(rebuilt, 'p1')['encore']).toMatchObject({ duration: 3, move });
      expect(enabled(rebuilt)).toEqual([move]);
    });

    it('a choice lock, a locked move and a two-turn move each leave one move to choose', () => {
      const d = startOf(3).description;
      const move = activeMoves(d)[1]?.id as string;
      for (const id of ['choicelock', 'lockedmove', 'twoturnmove']) {
        const rebuilt = rebuild(withEffects(d, [effect(id, { move, duration: 2 })]));
        expect(volatiles(rebuilt, 'p1')[id], id).toMatchObject({ move });
        expect(enabled(rebuilt), id).toEqual([move]);
        expect(unwrap(rebuilt).effect.id, id).toBe('');
        playOn(rebuilt, 1);
      }
    });

    it('a Substitute, Leech Seed, Taunt and confusion are on the rebuilt Pokémon', () => {
      const d = startOf(3).description;
      const maxHp = (d.looking.team.find((p) => p.active) as { maxHp: number }).maxHp;
      const rebuilt = rebuild(withEffects(d, [effect('substitute'), effect('leechseed'), effect('taunt', { duration: 2 }), effect('confusion')]));
      const v = volatiles(rebuilt, 'p1');
      expect(v['substitute']?.hp).toBe(Math.floor(maxHp / 4));
      expect(v['leechseed']).toBeDefined();
      expect(v['taunt']?.duration).toBe(2);
      expect(v['confusion']?.time).toBeGreaterThanOrEqual(1);
      expect(volatiles(rebuild(withEffects(d, [effect('confusion')])), 'p1')['confusion']?.time).toBe(v['confusion']?.time);
      // In play: the seeded Pokémon is drained at the end of the turn.
      const seeded = rebuild(withEffects(d, [effect('leechseed')]));
      step(seeded, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(logOf(seeded).some((line) => line.includes('[from] Leech Seed'))).toBe(true);
    });

    it("two layers of Spikes hurt a Pokémon that switches in by the simulator's amount", () => {
      const snorlax = lines('Snorlax @ Choice Band', ['Ability: Immunity'], ['Body Slam']);
      const real = scripted(`${blissey}\n\n${snorlax}`, blissey);
      const d = describeTruth(real, 'p1', seed4(5));
      const rebuilt = rebuild({ ...d, looking: { ...d.looking, conditions: [{ id: 'spikes', began: null, layers: 2 }] } });
      expect(truthOf(rebuilt).sides.p1.conditions['spikes']?.layers).toBe(2);
      step(rebuilt, { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 1 } });
      const hurt = truthOf(rebuilt).sides.p1.active;
      expect(hurt?.name).toBe('Snorlax');
      expect(hurt?.maxHp).toBeGreaterThan(0);
      expect((hurt?.maxHp ?? 0) - (hurt?.hp ?? 0)).toBe(Math.floor((hurt?.maxHp ?? 0) / 6));
    });

    it('a screen that began on turn 3 has the turns left that the simulator would give it at turn 5', () => {
      const d = startOf(3).description;
      const rebuilt = rebuild({ ...d, turn: 5, looking: { ...d.looking, conditions: [{ id: 'reflect', began: 3 }] } });
      expect(truthOf(rebuilt).sides.p1.conditions['reflect']?.duration).toBe(3);
      // Past 5 turns it can only be a screen a Light Clay holder set (8 turns); past 8 it is a description error.
      const at = (turn: number) => rebuild({ ...d, turn, looking: { ...d.looking, conditions: [{ id: 'reflect', began: 3 }] } });
      expect(truthOf(at(9)).sides.p1.conditions['reflect']?.duration).toBe(2);
      expect(() => at(12)).toThrow(/reflect/);
    });

    it('weather, terrain and Trick Room carry their durations', () => {
      const d = startOf(3).description;
      const rebuilt = rebuild({
        ...d,
        turn: 3,
        weather: { id: 'raindance', began: null, exact: { duration: 3 } },
        terrain: { id: 'grassyterrain', began: 2 },
        field: [{ id: 'trickroom', began: 1 }],
      });
      const truth = truthOf(rebuilt);
      expect(truth.weather).toMatchObject({ id: 'raindance', duration: 3 });
      expect(truth.terrain).toMatchObject({ id: 'grassyterrain', duration: 4 });
      expect(truth.field['trickroom']?.duration).toBe(3);
      playOn(rebuilt, 2);
      expect(logOf(rebuilt).some((line) => line.startsWith('|-weather|RainDance|[upkeep]'))).toBe(true);
      expect(truthOf(rebuilt).weather?.duration).toBe(2);
    });

    it('a Pokémon that has transformed has the copied stats, moves and types, and plays the same next turn', () => {
      const ditto = lines('Ditto @ Leftovers', ['Ability: Imposter'], ['Transform']);
      const real = scripted(ditto, blissey);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const description = describeTruth(real, 'p1', prngSeedOf(real));
      expect(description.looking.team[0]?.transformedInto).toBe('Blissey');
      const rebuilt = rebuild(description);
      expect(team(rebuilt, 'p1').map((p) => stateOf(p, true))).toEqual(team(real, 'p1').map((p) => stateOf(p, true)));
      expect(truthOf(rebuilt).sides.p1.active).toMatchObject({ transformed: true, stats: truthOf(real).sides.p1.active?.stats });
      expect(pokemonOf(moveRequestOf(rebuilt, 'p1'))).toEqual(pokemonOf(moveRequestOf(real, 'p1')));
      expect(nextTurnDifference(real, description, 'p1', 3)?.line).toBeUndefined();
    });

    it('a Pokémon that transformed turns ago has its copied types as its apparent type, so no typechange is printed at the next end of turn', () => {
      const real = scripted(lines('Ditto @ Leftovers', ['Ability: Imposter'], ['Transform']), blissey);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const description = describeTruth(real, 'p1', prngSeedOf(real));
      expect(description.looking.team[0]?.transformedInto).toBe('Blissey');
      // The copied Pokémon has since Terastallized, which leaves its own apparent type as the Tera type: the copy must not take that.
      const teraed = { ...description, opposing: { ...description.opposing, teraUsed: true, team: description.opposing.team.map((p) => (p.active ? { ...p, terastallized: 'Fighting' } : p)) } };
      const rebuilt = rebuild(teraed);
      const before = logOf(rebuilt).length;
      step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(logOf(rebuilt).slice(before).some((line) => line.includes('typechange'))).toBe(false);
      expect(nextTurnDifference(real, description, 'p1', 3)?.line).toBeUndefined();
    });

    it('a transformed Pokémon that has Terastallized keeps its Tera type as its apparent type', () => {
      const real = scripted(lines('Ditto @ Leftovers', ['Ability: Imposter', 'Tera Type: Fire'], ['Transform']), blissey);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      step(real, { p1: { kind: 'move', slot: 1, modifier: 'terastallize' }, p2: { kind: 'move', slot: 1 } });
      const description = describeTruth(real, 'p1', prngSeedOf(real));
      expect(description.looking.team[0]?.transformedInto).toBe('Blissey');
      expect(description.looking.team[0]?.terastallized).toBe('Fire');
      const rebuilt = rebuild(description);
      const apparent = (b: SimBattle) => unwrap(b).getSide('p1').active[0]?.apparentType;
      expect(apparent(real)).toBe('Fire');
      expect(apparent(rebuilt)).toBe(apparent(real));
      expect(nextTurnDifference(real, description, 'p1', 3)?.line).toBeUndefined();
    });

    it('a species the format does not have throws SimulatorError', () => {
      const d = startOf(3).description;
      const bad = { ...d, looking: { ...d.looking, team: d.looking.team.map((p) => (p.active ? { ...p, species: 'Notamon' } : p)) } };
      expect(() => rebuild(bad)).toThrow(SimulatorError);
    });

    it('a state rebuild does not know how to set throws SimulatorError, and one unknown effect among known ones still throws', () => {
      const d = startOf(3).description;
      const bad = effect('notaneffect');
      expect(() => rebuild(withEffects(d, [bad]))).toThrow(/notaneffect/);
      expect(() => rebuild(withEffects(d, [effect('taunt', { duration: 2 }), bad, effect('leechseed')]))).toThrow(/notaneffect/);
      expect(() => rebuild({ ...d, looking: { ...d.looking, conditions: [bad] } })).toThrow(/notaneffect/);
      expect(() => rebuild({ ...d, opposing: { ...d.opposing, slotConditions: [effect('spikes')] } })).toThrow(/spikes/);
      expect(() => rebuild({ ...d, opposing: { ...d.opposing, conditions: [effect('taunt')] } })).toThrow(/taunt/);
      expect(() => rebuild({ ...d, weather: { id: 'desolateland', began: null } })).toThrow(/desolateland/);
      expect(() => rebuild({ ...d, terrain: { id: 'raindance', began: null } })).toThrow(/raindance/);
      expect(() => rebuild({ ...d, field: [{ id: 'notaneffect', began: null }] })).toThrow(/notaneffect/);
      expect(() => rebuild({ ...d, looking: { ...d.looking, conditions: [{ id: 'spikes', began: null, layers: 4 }] } })).toThrow(/layers/);
      const bench = d.looking.team.map((p) => (p.active ? p : { ...p, effects: [effect('taunt')] }));
      if (bench.some((p) => !p.active)) expect(() => rebuild({ ...d, looking: { ...d.looking, team: bench } })).toThrow(SimulatorError);
      expect(() =>
        rebuild({ ...d, looking: { ...d.looking, team: d.looking.team.map((p) => (p.active ? { ...p, transformedInto: 'Pikachu' } : p)) } }),
      ).toThrow(/transformed/);
    });

    it('every effect id in REBUILD_EFFECTS can be set and leaves the new battle without a half-started effect', { timeout: SLOW }, () => {
      const d = startOf(3).description;
      const move = activeMoves(d)[0]?.id as string;
      const sets = {
        weather: ['hail', 'raindance', 'sandstorm', 'snowscape', 'sunnyday'],
        terrain: ['electricterrain', 'grassyterrain', 'mistyterrain', 'psychicterrain'],
        field: ['fairylock', 'gravity', 'iondeluge', 'magicroom', 'mudsport', 'trickroom', 'watersport', 'wonderroom'],
        side: ['auroraveil', 'lightscreen', 'luckychant', 'mist', 'reflect', 'safeguard', 'spikes', 'stealthrock', 'stickyweb', 'tailwind', 'toxicspikes'],
        slot: ['futuremove', 'healingwish', 'lunardance', 'revivalblessing', 'wish'],
      };
      for (const id of REBUILD_EFFECTS) {
        const placed = effect(id, id === 'partiallytrapped' ? { source: 'wrap' } : id === 'futuremove' ? { endingTurn: d.turn } : {}, { move: id === 'futuremove' ? 'futuresight' : move });
        let description: PositionDescription;
        let truth: (b: SimBattle) => Record<string, unknown>;
        if (sets.weather.includes(id)) [description, truth] = [{ ...d, weather: placed }, (b) => ({ [id]: truthOf(b).weather?.id === id ? 1 : undefined })];
        else if (sets.terrain.includes(id)) [description, truth] = [{ ...d, terrain: placed }, (b) => ({ [id]: truthOf(b).terrain?.id === id ? 1 : undefined })];
        else if (sets.field.includes(id)) [description, truth] = [{ ...d, field: [placed] }, (b) => truthOf(b).field];
        else if (sets.side.includes(id)) [description, truth] = [{ ...d, looking: { ...d.looking, conditions: [placed] } }, (b) => truthOf(b).sides.p1.conditions];
        else if (sets.slot.includes(id)) [description, truth] = [{ ...d, looking: { ...d.looking, slotConditions: [placed] } }, (b) => truthOf(b).sides.p1.slotConditions];
        else [description, truth] = [withEffects(d, [placed]), (b) => volatiles(b, 'p1')];
        const rebuilt = rebuild(description);
        expect(truth(rebuilt)[id], id).toBeDefined();
        expect(unwrap(rebuilt).effect.id, id).toBe('');
        // A commanded Pokémon must pass, and a Revival Blessing slot asks for a revival when anything switches in, so neither is played on.
        if (id !== 'commanded' && id !== 'revivalblessing') expect(() => playOn(rebuilt, 4), id).not.toThrow();
      }
    });

    /** What the description carries of the effects and the transform, as a plain value: numbers by id, and the order each started in. */
    function carried(battle: SimBattle) {
      const sets = (effects: Readonly<Record<string, EffectTruth>>) => ({
        byId: Object.fromEntries(Object.entries(effects).map(([id, { order: _order, ...rest }]) => [id, rest])),
        order: Object.entries(effects).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0)).map(([id]) => id),
      });
      const t = truthOf(battle);
      const field = (e: ({ id: string } & EffectTruth) | null) => (e === null ? null : sets({ [e.id]: e }));
      return {
        weather: field(t.weather),
        terrain: field(t.terrain),
        field: sets(t.field),
        sides: SIDES.map((side) => ({
          conditions: sets(t.sides[side].conditions),
          slotConditions: sets(t.sides[side].slotConditions),
          active: t.sides[side].active === null ? null : {
            volatiles: sets(t.sides[side].active.volatiles),
            transformed: t.sides[side].active.transformed,
            transformedInto: t.sides[side].active.transformedInto,
            species: t.sides[side].active.species,
            types: t.sides[side].active.types,
            stats: t.sides[side].active.stats,
            boosts: t.sides[side].active.boosts,
          },
        })),
      };
    }

    it('at every position of the seeded games the rebuilt effects, transform and boosts equal the real ones', { timeout: SLOW }, () => {
      const seen: Record<string, number> = {};
      const count = eachPlain(GAMES, (real, description) => {
        const rebuilt = rebuild(description);
        expect(carried(rebuilt)).toEqual(carried(real));
        for (const p of [...description.looking.team, ...description.opposing.team]) for (const e of p.effects) seen[e.id] = (seen[e.id] ?? 0) + 1;
      });
      console.log(`carried effects: ${count} positions, volatiles ${JSON.stringify(seen)}`);
      expect(Object.keys(seen).length).toBeGreaterThan(5);
    });

    // ---- Effects as a player's view gives them: `began` known, no `exact` (fix round 1) ----
    const bare = (id: string, began: number | null, extra: Partial<PositionEffect> = {}): PositionEffect => ({ id, began, ...extra });
    const at6 = (d: PositionDescription): PositionDescription => ({ ...d, turn: 6 });

    it('a wish whose wisher is benched heals the active Pokémon of the side', () => {
      const wisher = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Wish']);
      const snorlax = lines('Snorlax @ Choice Band', ['Ability: Immunity'], ['Splash']);
      const real = scripted(`${wisher}\n\n${snorlax}`, blissey);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const d = describeTruth(real, 'p1', prngSeedOf(real));
      expect(d.looking.slotConditions[0]?.id).toBe('wish');
      const team = d.looking.team.map((p) => {
        if (p.name === 'Snorlax') return { ...p, active: true, enteredTurn: d.turn, hp: { numerator: 100, denominator: p.maxHp } };
        return { ...p, active: false };
      });
      const rebuilt = rebuild({ ...d, looking: { ...d.looking, team } });
      expect(truthOf(rebuilt).sides.p1.active?.name).toBe('Snorlax');
      step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(logOf(rebuilt).some((line) => line.startsWith('|-heal|p1a: Snorlax|') && line.includes('Wish'))).toBe(true);
    });

    it('Outrage and Protect at a request: the simulator holds duration 1, and a rebuild without exact numbers holds the same', () => {
      const snorlax = lines('Snorlax @ Leftovers', ['Ability: Immunity'], ['Splash']);
      const dragonite = lines('Dragonite @ Leftovers', ['Ability: Inner Focus'], ['Outrage']);
      const protector = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Protect']);
      const bareOf = (d: PositionDescription, side: 'looking' | 'opposing'): PositionDescription => ({
        ...d,
        [side]: {
          ...d[side],
          team: d[side].team.map((p) => ({ ...p, effects: p.effects.map((e) => ({ id: e.id, began: d.turn - 1, ...(e.exact?.move !== undefined ? { move: e.exact.move } : {}) })) })),
        },
      });
      const rampage = scripted(dragonite, snorlax);
      step(rampage, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(truthOf(rampage).sides.p1.active?.volatiles['lockedmove']?.duration).toBe(1);
      const locked = truthOf(rebuild(bareOf(describeTruth(rampage, 'p1', prngSeedOf(rampage)), 'looking'))).sides.p1.active?.volatiles['lockedmove'];
      expect(locked?.duration).toBe(1);
      expect(locked?.trueDuration).toBeGreaterThanOrEqual(1);
      const protecting = scripted(snorlax, protector);
      step(protecting, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(truthOf(protecting).sides.p2.active?.volatiles['stall']?.duration).toBe(1);
      const stall = truthOf(rebuild(bareOf(describeTruth(protecting, 'p1', prngSeedOf(protecting)), 'opposing'))).sides.p2.active?.volatiles['stall'];
      expect(stall?.duration).toBe(1);
    });

    it('a charging move at a request: the simulator holds duration 1 on twoturnmove and the move volatile, and a rebuild without exact numbers holds the same', () => {
      const snorlax = lines('Snorlax @ Leftovers', ['Ability: Immunity'], ['Splash']);
      const flyer = lines('Dragonite @ Leftovers', ['Ability: Inner Focus'], ['Fly']);
      const real = scripted(flyer, snorlax);
      step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const held = truthOf(real).sides.p1.active?.volatiles;
      expect(held?.['twoturnmove']).toBeDefined();
      expect(held?.['fly']).toBeDefined();
      const d = describeTruth(real, 'p1', prngSeedOf(real));
      const bareD: PositionDescription = {
        ...d,
        looking: {
          ...d.looking,
          team: d.looking.team.map((p) => ({ ...p, effects: p.effects.map((e) => ({ id: e.id, began: d.turn - 1, ...(e.exact?.move !== undefined ? { move: e.exact.move } : {}) })) })),
        },
      };
      const rebuilt = truthOf(rebuild(bareD)).sides.p1.active?.volatiles;
      expect(rebuilt?.['twoturnmove']?.duration).toBe(held?.['twoturnmove']?.duration);
      expect(rebuilt?.['fly']?.duration).toBe(held?.['fly']?.duration);
    });

    it('a rampage seen k turns after it began rebuilds without exact numbers, for k of 1, 2 and 3', () => {
      const d = at6(startOf(3).description);
      const move = activeMoves(d)[1]?.id as string;
      for (const k of [1, 2, 3]) {
        const rebuilt = rebuild(withEffects(d, [bare('lockedmove', 6 - k, { move })]));
        expect(volatiles(rebuilt, 'p1')['lockedmove'], `k=${k}`).toMatchObject({ duration: 1, move });
        expect(() => playOn(rebuilt, 3), `k=${k}`).not.toThrow();
      }
    });

    it('a pending Future Sight on a Dark type shows the immunity in the real and in the rebuilt next turn, from exact and from the turn it began', () => {
      const user = lines('Blissey @ Leftovers', ['Ability: Natural Cure'], ['Future Sight']);
      const dark = lines('Umbreon @ Leftovers', ['Ability: Synchronize'], ['Moonlight']);
      const real = scripted(user, dark);
      // Used on turn 1, it is due at the end of turn 3 (the simulator's endingTurn is 2, and it hits when the turn before has reached it).
      for (let turn = 1; turn <= 2; turn++) step(real, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      const d = describeTruth(real, 'p1', prngSeedOf(real));
      expect(d.turn).toBe(3);
      expect(nextTurnDifference(real, d, 'p1', 3)?.line).toBeUndefined();
      const stripped: PositionDescription = {
        ...d,
        opposing: { ...d.opposing, slotConditions: d.opposing.slotConditions.map((e) => ({ id: e.id, began: d.turn - 2, ...(e.exact?.move !== undefined ? { move: e.exact.move } : {}) })) },
      };
      expect(stripped.opposing.slotConditions[0]?.id).toBe('futuremove');
      expect(nextTurnDifference(real, stripped, 'p1', 3)?.line).toBeUndefined();
      const rebuilt = rebuild(stripped);
      expect(truthOf(rebuilt).sides.p2.slotConditions['futuremove']).toMatchObject({ endingTurn: 2, move: 'futuresight' });
      expect(truthOf(rebuilt).sides.p2.slotConditions['futuremove']?.duration).toBeUndefined();
      step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
      expect(logOf(rebuilt).some((line) => line.startsWith('|-immune|p2a: Umbreon'))).toBe(true);
      expect(() => rebuild({ ...stripped, opposing: { ...d.opposing, slotConditions: [{ id: 'futuremove', began: null, move: 'futuresight' }] } })).toThrow(/Future Sight/);
    });

    it('weather, terrain and side conditions are assigned: Eiscue-Noice keeps its forme in snow, and a Wind Power Pokémon has no charge under Tailwind', () => {
      const eiscue = lines('Eiscue-Noice @ Leftovers', ['Ability: Ice Face'], ['Liquidation']);
      const real = scripted(eiscue, blissey);
      const d = describeTruth(real, 'p1', prngSeedOf(real));
      const snowy = rebuild({ ...d, weather: { id: 'snowscape', began: null, exact: { duration: 3 } } });
      expect(truthOf(snowy).sides.p1.active?.species).toBe('Eiscue-Noice');
      const wind = lines('Kilowattrel @ Leftovers', ['Ability: Wind Power'], ['Hurricane']);
      const w = describeTruth(scripted(wind, blissey), 'p1', seed4(8));
      const tailwind = rebuild({ ...w, looking: { ...w.looking, conditions: [{ id: 'tailwind', began: null, exact: { duration: 3 } }] } });
      expect(truthOf(tailwind).sides.p1.conditions['tailwind']?.duration).toBe(3);
      expect(volatiles(tailwind, 'p1')['charge']).toBeUndefined();
    });

    it('a description with a turn from the future is refused', () => {
      const d = at6(startOf(3).description);
      const tailwind = { ...d, looking: { ...d.looking, conditions: [bare('tailwind', d.turn + 3)] } };
      expect(() => rebuild(tailwind)).toThrow(/tailwind.*began/);
      const poisoned = (statusBegan: number | null, enteredTurn?: number): PositionDescription => ({
        ...d,
        looking: {
          ...d.looking,
          team: d.looking.team.map((p) => (p.active ? { ...p, status: 'tox', statusBegan, ...(enteredTurn === undefined ? {} : { enteredTurn }) } : p)),
        },
      });
      expect(() => rebuild(poisoned(d.turn + 2))).toThrow(/status.*began/);
      expect(() => rebuild(poisoned(1, d.turn + 1))).toThrow(/entered/);
      expect(() => rebuild(poisoned(-1))).toThrow(/status.*began/);
      const delayed = { ...d, opposing: { ...d.opposing, slotConditions: [bare('futuremove', d.turn + 1, { move: 'futuresight' })] } };
      expect(() => rebuild(delayed)).toThrow(/futuremove.*began/);
    });

    it('turns left without exact numbers are the full length less the turns since the effect began', () => {
      const d = at6(startOf(3).description);
      const side = (conditions: PositionEffect[]) => ({ ...d, looking: { ...d.looking, conditions } });
      const left = (b: SimBattle, id: string) => truthOf(b).sides.p1.conditions[id]?.duration;
      // Tailwind lasts 4 turns and has no extending item: began 3 turns ago leaves 1, 4 turns ago is a description error.
      expect(left(rebuild(side([bare('tailwind', 3)])), 'tailwind')).toBe(1);
      expect(() => rebuild(side([bare('tailwind', 2)]))).toThrow(/tailwind/);
      expect(left(rebuild(side([bare('safeguard', 5), bare('mist', 3)])), 'safeguard')).toBe(4);
      // Trick Room: 5 turns.
      expect(truthOf(rebuild({ ...d, field: [bare('trickroom', 3)] })).field['trickroom']?.duration).toBe(2);
      expect(() => rebuild({ ...d, field: [bare('trickroom', 1)] })).toThrow(/trickroom/);
      // Weather and terrain past 5 turns can only be an extended one: 8 turns.
      expect(truthOf(rebuild({ ...d, weather: bare('raindance', 1) })).weather?.duration).toBe(3);
      expect(truthOf(rebuild({ ...d, terrain: bare('grassyterrain', 4) })).terrain?.duration).toBe(3);
      expect(() => rebuild({ ...d, weather: bare('raindance', -3) })).toThrow(/raindance/);
      // Taunt, Encore and Disable depend on move order: at least one turn is left.
      const move = activeMoves(d)[1]?.id as string;
      const v = (b: SimBattle, id: string) => volatiles(b, 'p1')[id]?.duration;
      expect(v(rebuild(withEffects(d, [bare('taunt', 3), bare('encore', 5, { move }), bare('yawn', 5)])), 'taunt')).toBe(1);
      expect(v(rebuild(withEffects(d, [bare('encore', 4, { move })])), 'encore')).toBe(1);
      expect(v(rebuild(withEffects(d, [bare('disable', 3, { move })])), 'disable')).toBe(2);
      expect(v(rebuild(withEffects(d, [bare('healblock', 5)])), 'healblock')).toBe(1);
      // Yawn lasts 2 turns, so a Yawn that began 2 turns ago is over.
      expect(() => rebuild(withEffects(d, [bare('yawn', 4)]))).toThrow(/yawn/);
    });

    it('partial trapping by a Grip Claw holder lasts 8 turns', () => {
      const d = at6(startOf(3).description);
      const claw = { ...d, opposing: { ...d.opposing, team: d.opposing.team.map((p) => (p.active ? { ...p, item: 'gripclaw' } : p)) } };
      const rebuilt = rebuild(withEffects(claw, [bare('partiallytrapped', 5, { move: 'wrap' })]));
      expect(volatiles(rebuilt, 'p1')['partiallytrapped']?.duration).toBe(7);
    });

    it('a trapped Pokémon (Mean Look, Block, Spider Web, Anchor Shot, Jaw Lock and the like) is offered no switch, the foe holds trapper, and the trap ends when the trapper switches out', () => {
      const d = at6(startOf(3).description);
      const rebuilt = rebuild(withEffects(d, [bare('trapped', 5)]));
      expect(volatiles(rebuilt, 'p1')['trapped']).toBeDefined();
      expect(volatiles(rebuilt, 'p2')['trapper']).toBeDefined();
      const active = (moveRequestOf(rebuilt, 'p1')['active'] as { trapped?: boolean }[])[0];
      expect(active?.trapped).toBe(true);
      step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'switch', slot: 2 } });
      expect(volatiles(rebuilt, 'p1')['trapped']).toBeUndefined();
      expect(truthOf(rebuilt).sides.p2.active?.volatiles['trapper']).toBeUndefined();
      const after = (moveRequestOf(rebuilt, 'p1')['active'] as { trapped?: boolean }[])[0];
      expect(after?.trapped).toBeUndefined();
    });

    it('a trapped Pokémon that Terastallized to Ghost keeps the volatile and the foe holds trapper, but it is offered a switch', () => {
      const d = at6(startOf(3).description);
      const ghost = withEffects(d, [bare('trapped', 5)]);
      const teraed = {
        ...ghost,
        looking: { ...ghost.looking, teraUsed: true, team: ghost.looking.team.map((p) => (p.active ? { ...p, terastallized: 'Ghost' } : p)) },
      };
      const rebuilt = rebuild(teraed);
      expect(volatiles(rebuilt, 'p1')['trapped']).toBeDefined();
      expect(volatiles(rebuilt, 'p2')['trapper']).toBeDefined();
      const active = (moveRequestOf(rebuilt, 'p1')['active'] as { trapped?: boolean }[])[0];
      expect(active?.trapped).toBeUndefined();
      const [one, two] = unwrap(rebuilt).sides.map((s) => s.active[0]);
      expect(one?.volatiles['trapped']?.linkedPokemon).toEqual([two]);
      expect(two?.volatiles['trapper']?.linkedPokemon).toEqual([one]);
      step(rebuilt, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'switch', slot: 2 } });
      expect(volatiles(rebuilt, 'p1')['trapped']).toBeUndefined();
    });

    it('effects tied to a move need it, an effect is listed once, a charging move holds its own volatile, and only the active Pokémon has transformed', () => {
      const d = at6(startOf(3).description);
      for (const id of ['twoturnmove', 'encore', 'disable', 'choicelock', 'lockedmove']) {
        expect(() => rebuild(withEffects(d, [bare(id, null)])), id).toThrow(new RegExp(id));
      }
      expect(() => rebuild(withEffects(d, [bare('taunt', null), bare('taunt', null)]))).toThrow(/twice/);
      expect(() => rebuild({ ...d, looking: { ...d.looking, conditions: [bare('reflect', null), bare('reflect', null)] } })).toThrow(/twice/);
      const move = activeMoves(d)[1]?.id as string;
      const flying = rebuild(withEffects(d, [bare('twoturnmove', 5, { move: 'fly' }), bare('choicelock', null, { move })]));
      expect(volatiles(flying, 'p1')['fly']).toMatchObject({ duration: 1 });
      expect(volatiles(flying, 'p1')['twoturnmove']).toMatchObject({ duration: 1 });
      const bench = d.looking.team.map((p) => (p.active ? p : { ...p, transformedInto: 'Pikachu' }));
      if (bench.some((p) => !p.active)) expect(() => rebuild({ ...d, looking: { ...d.looking, team: bench } })).toThrow(/not active/);
    });

    it("a description shaped like a player's view (turn each effect began, no exact numbers) rebuilds at every seeded position, with the turns left of the fixed-length effects", { timeout: SLOW }, () => {
      const EXTENDING = ['lightclay', 'damprock', 'heatrock', 'smoothrock', 'icyrock', 'terrainextender'];
      const DETERMINISTIC = ['tailwind', 'trickroom', 'reflect', 'lightscreen', 'auroraveil', 'raindance', 'sunnyday', 'sandstorm', 'snowscape', 'hail',
        'electricterrain', 'grassyterrain', 'mistyterrain', 'psychicterrain'];
      const counts = { positions: 0, effects: 0, checked: 0, equal: 0, skippedItemOrAbility: 0, skippedStartedAfterTheTurnEnd: 0, withoutDuration: 0 };
      // An effect a replacement's switch-in starts after the turn's end has its full length at the next request, as one that began a turn later would;
      // a player's view puts its start in the turn before, so such an effect is set aside and counted.
      const lateStart = new Set<string>();
      const different: string[] = [];
      for (let game = 0; game < GAMES; game++) {
        const firstSeen = new Map<string, number>();
        const lastLeft = new Map<string, number>();
        play(game, (real) => {
          const looking = SIDES[positionCounter++ % 2] as SideId;
          const description = describeTruth(real, looking, prngSeedOf(real));
          const turn = description.turn;
          const present = new Set<string>();
          // The turn it began is the turn before the position it is first seen at (the turn whose log section shows it start).
          const stripOne = (scope: string, effect: PositionEffect): PositionEffect => {
            const key = `${scope}:${effect.id}:${effect.exact?.order ?? ''}`;
            present.add(key);
            // More turns left than at the last position: it ended and began again in between, which a player's view shows.
            const left = effect.exact?.duration;
            const before = lastLeft.get(key);
            if (left !== undefined && before !== undefined && left > before) {
              firstSeen.delete(key);
              lateStart.delete(key);
            }
            if (left !== undefined) lastLeft.set(key, left);
            if (!firstSeen.has(key)) {
              firstSeen.set(key, turn);
              if (effect.exact?.duration === (effect.id === 'tailwind' ? 4 : 5)) lateStart.add(key);
            }
            const move = effect.id === 'partiallytrapped' ? effect.exact?.source : effect.move ?? effect.exact?.move;
            return { id: effect.id, began: (firstSeen.get(key) as number) - 1, ...(move !== undefined ? { move } : {}), ...(effect.layers !== undefined ? { layers: effect.layers } : {}) };
          };
          type Stripped = { conditions: readonly PositionEffect[]; slotConditions: readonly PositionEffect[]; team: readonly PositionPokemon[] };
          const stripSide = <T extends Stripped>(side: T, id: SideId): T => ({
            ...side,
            conditions: side.conditions.map((e) => stripOne(`${id}:c`, e)),
            slotConditions: side.slotConditions.map((e) => stripOne(`${id}:s`, e)),
            team: side.team.map((p) => {
              const { statusExact: _status, ...rest } = p as PositionPokemon & { statusExact?: EffectTruth };
              return { ...rest, effects: p.effects.map((e) => stripOne(`${id}:v:${p.name}`, e)) };
            }),
          }) as T;
          const stripped: PositionDescription = {
            ...description,
            weather: description.weather === null ? null : stripOne('w', description.weather),
            terrain: description.terrain === null ? null : stripOne('t', description.terrain),
            field: description.field.map((e) => stripOne('f', e)),
            looking: stripSide(description.looking, description.lookingSide),
            opposing: stripSide(description.opposing, other(description.lookingSide)),
          };
          for (const key of [...firstSeen.keys()]) {
            if (present.has(key)) continue;
            firstSeen.delete(key);
            lastLeft.delete(key);
            lateStart.delete(key);
          }
          counts.positions++;
          const rebuilt = rebuild(stripped);
          const truth = truthOf(rebuilt);
          const everyone = [...description.looking.team, ...description.opposing.team];
          const extendable = everyone.some((p) => EXTENDING.includes(p.item) || p.ability === 'persistent');
          const compare = (what: string, realEffect: PositionEffect | undefined, left: number | undefined, key: string): void => {
            if (realEffect === undefined) return;
            counts.effects++;
            if (!DETERMINISTIC.includes(realEffect.id)) return;
            if (realEffect.exact?.duration === undefined) {
              counts.withoutDuration++;
              return;
            }
            if (extendable) {
              counts.skippedItemOrAbility++;
              return;
            }
            if (lateStart.has(key)) {
              counts.skippedStartedAfterTheTurnEnd++;
              return;
            }
            counts.checked++;
            if (left === realEffect.exact.duration) counts.equal++;
            else different.push(`game ${game} turn ${turn} ${what} ${realEffect.id}: real ${realEffect.exact.duration}, rebuilt ${left}`);
          };
          compare('weather', description.weather ?? undefined, truth.weather?.duration, `w:${description.weather?.id}:`);
          compare('terrain', description.terrain ?? undefined, truth.terrain?.duration, `t:${description.terrain?.id}:`);
          for (const e of description.field) compare('field', e, truth.field[e.id]?.duration, `f:${e.id}:${e.exact?.order ?? ''}`);
          for (const side of SIDES) {
            const described = side === description.lookingSide ? description.looking : description.opposing;
            for (const e of described.conditions) compare(side, e, truth.sides[side].conditions[e.id]?.duration, `${side}:c:${e.id}:${e.exact?.order ?? ''}`);
          }
        });
      }
      console.log(`player-view pass: ${JSON.stringify(counts)}, differences ${different.length}`);
      expect(different).toEqual([]);
      expect(counts.positions).toBeGreaterThan(tierSize({ smoke: 40, full: 200 }));
    });

  });

  it('a description that is not an ordinary move request, or is not buildable, throws SimulatorError', () => {
    const { description } = startOf(4);
    const opposingTeam = description.opposing.team;
    expect(() => rebuild({ ...description, format: toFormatId('gen9doublesou') })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, format: toFormatId('gen9nosuchformat') })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, turn: 0 })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, turn: 1.5 })).toThrow(SimulatorError);
    expect(() =>
      rebuild({
        ...description,
        opposing: {
          ...description.opposing,
          team: opposingTeam.map((p) => (p.active ? { ...p, fainted: true, hp: { numerator: 0, denominator: p.hp.denominator } } : p)),
        },
      }),
    ).toThrow(/fainted/);
    expect(() => rebuild({ ...description, opposing: { ...description.opposing, team: opposingTeam.map((p) => ({ ...p, active: false })) } })).toThrow(
      /active/,
    );
    expect(() => rebuild({ ...description, opposing: { ...description.opposing, left: 5 } })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, opposing: { ...description.opposing, left: 7 } })).toThrow(SimulatorError);
    // A malformed description is a SimulatorError, not a TypeError.
    expect(() => rebuild({ ...description, looking: undefined } as unknown as PositionDescription)).toThrow(SimulatorError);
    const onActive = (change: Record<string, unknown>) => ({
      ...description,
      looking: { ...description.looking, team: description.looking.team.map((p) => (p.active ? { ...p, ...change } : p)) },
    });
    const active = description.looking.team.find((p) => p.active) as (typeof description.looking.team)[number];
    expect(() => rebuild(onActive({ status: 'sleeping' }))).toThrow(/status/);
    expect(() => rebuild(onActive({ terastallized: 'Fire' }))).toThrow(/Tera/);
    expect(() => rebuild(onActive({ lastMove: 'notamove' }))).toThrow(/notamove/);
    expect(() => rebuild(onActive({ lastItem: 'notanitem' }))).toThrow(/notanitem/);
    expect(() => rebuild(onActive({ item: 'notanitem' }))).toThrow(/notanitem/);
    expect(() => rebuild(onActive({ boosts: { ...active.boosts, atk: 7 } }))).toThrow(/atk/);
    expect(() => rebuild(onActive({ boosts: { ...active.boosts, atk: 1.5 } }))).toThrow(/atk/);
    expect(() => rebuild(onActive({ moves: active.moves.map((m, i) => (i === 0 ? { ...m, pp: 999 } : m)) }))).toThrow(/PP/);
    // `left` cannot exceed what the fainted ones leave, and a full listing must match it.
    const fainted = opposingTeam.map((p) => (p.active ? p : { ...p, fainted: true, hp: { numerator: 0, denominator: p.hp.denominator } }));
    if (fainted.length > 1) {
      expect(() => rebuild({ ...description, opposing: { ...description.opposing, team: fainted, left: 6 } })).toThrow(SimulatorError);
    }
    expect(() =>
      rebuild({
        ...description,
        opposing: { ...description.opposing, team: opposingTeam.map((p) => ({ ...p, species: 'Notamon' })) },
      }),
    ).toThrow(/Notamon/);
  });
});
