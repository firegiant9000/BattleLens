import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, LegalAction } from '@battlelens/core';
import { importTeam } from '@battlelens/sim-adapter';
import { random } from '@battlelens/agents';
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

function recordTeam(text: string): RecordTeam {
  return { packed: importTeam(text), source: { kind: 'fixture', id: 'test' } };
}

/** Plays one game with the agent as p1 and returns what p1 chose and what it was offered. */
function play(p1: string, p2: string) {
  const offered: LegalAction[][] = [];
  const spy: OracleAgent = {
    kind: 'oracle',
    info: oracleMaxDamage.info,
    start(game) {
      const decide = oracleMaxDamage.start(game);
      return (observation: OracleObservation): Action => {
        offered.push([...observation.legalActions]);
        return decide(observation);
      };
    },
  };
  const record = playGame({
    format: FORMAT,
    seed: seed4(910_000),
    teams: { p1: recordTeam(p1), p2: recordTeam(p2) },
    agents: { p1: spy, p2: random },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
  expect(record.compromised).toBeNull();
  const choices = record.events.filter((e) => e.side === 'p1' && 'choice' in e).map((e) => (e as { choice: string }).choice);
  return { record, choices, offered };
}

const firstAfterPreview = (choices: readonly string[]): string | undefined => choices.find((c) => c !== 'default');

describe('oracle-max-damage', () => {
  it('picks the move that does the most damage', () => {
    // Blissey's Defense is its low stat, so the evs go there; Thunderbolt must still beat Quick Attack.
    const { choices } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled'], '252 HP / 252 Def'));
    expect(firstAfterPreview(choices)).toBe('move 2');
  });

  it('picks another move when the strongest does nothing', () => {
    const { choices } = play(mon('Pikachu', ['Thunderbolt', 'Quick Attack']), mon('Dugtrio', ['Earthquake']));
    expect(firstAfterPreview(choices)).toBe('move 2');
  });

  it('takes the first listed move when it has only status moves', () => {
    const { choices } = play(mon('Blissey', ['Soft-Boiled', 'Toxic']), mon('Pikachu', ['Thunderbolt']));
    expect(firstAfterPreview(choices)).toBe('move 1');
  });

  it('never uses a gimmick', () => {
    const { choices, offered } = play(mon('Pikachu', ['Quick Attack', 'Thunderbolt']), mon('Blissey', ['Soft-Boiled']));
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
