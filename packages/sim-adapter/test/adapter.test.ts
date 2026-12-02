import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { IllegalChoiceError, SimulatorError, toFormatId, toSeed } from '@battlelens/core';
import type { Action, View } from '@battlelens/core';
import {
  create,
  generateTeam,
  importTeam,
  leadWith,
  legalActions,
  logOf,
  restore,
  snapshot,
  statusOf,
  step,
  teamSize,
  validateTeam,
} from '../src/index.js';
import type { SimBattle } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
// National Dex AG bans nothing, has team preview, and allows Mega, Z and Tera.
const AG = toFormatId('gen9nationaldexag');
const SEED = toSeed([1, 2, 3, 4]);
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const MOVE_1: Action = { kind: 'move', slot: 1 };
const MOVE_2: Action = { kind: 'move', slot: 2 };
const DEFAULT: Action = { kind: 'default' };

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}

function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

const PIKACHU = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']);
const MAGIKARP = set('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
const FEEBAS = set('Feebas', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
const CATERPIE = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);

const STRONG = team(PIKACHU, BLISSEY);
const WEAK_THREE = team(MAGIKARP, FEEBAS, CATERPIE);

/** A constructed-team battle taken through team preview to the first move request. */
function started(p1: string, p2: string): SimBattle {
  const battle = create({ format: AG, seed: SEED, teams: { p1, p2 } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return battle;
}

function randomBattle(): SimBattle {
  return create({
    format: RANDOM,
    seed: SEED,
    teams: { p1: generateTeam(RANDOM, toSeed([1, 1, 1, 1])), p2: generateTeam(RANDOM, toSeed([2, 2, 2, 2])) },
  });
}

describe('create', () => {
  it('starts a Random Battle at turn 1, because that format has no team preview', () => {
    const battle = randomBattle();
    expect(statusOf(battle)).toEqual({ turn: 1, ended: false, winner: null });
    expect(legalActions(battle, 'p1', 'omniscient').length).toBeGreaterThan(0);
    expect(legalActions(battle, 'p2', 'omniscient').length).toBeGreaterThan(0);
  });

  it('starts a constructed-team format at team preview, where the only action is the default order', () => {
    const battle = create({ format: AG, seed: SEED, teams: { p1: STRONG, p2: WEAK_THREE } });
    expect(statusOf(battle).turn).toBe(0);
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([DEFAULT]);
    expect(legalActions(battle, 'p2', 'player')).toEqual([DEFAULT]);
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    expect(statusOf(battle).turn).toBe(1);
  });

  it('gives the same battle for the same format, seed and teams', () => {
    expect(snapshot(randomBattle())).toBe(snapshot(randomBattle()));
  });

  // The simulator resolves `ou` to gen9ou. An alias is refused so that an id names one format only.
  it.each(['gen9doesnotexist', 'ou'])('rejects %j, which is not the id of a simulator format', (id) => {
    const options = { format: toFormatId(id), seed: SEED, teams: { p1: STRONG, p2: STRONG } };
    expect(() => create(options)).toThrow(SimulatorError);
  });

  it('rejects a format that is not singles', () => {
    const options = { format: toFormatId('gen9doublesou'), seed: SEED, teams: { p1: STRONG, p2: STRONG } };
    expect(() => create(options)).toThrow(SimulatorError);
  });

  it.each(['', 'not a packed team'])(
    'rejects the team %j instead of letting the simulator generate an unseeded one',
    (bad) => {
      expect(() => create({ format: RANDOM, seed: SEED, teams: { p1: bad, p2: STRONG } })).toThrow(SimulatorError);
      expect(() => create({ format: RANDOM, seed: SEED, teams: { p1: STRONG, p2: bad } })).toThrow(SimulatorError);
    },
  );
});

describe('snapshot and restore', () => {
  it('writes a string that restores to an identical battle', () => {
    const battle = randomBattle();
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const text = snapshot(battle);
    expect(typeof text).toBe('string');
    const copy = restore(text);
    // Compared as data: the simulator writes a restored battle's top-level keys in another order.
    expect(JSON.parse(snapshot(copy))).toEqual(JSON.parse(text));
    expect(statusOf(copy)).toEqual(statusOf(battle));
    expect(legalActions(copy, 'p1', 'omniscient')).toEqual(legalActions(battle, 'p1', 'omniscient'));
  });

  it('refuses a parsed object, which would share its log array with the source battle', () => {
    const parsed: unknown = JSON.parse(snapshot(randomBattle()));
    expect(() => restore(parsed as string)).toThrow(TypeError);
  });

  it('reports text that is not a snapshot as a simulator error', () => {
    expect(() => restore('not a snapshot')).toThrow(SimulatorError);
  });
});

describe('legalActions', () => {
  it('lists each move, its Tera variant, then the switches, in request order', () => {
    const battle = started(STRONG, WEAK_THREE);
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([
      { kind: 'move', slot: 1 },
      { kind: 'move', slot: 1, modifier: 'terastallize' },
      { kind: 'move', slot: 2 },
      { kind: 'move', slot: 2, modifier: 'terastallize' },
      { kind: 'switch', slot: 2 },
    ]);
  });

  it('gives a forced switch to the side that lost its Pokémon and nothing to the side that waits', () => {
    const battle = started(STRONG, WEAK_THREE);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(legalActions(battle, 'p2', 'omniscient')).toEqual([
      { kind: 'switch', slot: 2 },
      { kind: 'switch', slot: 3 },
    ]);
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([]);
  });

  it('never offers a switch to a fainted Pokémon', () => {
    const battle = started(STRONG, WEAK_THREE);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    step(battle, { p2: { kind: 'switch', slot: 2 } });
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    // Feebas is now in slot 1 and fainted, Magikarp in slot 2 and fainted, Caterpie in slot 3.
    expect(legalActions(battle, 'p2', 'omniscient')).toEqual([{ kind: 'switch', slot: 3 }]);
  });

  it('leaves out a move the request marks as disabled', () => {
    const scarfed = set('Pikachu @ Choice Scarf', ['Ability: Static'], ['Quick Attack', 'Thunderbolt']);
    const battle = started(team(scarfed), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([
      { kind: 'move', slot: 1 },
      { kind: 'move', slot: 1, modifier: 'terastallize' },
    ]);
  });

  it('reports a gimmick it cannot express as an action instead of leaving it out', () => {
    const necrozma = set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser']);
    const battle = started(team(necrozma), team(BLISSEY));
    expect(() => legalActions(battle, 'p1', 'omniscient')).toThrow(SimulatorError);
    expect(() => legalActions(battle, 'p1', 'omniscient')).toThrow(/canUltraBurst/);
    expect(legalActions(battle, 'p2', 'omniscient').length).toBeGreaterThan(0);
  });

  it('rejects a view it does not know', () => {
    expect(() => legalActions(randomBattle(), 'p1', 'spectator' as View)).toThrow(TypeError);
  });
});

describe('legalActions when the request says maybeTrapped', () => {
  const dugtrio = (ability: string): string => team(set('Dugtrio', [`Ability: ${ability}`], ['Earthquake']));
  const switchOut = { kind: 'switch', slot: 2 } as const;

  it('omniscient view: no switch when the hidden Arena Trap is real, and the simulator agrees', () => {
    const battle = started(STRONG, dugtrio('Arena Trap'));
    expect(legalActions(battle, 'p1', 'omniscient').filter((a) => a.kind === 'switch')).toEqual([]);
    expect(() => step(battle, { p1: switchOut, p2: MOVE_1 })).toThrow(IllegalChoiceError);
  });

  it('omniscient view: the switch is offered when the opponent only might have Arena Trap', () => {
    const battle = started(STRONG, dugtrio('Sand Veil'));
    expect(legalActions(battle, 'p1', 'omniscient').filter((a) => a.kind === 'switch')).toEqual([switchOut]);
    step(battle, { p1: switchOut, p2: MOVE_1 });
    expect(statusOf(battle).turn).toBe(2);
  });

  it.each(['Arena Trap', 'Sand Veil'])(
    'player view: the switch is reported as possibly illegal whether or not %s is the real ability',
    (ability) => {
      const battle = started(STRONG, dugtrio(ability));
      const actions = legalActions(battle, 'p1', 'player');
      expect(actions.filter((a) => a.kind === 'switch')).toEqual([{ ...switchOut, possiblyIllegal: true }]);
      expect(actions.filter((a) => a.kind === 'move').every((a) => a.possiblyIllegal === undefined)).toBe(true);
    },
  );

  it('player view: a switch is not flagged when nothing can trap', () => {
    const battle = started(STRONG, WEAK_THREE);
    expect(legalActions(battle, 'p1', 'player').filter((a) => a.kind === 'switch')).toEqual([switchOut]);
  });
});

describe('legalActions for Revival Blessing', () => {
  it('offers only the fainted teammate, and the simulator accepts it', () => {
    const rabsca = set('Rabsca', ['Ability: Synchronize'], ['Revival Blessing']);
    const battle = started(team(MAGIKARP, rabsca, CATERPIE), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Seismic Toss knocks out the level 1 Magikarp
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([
      { kind: 'switch', slot: 2 },
      { kind: 'switch', slot: 3 },
    ]);
    step(battle, { p1: { kind: 'switch', slot: 2 } });
    step(battle, { p1: MOVE_1, p2: MOVE_2 }); // Rabsca uses Revival Blessing

    // Rabsca is in slot 1, the fainted Magikarp in slot 2, the healthy Caterpie in slot 3.
    for (const view of ['omniscient', 'player'] as const) {
      expect(legalActions(battle, 'p1', view)).toEqual([{ kind: 'switch', slot: 2 }]);
    }
    expect(legalActions(battle, 'p2', 'omniscient')).toEqual([]);

    step(battle, { p1: { kind: 'switch', slot: 2 } });
    expect(logOf(battle).some((line) => line.startsWith('|-heal|p1: Magikarp|'))).toBe(true);
    expect(legalActions(battle, 'p1', 'omniscient')).toContainEqual({ kind: 'switch', slot: 2 });
  });
});

describe('step', () => {
  it('throws IllegalChoiceError with the side, the choice and the simulator reason', () => {
    const battle = started(STRONG, WEAK_THREE);
    let thrown: unknown;
    try {
      step(battle, { p1: { kind: 'move', slot: 4 }, p2: MOVE_1 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalChoiceError);
    const illegal = thrown as IllegalChoiceError;
    expect(illegal.side).toBe('p1');
    expect(illegal.choice).toBe('move 4');
    expect(illegal.reason).not.toBe('');
  });

  it('refuses to advance when a side that has to act is given no action', () => {
    const battle = started(STRONG, team(BLISSEY));
    expect(() => step(battle, { p1: MOVE_1 })).toThrow(SimulatorError);
    expect(() => step(battle, {})).toThrow(SimulatorError);
    // Nothing was submitted, so the turn can still be played.
    step(battle, { p1: MOVE_2, p2: MOVE_1 });
    expect(statusOf(battle).turn).toBe(2);
  });

  // The side that lost its Pokémon must switch and the other one waits. If the waiting side is p2, the
  // simulator would take p1's switch, start the next turn, and then accept p2's action for that turn.
  it.each([
    ['p1', STRONG, WEAK_THREE, { p1: MOVE_1, p2: { kind: 'switch', slot: 2 } }],
    ['p2', WEAK_THREE, STRONG, { p1: { kind: 'switch', slot: 2 }, p2: MOVE_1 }],
  ] as const)('refuses an action for %s while it waits, before anything is submitted', (_waiting, p1, p2, actions) => {
    const battle = started(p1, p2);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const before = snapshot(battle);
    expect(() => step(battle, actions)).toThrow(SimulatorError);
    expect(snapshot(battle)).toBe(before);
  });

  it('plays to the end, names the winner, and then accepts nothing more', () => {
    const battle = started(STRONG, team(MAGIKARP));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle)).toEqual({ turn: 1, ended: true, winner: 'p1' });
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([]);
    expect(legalActions(battle, 'p2', 'omniscient')).toEqual([]);
    // A finished battle is a state the caller got wrong, not a choice the simulator weighed and refused.
    expect(() => step(battle, { p1: MOVE_1 })).toThrow(SimulatorError);
    expect(() => step(battle, { p1: MOVE_1, p2: MOVE_1 })).toThrow(SimulatorError);
    expect(() => step(battle, {})).toThrow(SimulatorError);
  });

  it('names p2 as the winner when p2 wins', () => {
    const battle = started(team(MAGIKARP), STRONG);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle).winner).toBe('p2');
  });
});

describe('outside Vitest', () => {
  it('loads under plain Node with tsx, the way scripts and benchmarks start package code', () => {
    // Plain Node gives an ES module only the default export of the CommonJS simulator, so a named
    // value import that works under Vitest fails here.
    const code = [
      "const core = await import('@battlelens/core');",
      "const sim = await import('@battlelens/sim-adapter');",
      "const team = sim.generateTeam(core.toFormatId('gen9randombattle'), core.toSeed([1, 2, 3, 4]));",
      'console.log(sim.teamSize(team));',
    ].join(' ');
    const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', code], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(output.trim()).toBe('6');
  });
});

describe('logOf', () => {
  it('returns a copy, so a caller cannot change the battle log', () => {
    const battle = randomBattle();
    const before = logOf(battle);
    expect(before.length).toBeGreaterThan(0);
    logOf(battle).push('|tampered');
    expect(logOf(battle)).toEqual(before);
  });
});

describe('teams', () => {
  it('generates the same six-Pokémon team for the same seed and a different one for another seed', () => {
    const first = generateTeam(RANDOM, toSeed([9, 8, 7, 6]));
    expect(generateTeam(RANDOM, toSeed([9, 8, 7, 6]))).toBe(first);
    expect(generateTeam(RANDOM, toSeed([9, 8, 7, 5]))).not.toBe(first);
    expect(teamSize(first)).toBe(6);
  });

  it('refuses to generate a team for a format without a team generator', () => {
    expect(() => generateTeam(toFormatId('gen9ou'), SEED)).toThrow(SimulatorError);
    expect(() => generateTeam(toFormatId('gen9doesnotexist'), SEED)).toThrow(SimulatorError);
  });

  it('packs an exported team, and rejects text that holds no Pokémon', () => {
    expect(teamSize(STRONG)).toBe(2);
    expect(STRONG.startsWith('Pikachu|')).toBe(true);
    expect(() => importTeam('')).toThrow(SimulatorError);
    expect(() => importTeam('   \n\n')).toThrow(SimulatorError);
  });

  it('moves one Pokémon to the lead and keeps the others in order', () => {
    expect(leadWith(WEAK_THREE, 0)).toBe(WEAK_THREE);
    expect(leadWith(WEAK_THREE, 2)).toBe(team(CATERPIE, MAGIKARP, FEEBAS));
    expect(() => leadWith(WEAK_THREE, 3)).toThrow(RangeError);
    expect(() => leadWith(WEAK_THREE, -1)).toThrow(RangeError);
  });

  it('validates a team against a format and returns the problems', () => {
    const details = ['Ability: Static', 'EVs: 252 SpA / 252 Spe'];
    expect(validateTeam(AG, team(set('Pikachu', details, ['Thunderbolt'])))).toEqual([]);
    const problems = validateTeam(AG, team(set('Pikachu', details, ['Spore'])));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(/Spore/);
  });

  it('reports an unknown format or an unreadable team instead of validating nothing', () => {
    expect(() => validateTeam(toFormatId('gen9doesnotexist'), STRONG)).toThrow(SimulatorError);
    expect(() => validateTeam(AG, '')).toThrow(SimulatorError);
  });
});
