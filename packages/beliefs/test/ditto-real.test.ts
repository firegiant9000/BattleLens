// S2-22 fix round: the beliefs about an Imposter Ditto, from the view the tracker really gives of a played game.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerAgent, SideId } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import { maxDamage } from '@battlelens/reasoning-agents';
import { movesFirst } from '@battlelens/agents';
import { create, generateTeam, truthOf } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { createPlayerView } from '@battlelens/player-view';
import { beliefsOf, makeSetTable } from '../src/index.js';
import type { PokemonSet, TableSet } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};
const TEAM_WITH_DITTO = 22;
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe('the belief about an Imposter Ditto in a played game', () => {
  it('fits and keeps the true set before, while and after it is transformed', { timeout: 30_000 }, () => {
    const packed = generateTeam(RANDOM, seed4(TEAM_WITH_DITTO));
    const truth = truthOf(create({ format: RANDOM, seed: seed4(0), teams: { p1: packed, p2: packed } })).sides.p1.team;
    const species: Record<string, TableSet[]> = {};
    for (const pokemon of truth) {
      const c = pokemon.created;
      const set: TableSet = {
        moves: [...c.moves].sort(byCodeUnit),
        item: c.item,
        ability: c.ability,
        teraType: c.teraType,
        level: c.level,
        evs: c.evs,
        ivs: c.ivs,
        nature: c.nature,
        count: 1,
      };
      (species[pokemon.species] ??= []).push(set);
    }
    const table = makeSetTable({ format: RANDOM, simulator: 'test', teams: 1, firstSeed: TEAM_WITH_DITTO, species });
    const trueSet = (name: string): PokemonSet => {
      const { count: _count, ...plain } = species[name]![0]!;
      return plain;
    };

    const phases = new Map<string, number>();
    const misses: string[] = [];
    const watching: PlayerAgent = {
      kind: 'player',
      info: movesFirst.info,
      start(game: GameStart) {
        const decide = movesFirst.start(game);
        const ownView = createPlayerView(game);
        return (observation): Action => {
          const view = ownView(observation);
          const opposing = view.tracked.sides[view.side === 'p1' ? 'p2' : 'p1'];
          const beliefs = beliefsOf(view, table);
          opposing.team.forEach((pokemon, i) => {
            if (pokemon.firstSpecies !== 'Ditto') return;
            const transformed = pokemon.species !== 'Ditto';
            const phase = `${opposing.active?.name === pokemon.name ? 'active' : 'bench'}-${transformed ? 'transformed' : 'plain'}`;
            phases.set(phase, (phases.get(phase) ?? 0) + 1);
            const belief = beliefs[i]!;
            const want = JSON.stringify(trueSet('Ditto'));
            const weight = belief.sets.filter((w) => JSON.stringify(w.set) === want).reduce((t, w) => t + w.weight, 0);
            if (!belief.fits || weight <= 0) misses.push(`${phase}: fits=${belief.fits} weight=${weight} moves=${pokemon.moves.join(',')}`);
            if (phase === 'bench-plain' && pokemon.moves.includes('transform')) phases.set('left-after-transform', 1);
          });
          return decide(observation);
        };
      },
    };
    const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });
    const leaving: PlayerAgent = {
      kind: 'player',
      info: maxDamage.info,
      start(game: GameStart) {
        const decide = maxDamage.start(game);
        const ownView = createPlayerView(game);
        return (observation): Action => {
          const own = ownView(observation);
          // The inner agent is handed every observation, so its tracker sees every line; the switch replaces its answer.
          const answer = decide(observation);
          const active = own.tracked.sides[own.side].active;
          if (own.team.find((p) => p.active)?.species === 'Ditto' && active !== null && active.species !== 'Ditto') {
            const out = observation.legalActions.find((a) => a.kind === 'switch');
            if (out !== undefined) return out;
          }
          return answer;
        };
      },
    };
    const agents: Record<SideId, PlayerAgent> = { p1: leaving, p2: watching };
    // Each game is a different battle seed; p1 takes its transformed Ditto off the field, so p2 sees it before and
    // while transformed (first game: it stays), and after it left. No game may be compromised.
    const compromised: unknown[] = [];
    for (let s = 0; s < 31; s++) {
      const record = playGame({
        format: RANDOM,
        seed: seed4(s),
        teams: { p1: team(TEAM_WITH_DITTO), p2: team(1022) },
        agents,
        agentSeeds: { p1: 1, p2: 2 },
        provenance: PROVENANCE,
      });
      if (record.compromised !== null) compromised.push({ seed: s, ...record.compromised });
    }
    expect(compromised).toEqual([]);
    expect(misses).toEqual([]);
    // The game really reached each phase the belief is asked about.
    expect([...phases.keys()].sort()).toEqual(['active-plain', 'active-transformed', 'bench-plain', 'left-after-transform']);
  });
});
