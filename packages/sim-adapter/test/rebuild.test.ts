import { describe, expect, it } from 'vitest';
import { SimulatorError, toFormatId, toSeed } from '@battlelens/core';
import type { Seed, SideId } from '@battlelens/core';
import {
  create,
  legalActions,
  logOf,
  rebuild,
  requestOf,
  snapshot,
  statusOf,
  step,
  truthOf,
} from '@battlelens/sim-adapter';
import type { PokemonTruth, PositionDescription, PositionPokemon, SimBattle, StepActions } from '@battlelens/sim-adapter';
import { describeTruth, mulberry32, randomActions, randomTeam, seed4, tierSize } from '@battlelens/testkit';

const RANDOM = toFormatId('gen9randombattle');
const SIDES: readonly SideId[] = ['p1', 'p2'];
const GAMES = tierSize({ smoke: 14, full: 70 });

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
      if (!plain(description)) return;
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

function withoutClock(log: readonly string[]): string[] {
  return log.filter((line) => !line.startsWith('|t:|'));
}

describe('rebuild', () => {
  it('the rebuilt battle is at the described turn, with a move request for both sides', { timeout: 60_000 }, () => {
    const count = eachPlain(GAMES, (_real, description) => {
      const rebuilt = rebuild(description);
      expect(statusOf(rebuilt).turn).toBe(description.turn);
      expect(statusOf(rebuilt).ended).toBe(false);
      for (const side of SIDES) expect(hasMoveRequest(rebuilt, side)).toBe(true);
    });
    expect(count).toBeGreaterThan(tierSize({ smoke: 40, full: 200 }));
  });

  it("the looking side's request shows the stats, HP and moves of the real request", { timeout: 60_000 }, () => {
    eachPlain(GAMES, (real, description, looking) => {
      const rebuilt = rebuild(description);
      const want = moveRequestOf(real, looking);
      const got = moveRequestOf(rebuilt, looking);
      const pokemonOf = (request: Record<string, unknown>) =>
        (request['side'] as { pokemon: Record<string, unknown>[] }).pokemon.map((p) => ({
          ident: p['ident'],
          // Whether it is shiny is not in a description; it is not part of the battle's mechanics.
          details: String(p['details']).replace(', shiny', ''),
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
      expect(pokemonOf(got)).toEqual(pokemonOf(want));
      expect(got['active']).toEqual(want['active']);
    });
  });

  it('HP, fainted flags, status, stat stages, items, PP and Tera are the described ones', { timeout: 60_000 }, () => {
    let opposingStatsKnown = 0;
    eachPlain(GAMES, (real, description, looking) => {
      const rebuilt = rebuild(description);
      const want = truthOf(real);
      const got = truthOf(rebuilt);
      for (const side of SIDES) {
        expect(got.sides[side].pokemonLeft, `${side} left`).toBe(want.sides[side].pokemonLeft);
        // The count is the team's size less what is left; a Pokémon brought back by Revival Blessing leaves the real count higher.
        expect(got.sides[side].totalFainted, `${side} fainted`).toBeLessThanOrEqual(want.sides[side].totalFainted);
        expect(got.sides[side].totalFainted + got.sides[side].pokemonLeft).toBe(side === looking ? team(real, side).length : 6);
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

  it('a bad poison keeps its stage, from exact and from the turn it began', { timeout: 120_000 }, () => {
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
        expect(p.hp).toBe(Math.max(1, Math.floor((most * numerator) / denominator)));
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
      },
      };
    for (const p of team(rebuild(fainted), other(description.lookingSide))) {
      expect(p.hp === 0).toBe(p.fainted);
    }
  });

  it('opposing Pokémon that have not appeared are absent, and the side still has what the description says is left', { timeout: 60_000 }, () => {
    const { description: base } = startOf(2);
    const looking = base.lookingSide;
    const opposing = other(looking);
    const description: PositionDescription = {
      ...base,
      looking: {
        ...base.looking,
        team: base.looking.team.map((p) => ({
          ...p,
          maxHp: 9999,
          hp: { numerator: 9999, denominator: 9999 },
          stats: { atk: 999, def: 999, spa: 999, spd: 999, spe: 999 },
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
  });

  it('the same description gives the same next turn, and a JSON copy of it does too', { timeout: 60_000 }, () => {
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

  it('an effect in the description is refused until rebuild can set it', () => {
    const { description } = startOf(3);
    const effect = { id: 'confusion', began: null };
    const onActive = (list: typeof description.looking.team) => list.map((p) => (p.active ? { ...p, effects: [effect] } : p));
    expect(() => rebuild({ ...description, looking: { ...description.looking, team: onActive(description.looking.team) } })).toThrow(
      SimulatorError,
    );
    expect(() => rebuild({ ...description, looking: { ...description.looking, conditions: [effect] } })).toThrow(/confusion/);
    expect(() => rebuild({ ...description, opposing: { ...description.opposing, slotConditions: [effect] } })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, weather: { id: 'raindance', began: null } })).toThrow(/raindance/);
    expect(() => rebuild({ ...description, terrain: { id: 'grassyterrain', began: null } })).toThrow(SimulatorError);
    expect(() => rebuild({ ...description, field: [{ id: 'trickroom', began: null }] })).toThrow(/trickroom/);
    expect(() =>
      rebuild({
        ...description,
        looking: { ...description.looking, team: description.looking.team.map((p) => (p.active ? { ...p, transformedInto: 'Pikachu' } : p)) },
      }),
    ).toThrow(/transformed/);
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
    expect(() =>
      rebuild({
        ...description,
        opposing: { ...description.opposing, team: opposingTeam.map((p) => ({ ...p, species: 'Notamon' })) },
      }),
    ).toThrow(/Notamon/);
  });
});
