import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { create, importTeam, logOf, rebuild, requestOf, statusOf, step, truthOf } from '@battlelens/sim-adapter';
import type { LookingPokemon, PokemonTruth, PositionDescription, PositionEffect, PositionPokemon, SimBattle } from '@battlelens/sim-adapter';
import { describeTruth, fixtureTeam, mulberry32, randomActions, randomTeam, seed4, tierSize } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const SIDES: readonly SideId[] = ['p1', 'p2'];

function newBattle(game: number): SimBattle {
  return create({
    format: RANDOM,
    seed: seed4(900 + game),
    teams: { p1: randomTeam(RANDOM, 2 * game), p2: randomTeam(RANDOM, 2 * game + 1) },
  });
}

/** Whether `side` has an ordinary move request. */
function hasMoveRequest(battle: SimBattle, side: SideId): boolean {
  const text = requestOf(battle, side);
  if (text === null) return false;
  const request = JSON.parse(text) as Record<string, unknown>;
  return request['teamPreview'] !== true && request['forceSwitch'] === undefined && request['wait'] !== true;
}

/** Plays one seeded game, calling `visit` at every decision point where both sides have a move request. */
function play(game: number, visit: (battle: SimBattle) => void): void {
  const battle = newBattle(game);
  const random = mulberry32(game * 31 + 7);
  while (!statusOf(battle).ended && statusOf(battle).turn < 120) {
    if (hasMoveRequest(battle, 'p1') && hasMoveRequest(battle, 'p2')) visit(battle);
    step(battle, randomActions(battle, random));
  }
}

function effectsFrom(exact: Readonly<Record<string, object>>): PositionEffect[] {
  return Object.entries(exact).map(([id, e]) => {
    const effect = e as { move?: string; layers?: number };
    return {
      id,
      began: null,
      exact: e,
      ...(effect.move !== undefined ? { move: effect.move } : {}),
      ...(effect.layers !== undefined ? { layers: effect.layers } : {}),
    };
  });
}

function fieldFrom(truth: ({ readonly id: string } & object) | null): PositionEffect | null {
  if (truth === null) return null;
  const { id, ...rest } = truth as { id: string };
  return effectsFrom({ [id]: rest })[0] as PositionEffect;
}

function sidesOf(description: PositionDescription): { looking: PositionDescription['looking']; opposing: PositionDescription['opposing'] } {
  return { looking: description.looking, opposing: description.opposing };
}

describe('describeTruth', () => {
  it('at the start of a random battle it holds both teams of six at full HP, turn 1', () => {
    const battle = newBattle(1);
    const description = describeTruth(battle, 'p1', seed4(5));
    expect(description.format).toBe(RANDOM);
    expect(description.turn).toBe(1);
    expect(description.seed).toEqual(seed4(5));
    expect(description.lookingSide).toBe('p1');
    expect(description.looking.team).toHaveLength(6);
    expect(description.opposing.team).toHaveLength(6);
    expect(description.opposing.left).toBe(6);
    for (const pokemon of [...description.looking.team, ...description.opposing.team]) {
      expect(pokemon.hp.numerator).toBe(pokemon.hp.denominator);
      expect(pokemon.fainted).toBe(false);
      expect(pokemon.statusBegan).toBeNull();
    }
    expect(description.looking.team.filter((p) => p.active)).toHaveLength(1);
    expect(description.opposing.team.filter((p) => p.active)).toHaveLength(1);
    expect(description.looking.teraUsed).toBe(false);
    expect(description.opposing.teraUsed).toBe(false);
    expect(description.weather).toBeNull();
    expect(description.terrain).toBeNull();
    // Looking at p2 swaps the sides.
    const other = describeTruth(battle, 'p2', seed4(5));
    expect(other.looking.team.map((p) => p.name)).toEqual(description.opposing.team.map((p) => p.name));
  });

  it(
    "after seeded random play it holds the truth's HP, status, stat stages, items and effects",
    { timeout: 30_000 },
    () => {
      const games = tierSize({ smoke: 3, full: 3 });
      let compared = 0;
      let withStatus = 0;
      let withEffects = 0;
      let withBoosts = 0;
      let lostItem = 0;
      let benchSpent = 0;
      for (let game = 0; game < games; game++) {
        play(game, (battle) => {
          const truth = truthOf(battle);
          const turn = statusOf(battle).turn;
          for (const lookingSide of SIDES) {
            const description = describeTruth(battle, lookingSide, seed4(game));
            const opposingSide: SideId = lookingSide === 'p1' ? 'p2' : 'p1';
            expect(description.format).toBe(truth.format);
            expect(description.turn).toBe(turn);
            expect(description.weather).toEqual(fieldFrom(truth.weather));
            expect(description.terrain).toEqual(fieldFrom(truth.terrain));
            expect(description.field).toEqual(effectsFrom(truth.field));
            const mine = truth.sides[lookingSide];
            const theirs = truth.sides[opposingSide];
            expect(description.looking.conditions).toEqual(effectsFrom(mine.conditions));
            expect(description.looking.slotConditions).toEqual(effectsFrom(mine.slotConditions));
            expect(description.opposing.conditions).toEqual(effectsFrom(theirs.conditions));
            expect(description.opposing.slotConditions).toEqual(effectsFrom(theirs.slotConditions));
            expect(description.opposing.left).toBe(theirs.team.filter((p) => !p.fainted).length);
            expect(description.opposing.left).toBe(theirs.pokemonLeft);
            const pairs: [readonly PositionPokemon[], readonly PokemonTruth[]][] = [
              [description.looking.team, mine.team],
              [description.opposing.team, theirs.team],
            ];
            for (const [described, real] of pairs) {
              expect(described.map((p) => p.name)).toEqual(real.map((p) => p.name));
              described.forEach((p, i) => {
                const t = real[i] as PokemonTruth;
                expect(p.species).toBe(t.species);
                expect(p.hp).toEqual({ numerator: t.hp, denominator: t.maxHp });
                expect(p.fainted).toBe(t.fainted);
                expect(p.status).toBe(t.status);
                expect(p.statusExact).toEqual(t.statusState);
                expect(p.item).toBe(t.item);
                expect(p.lastItem).toBe(t.lastItem);
                expect(p.ateBerry).toBe(t.ateBerry);
                expect(p.ability).toBe(t.ability);
                expect(p.terastallized).toBe(t.terastallized);
                expect(p.lastMove).toBe(t.lastMove);
                expect(p.boosts).toEqual(t.boosts);
                expect(p.moveUses).toEqual(
                  Object.fromEntries(t.moves.filter((m) => m.maxPp - m.pp > 0).map((m) => [m.id, m.maxPp - m.pp])),
                );
                expect(p.exactState).toEqual({
                  activeMoveActions: t.activeMoveActions,
                  itemKnockedOff: t.itemKnockedOff,
                  abilityState: t.abilityState,
                  timesAttacked: t.timesAttacked,
                  stats: t.stats,
                });
                expect(p.baseAbility).toBe(t.baseAbility);
                expect(p.types).toEqual(t.types);
                expect(p.baseSpecies).toBe(t.baseSpecies);
                expect(p.illusion).toBe(t.illusion);
                expect(p.transformedInto).toBe(t.transformedInto);
                if (p.active) {
                  expect(p.enteredTurn).toBe(turn - t.activeTurns);
                  expect(p.effects).toEqual(effectsFrom(t.volatiles));
                } else {
                  expect(p.enteredTurn).toBeNull();
                  expect(p.effects).toEqual([]);
                }
                if (t.status !== '') withStatus++;
                if (p.effects.length > 0) withEffects++;
                if (Object.values(t.boosts).some((b) => b !== 0)) withBoosts++;
                if (t.lastItem !== '' || t.item === '') lostItem++;
              });
            }
            description.opposing.team.forEach((p, i) => {
              expect(p.set).toEqual((theirs.team[i] as PokemonTruth).created);
            });
            // The looking side's own request gives its stats and moves; PP is the truth's.
            const request = JSON.parse(requestOf(battle, lookingSide) as string) as {
              side: { pokemon: { stats: Record<string, number>; moves: string[] }[] };
            };
            description.looking.team.forEach((p, i) => {
              const own = request.side.pokemon[i] as { stats: Record<string, number>; moves: string[] };
              const t = mine.team[i] as PokemonTruth;
              expect(p.moves.map((m) => m.id)).toEqual(own.moves);
              p.moves.forEach((m) => {
                expect(m.pp).toBe(t.moves.find((move) => move.id === m.id)?.pp);
              });
              expect(p.stats).toEqual(own.stats);
              expect(p.level).toBe(t.level);
              expect(p.gender).toBe(t.gender);
              expect(p.maxHp).toBe(t.maxHp);
              expect(p.teraType).toBe(t.created.teraType);
              if (!p.active && t.moves.some((move) => move.pp < move.maxPp)) benchSpent++;
            });
            compared++;
          }
        });
      }
      expect(compared).toBeGreaterThan(40);
      // The field-by-field comparison reached the states it is meant to cover.
      expect(withStatus).toBeGreaterThan(0);
      expect(withEffects).toBeGreaterThan(0);
      expect(withBoosts).toBeGreaterThan(0);
      expect(lostItem).toBeGreaterThan(0);
      expect(benchSpent).toBeGreaterThan(0);
    },
  );

  it('at a locked position the active Pokémon has its PP from ground truth', { timeout: 60_000 }, () => {
    let locked = 0;
    for (let game = 0; game < tierSize({ smoke: 40, full: 80 }) && locked === 0; game++) {
      play(game, (battle) => {
        const truth = truthOf(battle);
        const description = describeTruth(battle, 'p1', seed4(game));
        const active = truth.sides.p1.active;
        if (active === null || !('lockedmove' in active.volatiles || 'mustrecharge' in active.volatiles)) return;
        locked++;
        const described = description.looking.team.find((p) => p.active) as LookingPokemon;
        expect(described.moves.length).toBeGreaterThan(0);
        for (const m of described.moves) {
          expect(m.pp).toBe(active.moves.find((move) => move.id === m.id)?.pp);
          expect(m.pp).not.toBeNull();
        }
      });
    }
    expect(locked).toBeGreaterThan(0);
  });

  it('the looking side is described by the stats and moves of its own request', () => {
    const battle = newBattle(2);
    const truth = truthOf(battle);
    const request = JSON.parse(requestOf(battle, 'p1') as string) as {
      active: { moves: { id: string; pp: number }[] }[];
      side: { pokemon: { ident: string; stats: Record<string, number>; moves: string[]; details: string }[] };
    };
    const description = describeTruth(battle, 'p1', seed4(1));
    description.looking.team.forEach((p, i) => {
      const own = request.side.pokemon[i]!;
      const t = truth.sides.p1.team[i]!;
      expect(p.stats).toEqual(own.stats);
      expect(p.stats).toEqual(t.stats);
      expect(p.level).toBe(t.level);
      expect(p.gender).toBe(t.gender);
      expect(p.maxHp).toBe(t.maxHp);
      expect(p.teraType).toBe(t.created.teraType);
      expect(p.moves.map((m) => m.id)).toEqual(own.moves);
      if (p.active) {
        expect(p.moves).toEqual(request.active[0]!.moves.map((m) => ({ id: m.id, pp: m.pp })));
      } else {
        // The bench has no PP in the request; it comes from ground truth.
        expect(p.moves).toEqual(t.moves.map((m) => ({ id: m.id, pp: m.pp })));
      }
    });
    // The opposing side carries a set, not stats.
    expect(description.opposing.team[0]).toHaveProperty('set');
    expect(description.opposing.team[0]).not.toHaveProperty('stats');
  });

  it('is plain data', () => {
    const battle = newBattle(3);
    const random = mulberry32(3);
    for (let i = 0; i < 4 && !statusOf(battle).ended; i++) step(battle, randomActions(battle, random));
    const description = describeTruth(battle, 'p2', seed4(3));
    expect(JSON.parse(JSON.stringify(description))).toEqual(description);
    expect(sidesOf(description).looking.team.length).toBeGreaterThan(0);
  });

  it("leaves out the foe's trapper, which trapped implies, so a trapped position rebuilds from its own description", () => {
    const start = describeTruth(newBattle(1), 'p1', seed4(5));
    const trapped: PositionDescription = {
      ...start,
      looking: { ...start.looking, team: start.looking.team.map((p) => (p.active ? { ...p, effects: [{ id: 'trapped', began: 1 }] } : p)) },
    };
    const rebuilt = rebuild(trapped);
    expect(truthOf(rebuilt).sides.p2.active?.volatiles['trapper']).toBeDefined();
    const again = describeTruth(rebuilt, 'p1', seed4(5));
    expect(again.looking.team.find((p) => p.active)?.effects.map((e) => e.id)).toContain('trapped');
    expect(again.opposing.team.find((p) => p.active)?.effects.map((e) => e.id)).not.toContain('trapper');
    expect(() => rebuild(again)).not.toThrow();
  });

  it('throws at a forced switch and at team preview', () => {
    // A format with team preview starts there.
    const preview = create({
      format: toFormatId('gen9ou'),
      seed: seed4(1),
      teams: { p1: fixtureTeam('OU_A'), p2: fixtureTeam('OU_B') },
    });
    expect(() => describeTruth(preview, 'p1', seed4(1))).toThrow(/team preview/);
    // The first position of a seeded game with a forced switch.
    let found = false;
    for (let game = 0; game < 40 && !found; game++) {
      const battle = newBattle(game);
      const random = mulberry32(game * 31 + 7);
      while (!statusOf(battle).ended && !found) {
        if (!hasMoveRequest(battle, 'p1') || !hasMoveRequest(battle, 'p2')) {
          expect(() => describeTruth(battle, 'p1', seed4(1))).toThrow(/forced switch|waiting/);
          found = true;
        } else {
          step(battle, randomActions(battle, random));
        }
      }
    }
    expect(found).toBe(true);
  });

  it('a Ditto that copied an Ogerpon reports the copied species and stats, still has Tera unused, and clears the copy on switching out', () => {
    const lines = (headline: string, details: string[], moves: string[]) => [headline, ...details, ...moves.map((m) => `- ${m}`)].join('\n');
    const ditto = lines('Ditto', ['Ability: Imposter', 'Tera Type: Normal'], ['Transform']);
    const blissey = lines('Blissey', ['Ability: Natural Cure'], ['Soft-Boiled']);
    const ogerpon = lines('Ogerpon', ['Ability: Defiant', 'Tera Type: Grass'], ['Ivy Cudgel']);
    const battle = create({
      format: toFormatId('gen9nationaldexag'),
      seed: seed4(5),
      teams: { p1: importTeam(`${ditto}\n\n${blissey}`), p2: importTeam(ogerpon) },
    });
    step(battle, { p1: { kind: 'default' }, p2: { kind: 'default' } });

    const before = truthOf(battle);
    const copy = before.sides.p1.team[0]!;
    const original = before.sides.p2.team[0]!;
    expect(copy.transformed).toBe(true);
    expect(copy.transformedInto).toBe('Ogerpon');
    expect(copy.stats).toEqual(original.stats);
    expect(copy.canTerastallize).toBe(false);
    const looking = describeTruth(battle, 'p1', seed4(1)).looking;
    const asDitto = looking.team[0]!;
    expect(looking.teraUsed).toBe(false);
    expect(asDitto.transformedInto).toBe('Ogerpon');
    expect(asDitto.exactState?.stats).toEqual(original.stats);
    // The opposing view of the same side carries the copy too.
    const seenByOpponent = describeTruth(battle, 'p2', seed4(1)).opposing.team[0]!;
    expect(seenByOpponent.transformedInto).toBe('Ogerpon');

    step(battle, { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 1 } });
    const after = describeTruth(battle, 'p1', seed4(1)).looking.team.find((p) => p.species === 'Ditto')!;
    expect(after.transformedInto).toBeNull();
    expect(truthOf(battle).sides.p1.team[0]!.transformedInto).toBeNull();
  });

  it('teraUsed is true on a side whose Tera user has fainted and lost its Terastallization', { timeout: 60_000 }, () => {
    let afterFaint = 0;
    for (let game = 0; game < tierSize({ smoke: 40, full: 80 }) && afterFaint === 0; game++) {
      play(game, (battle) => {
        const log = logOf(battle);
        const truth = truthOf(battle);
        const description = describeTruth(battle, 'p1', seed4(game));
        for (const [side, described] of [['p1', description.looking], ['p2', description.opposing]] as const) {
          // The protocol log is the independent record of who has Terastallized.
          const used = log.some((line) => line.startsWith(`|-terastallize|${side}`));
          expect(described.teraUsed).toBe(used);
          const team = truth.sides[side].team;
          if (used && team.every((p) => p.terastallized === null)) afterFaint++;
        }
      });
    }
    expect(afterFaint).toBeGreaterThan(0);
  });
});
