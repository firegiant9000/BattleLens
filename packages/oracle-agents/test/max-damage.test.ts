import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, LegalAction, PlayerAgent } from '@battlelens/core';
import { damageRolls } from '@battlelens/calc-adapter';
import { importTeam } from '@battlelens/sim-adapter';
import { playGame } from '@battlelens/arena';
import type { OracleAgent, OracleObservation, Provenance, RecordTeam } from '@battlelens/arena';
import { seed4 } from '@battlelens/testkit';
import { oracleMaxDamage } from '../src/index.js';

const FORMAT = toFormatId('gen9nationaldexag');

const PROVENANCE: Provenance = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: { '@battlelens/oracle-agents': '0.0.0' },
};

const ABILITY: Readonly<Record<string, string>> = { Pikachu: 'Static', Blissey: 'Natural Cure', Dugtrio: 'Arena Trap' };

function mon(species: string, moves: readonly string[], evs = '252 HP / 252 SpA / 4 Spe'): string {
  return [`${species} @ Leftovers`, `Ability: ${ABILITY[species]}`, 'Level: 100', `EVs: ${evs}`, 'Hardy Nature', ...moves.map((m) => `- ${m}`)].join('\n');
}

const teamOf = (...mons: string[]): string => mons.join('\n\n');

function recordTeam(text: string): RecordTeam {
  return { packed: importTeam(text), source: { kind: 'fixture', id: 'test' } };
}

/**
 * The opponent: takes the first listed action, and throws a plain Error at its `stopAt`-th decision after team
 * preview, so the game ends (compromised as agent-error on p2) right after the decision under test.
 */
function stoppingOpponent(stopAt: number): PlayerAgent {
  return {
    kind: 'player',
    info: { id: 'stopping-opponent', version: '1', settings: {}, datasets: [] },
    start() {
      let decisions = 0;
      return (observation): Action => {
        const first = observation.legalActions[0];
        if (first === undefined) throw new Error('no legal actions');
        if (first.kind === 'default') return { kind: 'default' };
        decisions++;
        if (decisions >= stopAt) throw new Error('stopping the game here');
        return first.kind === 'switch' ? { kind: 'switch', slot: first.slot } : { kind: 'move', slot: first.slot };
      };
    },
  };
}

/** Plays one game with the agent as p1 and returns what p1 chose, what it was offered and what it saw. */
function play(p1: string, p2: string, stopAt = 2) {
  const offered: LegalAction[][] = [];
  const seen: OracleObservation[] = [];
  const spy: OracleAgent = {
    kind: 'oracle',
    info: oracleMaxDamage.info,
    start(game) {
      const decide = oracleMaxDamage.start(game);
      return (observation: OracleObservation): Action => {
        offered.push([...observation.legalActions]);
        seen.push(structuredClone(observation));
        return decide(observation);
      };
    },
  };
  const record = playGame({
    format: FORMAT,
    seed: seed4(910_000),
    teams: { p1: recordTeam(p1), p2: recordTeam(p2) },
    agents: { p1: spy, p2: stoppingOpponent(stopAt) },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
  expect(record.compromised?.reason).toBe('agent-error');
  expect(record.compromised?.side).toBe('p2');
  const choices = record.events.filter((e) => e.side === 'p1' && 'choice' in e).map((e) => (e as { choice: string }).choice);
  return { record, choices, offered, seen };
}

const firstAfterPreview = (choices: readonly string[]): string | undefined => choices.find((c) => c !== 'default');

// Blissey's Defense is its low stat; with the evs there Thunderbolt must beat Quick Attack.
const TANK = '252 HP / 252 Def';

describe('oracle-max-damage', () => {
  it('picks the move that does the most damage', () => {
    const { choices } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled'], TANK));
    expect(firstAfterPreview(choices)).toBe('move 2');
  });

  it('picks the first slot when that move does the most damage', () => {
    const { choices } = play(mon('Pikachu', ['Thunderbolt', 'Quick Attack']), mon('Blissey', ['Soft-Boiled'], TANK));
    expect(firstAfterPreview(choices)).toBe('move 1');
  });

  it('picks another move when the strongest does nothing', () => {
    const { choices } = play(mon('Pikachu', ['Thunderbolt', 'Quick Attack']), mon('Dugtrio', ['Protect']));
    expect(firstAfterPreview(choices)).toBe('move 2');
  });

  it('takes the lowest slot among moves with exactly equal damage', () => {
    // Thunderbolt in slots 2 and 3 has the same rolls by construction; a last-wins rule would say move 3.
    const { choices, offered } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled'], TANK));
    expect(offered[1]!.filter((a) => a.kind === 'move' && a.modifier === undefined).map((a) => (a as { slot: number }).slot)).toEqual([1, 2, 3]);
    expect(firstAfterPreview(choices)).toBe('move 2');
  });

  it('scores a multi-hit move by the sum of the means of its hits', () => {
    // Triple Axel's first hit is weaker than Quick Attack, its three hits together are stronger.
    const { choices, seen } = play(mon('Pikachu', ['Triple Axel', 'Quick Attack']), mon('Blissey', ['Soft-Boiled'], '252 HP / 4 SpA'));
    const o = seen[1]!;
    const query = (move: string) =>
      damageRolls({
        attacker: { active: o.truth.sides.p1.active!, conditions: o.truth.sides.p1.conditions },
        defender: { active: o.truth.sides.p2.active!, conditions: o.truth.sides.p2.conditions },
        field: { weather: o.truth.weather, terrain: o.truth.terrain },
        move,
      });
    const axel = query('tripleaxel');
    const quick = query('quickattack');
    const mean = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    expect(axel.kind).toBe('multi');
    if (axel.kind !== 'multi' || quick.kind !== 'single') throw new Error('unexpected roll kinds');
    expect(mean(axel.hits[0]!)).toBeLessThan(mean(quick.rolls));
    expect(axel.hits.reduce((s, h) => s + mean(h), 0)).toBeGreaterThan(mean(quick.rolls));
    expect(firstAfterPreview(choices)).toBe('move 1');
  });

  it('takes the first listed move when it has only status moves', () => {
    const { choices } = play(mon('Blissey', ['Soft-Boiled', 'Toxic']), mon('Pikachu', ['Thunderbolt']));
    expect(firstAfterPreview(choices)).toBe('move 1');
  });

  it('takes the first listed switch at a forced switch', () => {
    const p1 = teamOf(mon('Pikachu', ['Thunderbolt', 'Quick Attack']), mon('Blissey', ['Soft-Boiled']), mon('Dugtrio', ['Earthquake']));
    const p2 = teamOf(mon('Dugtrio', ['Explosion']), mon('Blissey', ['Soft-Boiled']));
    const { choices, offered } = play(p1, p2, 3);
    // p1's decisions: preview, the first turn, then the forced switch after Explosion.
    const at = offered.findIndex((list) => list.every((a) => a.kind === 'switch'));
    expect(at).toBe(2);
    expect(offered[at]!.map((a) => (a as { slot: number }).slot)).toEqual([2, 3]);
    expect(choices[at]).toBe('switch 2');
  });

  it('takes the only move of a recharge request without asking the calculator', () => {
    // Hyper Beam in slot 2: on the recharge turn the request lists one move at slot 1, which is not truth's slot 1.
    const { choices, offered, seen } = play(
      mon('Pikachu', ['Thunderbolt', 'Hyper Beam']),
      mon('Blissey', ['Soft-Boiled'], TANK),
      4,
    );
    const recharge = seen.findIndex((o) => o.request.includes('"recharge"'));
    expect(recharge).toBeGreaterThan(0);
    expect(offered[recharge]!.filter((a) => a.kind === 'move' && a.modifier === undefined)).toHaveLength(1);
    expect(choices.filter((c) => c !== 'default')[recharge - 1]).toBe('move 1');
  });

  it('reads move ids from the request, not from the truth', () => {
    const { seen } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled'], TANK));
    const decide = oracleMaxDamage.start({ format: FORMAT, side: 'p1', seed: 1 });
    const o = structuredClone(seen[1]!) as { truth: { sides: { p1: { active: { moves: unknown[] } } } } } & OracleObservation;
    o.truth.sides.p1.active.moves.reverse();
    expect(decide(o)).toEqual({ kind: 'move', slot: 2 });
    // With one plain move listed, a truth that has nothing to do with the request changes nothing.
    const base = structuredClone(seen[1]!) as typeof o;
    base.truth.sides.p1.active.moves = [{ id: 'notamove', pp: 1, maxPp: 1 }];
    const locked: OracleObservation = { ...base, legalActions: [{ kind: 'move', slot: 1 }] };
    expect(decide(locked)).toEqual({ kind: 'move', slot: 1 });
  });

  it('throws, naming the side and slot, when the request lists no move in a listed slot', () => {
    const { seen } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled'], TANK));
    const decide = oracleMaxDamage.start({ format: FORMAT, side: 'p1', seed: 1 });
    const o = { ...structuredClone(seen[1]!), request: JSON.stringify({ active: [{ moves: [{ id: 'quickattack' }] }] }) };
    expect(() => decide(o)).toThrow(/\(p1\).*slot 2/);
  });

  it('never uses a gimmick', () => {
    const { choices, offered } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled']), 4);
    expect(offered.some((list) => list.some((a) => a.kind === 'move' && a.modifier === 'terastallize'))).toBe(true);
    expect(choices.length).toBeGreaterThan(1);
    expect(choices.every((c) => c === 'default' || /^(move \d+|switch \d+)$/.test(c))).toBe(true);
  });

  it('takes default at team preview', () => {
    const { choices } = play(mon('Pikachu', ['Thunderbolt']), mon('Blissey', ['Soft-Boiled']));
    expect(choices[0]).toBe('default');
  });

  it('will not start outside Generation 9', () => {
    expect(() => oracleMaxDamage.start({ format: toFormatId('gen7randombattle'), side: 'p1', seed: 1 })).toThrow(/Generation 9/);
  });
});
