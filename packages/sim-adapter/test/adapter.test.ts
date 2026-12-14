import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { IllegalChoiceError, SimulatorError, actionToChoice, toFormatId, toSeed } from '@battlelens/core';
import type { Action, View } from '@battlelens/core';
import {
  create,
  generateTeam,
  importTeam,
  leadWith,
  legalActions,
  logOf,
  requestOf,
  reseed,
  restore,
  snapshot,
  statusOf,
  step,
  teamSize,
  truthOf,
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

  // The simulator writes the wall-clock second into its log as "|t:|<seconds>" lines, so two battles
  // made in different seconds differ in those lines and must differ in nothing else. The clock is
  // moved between the two battles: comparing the snapshot texts passed whenever both were made in
  // the same second and failed in CI when a second boundary fell between them.
  it('gives the same battle for the same format, seed and teams', () => {
    const withoutClockLines = (text: string): unknown => {
      const parsed = JSON.parse(text) as { log: string[] };
      return { ...parsed, log: parsed.log.filter((line) => !line.startsWith('|t:|')) };
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      const first = snapshot(randomBattle());
      vi.setSystemTime(new Date('2026-01-01T00:00:05Z'));
      const second = snapshot(randomBattle());
      // The clock lines differ, or the comparison below would not show that they are left out.
      expect(second).not.toBe(first);
      expect(withoutClockLines(second)).toEqual(withoutClockLines(first));
    } finally {
      vi.useRealTimers();
    }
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

  it('lists Ultra Burst, and the simulator takes it once', () => {
    const necrozma = set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser']);
    const battle = started(team(necrozma), team(BLISSEY));
    expect(legalActions(battle, 'p1', 'omniscient').map(actionToChoice)).toContain('move 1 ultra');
    step(battle, { p1: { kind: 'move', slot: 1, modifier: 'ultra' }, p2: MOVE_1 });
    expect(logOf(battle).some((line) => line.startsWith('|-burst|'))).toBe(true);
    expect(legalActions(battle, 'p1', 'omniscient').map(actionToChoice)).not.toContain('move 1 ultra');
  });

  it('refuses an Ultra Burst from a Pokémon that cannot do it', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    expect(() => step(battle, { p1: { kind: 'move', slot: 1, modifier: 'ultra' }, p2: MOVE_1 })).toThrow(IllegalChoiceError);
  });

  it('still reports Dynamax as a gimmick it cannot express', () => {
    const battle = create({ format: toFormatId('gen8randombattle'), seed: toSeed([1, 2, 3, 4]), teams: { p1: team(PIKACHU), p2: team(BLISSEY) } });
    expect(() => legalActions(battle, 'p1', 'omniscient')).toThrow(/canDynamax/);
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

describe('legalActions when the request says maybeDisabled', () => {
  // Imprison disables every move the target shares with its user. The target is not told which: its
  // request lists the move as usable and only says maybeDisabled.
  const mew = team(set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss']));
  const slots = (actions: readonly Action[]): number[] => [
    ...new Set(actions.flatMap((action) => (action.kind === 'move' ? [action.slot] : []))),
  ];

  function imprisoned(target: string): SimBattle {
    const battle = started(mew, target);
    step(battle, { p1: MOVE_1, p2: { kind: 'switch', slot: 2 } }); // Imprison; the target comes in
    expect(JSON.parse(requestOf(battle, 'p2') ?? '{}')).toMatchObject({ active: [{ maybeDisabled: true }] });
    return battle;
  }

  it('omniscient view: the move a hidden Imprison disables is not offered, and the simulator refuses it', () => {
    const battle = imprisoned(team(MAGIKARP, BLISSEY));
    expect(slots(legalActions(battle, 'p2', 'omniscient'))).toEqual([2]);
    let thrown: unknown;
    try {
      step(battle, { p1: MOVE_2, p2: MOVE_1 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalChoiceError);
    expect(thrown).toMatchObject({ side: 'p2', choice: 'move 1' });
    expect((thrown as IllegalChoiceError).reason).toMatch(/disabled/);
  });

  it('omniscient view: the other move is accepted', () => {
    const battle = imprisoned(team(MAGIKARP, BLISSEY));
    step(battle, { p1: MOVE_2, p2: MOVE_2 });
    expect(logOf(battle)).toContain('|move|p2a: Blissey|Soft-Boiled|p2a: Blissey');
  });

  it('player view: every move is offered and reported as possibly illegal, and no switch is', () => {
    const battle = imprisoned(team(MAGIKARP, BLISSEY));
    const actions = legalActions(battle, 'p2', 'player');
    expect(slots(actions)).toEqual([1, 2]);
    expect(actions.filter((a) => a.kind === 'move').every((a) => a.possiblyIllegal === true)).toBe(true);
    expect(actions.filter((a) => a.kind === 'switch')).toEqual([{ kind: 'switch', slot: 2 }]);
  });

  it('omniscient view: when Imprison leaves no usable move, each listed move is offered without a modifier and becomes Struggle', () => {
    const onlyTheSharedMove = set('Blissey', ['Ability: Natural Cure', 'Tera Type: Water'], ['Seismic Toss']);
    const battle = imprisoned(team(MAGIKARP, onlyTheSharedMove));
    // The request offers Tera, because the player is not told that the move is disabled.
    expect(legalActions(battle, 'p2', 'player')).toContainEqual({
      kind: 'move',
      slot: 1,
      modifier: 'terastallize',
      possiblyIllegal: true,
    });
    expect(legalActions(battle, 'p2', 'omniscient').filter((a) => a.kind === 'move')).toEqual([MOVE_1]);
    step(battle, { p1: MOVE_2, p2: MOVE_1 });
    expect(logOf(battle).some((line) => line.startsWith('|move|p2a: Blissey|Struggle|'))).toBe(true);
  });
});

describe('step when the simulator would accept a choice and drop its modifier', () => {
  // A Pokémon locked into Outrage must repeat it. The simulator takes "move 1 terastallize" from it as
  // plain Outrage, without Terastallizing and without an error.
  // The locked Pokémon is p2's, whose choice is the last to arrive: accepted, it would run the turn.
  const skarmory = team(set('Skarmory', ['Ability: Keen Eye'], ['Roost']));
  const dragonite = team(set('Dragonite', ['Ability: Inner Focus', 'Tera Type: Dragon'], ['Outrage', 'Roost']));

  function lockedIntoOutrage(): SimBattle {
    const battle = started(skarmory, dragonite);
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Roost; Outrage, which Skarmory resists
    expect(legalActions(battle, 'p2', 'omniscient')).toEqual([MOVE_1]);
    return battle;
  }

  it.each(['terastallize', 'mega', 'ultra'] as const)('refuses "move 1 %s" for a forced move and does not run the turn', (modifier) => {
    const battle = lockedIntoOutrage();
    let thrown: unknown;
    try {
      step(battle, { p1: MOVE_1, p2: { kind: 'move', slot: 1, modifier } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalChoiceError);
    const illegal = thrown as IllegalChoiceError;
    expect(illegal.side).toBe('p2');
    expect(illegal.choice).toBe(`move 1 ${modifier}`);
    expect(illegal.reason).toContain(`dropped "${modifier}"`);
    expect(statusOf(battle).turn).toBe(2);
    expect(truthOf(battle).sides.p2.active?.terastallized).toBeNull();
  });

  it('still accepts the forced move without a modifier', () => {
    const battle = lockedIntoOutrage();
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle).turn).toBe(3);
    expect(logOf(battle).filter((line) => line.startsWith('|move|p2a: Dragonite|Outrage|'))).toHaveLength(2);
  });

  it('still Terastallizes when the simulator honours the modifier', () => {
    const battle = started(skarmory, dragonite);
    step(battle, { p1: MOVE_1, p2: { kind: 'move', slot: 2, modifier: 'terastallize' } });
    expect(truthOf(battle).sides.p2.active?.terastallized).toBe('Dragon');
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
  // It starts a Node process. The timeout leaves room for a loaded machine; nothing is asserted about time.
  it('loads under plain Node with tsx, the way scripts and benchmarks start package code', { timeout: 30_000 }, () => {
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
      timeout: 25_000,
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

describe('truthOf', () => {
  it('has no active Pokémon, no weather and no conditions during team preview', () => {
    const battle = create({ format: AG, seed: SEED, teams: { p1: STRONG, p2: WEAK_THREE } });
    const empty = { active: null, team: expect.any(Array), conditions: {}, slotConditions: {}, totalFainted: 0 };
    const truth = truthOf(battle);
    expect(truth).toEqual({
      format: AG,
      field: {},
      weather: null,
      terrain: null,
      sides: { p1: { ...empty, pokemonLeft: 2 }, p2: { ...empty, pokemonLeft: 3 } },
    });
    expect(truth.sides.p1.team.map((p) => p.species)).toEqual(['Pikachu', 'Blissey']);
    expect(truth.sides.p2.team.map((p) => p.species)).toEqual(['Magikarp', 'Feebas', 'Caterpie']);
  });

  it('reports the whole team of each side, the active Pokémon included, with the moves of those on the bench', () => {
    const battle = started(STRONG, WEAK_THREE);
    const { p1, p2 } = truthOf(battle).sides;
    expect(p1.team).toHaveLength(2);
    expect(p1.team[0]).toEqual(p1.active);
    expect(p1.team[1]).toMatchObject({ species: 'Blissey', ability: 'naturalcure', baseAbility: 'naturalcure' });
    expect(p1.team[1]?.moves.map((m) => m.id)).toEqual(['seismictoss', 'softboiled']);
    expect(p2.team.map((p) => p.species)).toEqual(['Magikarp', 'Feebas', 'Caterpie']);
  });

  it("reports the active Pokémon's forme, item, Tera state and the PP left on each move", () => {
    const battle = started(STRONG, team(BLISSEY));
    step(battle, { p1: MOVE_2, p2: MOVE_2 }); // Quick Attack; Soft-Boiled
    expect(truthOf(battle).sides.p1.active).toMatchObject({
      species: 'Pikachu',
      item: '',
      terastallized: null,
      moves: [
        { id: 'thunderbolt', pp: 24, maxPp: 24 },
        { id: 'quickattack', pp: 47, maxPp: 48 },
      ],
      volatiles: {},
    });
    expect(truthOf(battle).sides.p1.active?.volatiles).toEqual({});
  });

  it('reports a choice lock as a volatile tied to the locked move', () => {
    const scarfed = set('Pikachu @ Choice Scarf', ['Ability: Static'], ['Quick Attack', 'Thunderbolt']);
    const battle = started(team(scarfed), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    expect(truthOf(battle).sides.p1.active).toMatchObject({
      item: 'choicescarf',
      volatiles: { choicelock: { move: 'quickattack' } },
    });
  });

  it('reports the move that set a partial trap as the volatile\'s source, and no other volatile has one', () => {
    const spinner = set('Blissey', ['Ability: Natural Cure'], ['Fire Spin']);
    const battle = started(team(spinner), team(BLISSEY));
    // Fire Spin can miss; the seed is fixed, so the number of turns needed is too.
    for (let turn = 0; turn < 6 && !truthOf(battle).sides.p2.active?.volatiles['partiallytrapped']; turn++) {
      step(battle, { p1: MOVE_1, p2: MOVE_2 });
    }
    const { volatiles } = truthOf(battle).sides.p2.active!;
    expect(volatiles['partiallytrapped']).toMatchObject({ source: 'firespin' });
    for (const [id, volatile] of Object.entries(volatiles)) {
      if (id !== 'partiallytrapped') expect(volatile).not.toHaveProperty('source');
    }
  });

  it('gives no source to a volatile that is not a partial trap, though the simulator keeps its source effect', () => {
    const taunter = set('Blissey', ['Ability: Natural Cure'], ['Taunt']);
    const battle = started(team(taunter), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    const taunt = truthOf(battle).sides.p2.active?.volatiles['taunt'];
    expect(taunt).toBeDefined();
    expect(taunt).not.toHaveProperty('source');
  });

  it('reports the weather and a screen, each with the turns it has left', () => {
    const ninetales = set('Ninetales-Alola @ Light Clay', ['Ability: Snow Warning'], ['Aurora Veil']);
    const battle = started(team(ninetales), team(BLISSEY));
    expect(truthOf(battle).weather).toEqual({ id: 'snowscape', duration: 5 });
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    const truth = truthOf(battle);
    expect(truth.weather).toEqual({ id: 'snowscape', duration: 4 });
    // Eight turns with Light Clay, less the turn that has just ended.
    expect(truth.sides.p1.conditions).toEqual({ auroraveil: { duration: 7, order: expect.any(Number) as number } });
    expect(truth.sides.p2.conditions).toEqual({});
  });

  it('reports the Tera type, the HP of a Substitute and the Protect counter', () => {
    const blissey = set('Blissey', ['Ability: Natural Cure', 'Tera Type: Water'], ['Substitute', 'Protect']);
    const battle = started(team(blissey), team(MAGIKARP));
    step(battle, { p1: { kind: 'move', slot: 1, modifier: 'terastallize' }, p2: MOVE_1 });
    const afterSubstitute = truthOf(battle).sides.p1.active;
    expect(afterSubstitute?.terastallized).toBe('Water');
    // A quarter of Blissey's 651 HP, rounded down.
    expect(afterSubstitute?.volatiles).toEqual({ substitute: { hp: 162, order: expect.any(Number) as number } });
    step(battle, { p1: MOVE_2, p2: MOVE_1 });
    expect(truthOf(battle).sides.p1.active?.volatiles).toEqual({
      substitute: { hp: 162, order: expect.any(Number) as number },
      stall: { counter: 3, duration: 1, order: expect.any(Number) as number },
    });
  });

  it('reports the forme a Pokémon has changed into', () => {
    const charizard = set('Charizard @ Charizardite Y', ['Ability: Blaze'], ['Roost']);
    const battle = started(team(charizard), team(MAGIKARP));
    expect(truthOf(battle).sides.p1.active?.species).toBe('Charizard');
    step(battle, { p1: { kind: 'move', slot: 1, modifier: 'mega' }, p2: MOVE_1 });
    expect(truthOf(battle).sides.p1.active).toMatchObject({ species: 'Charizard-Mega-Y', item: 'charizarditey' });
  });

  it('reports a delayed move on the slot it will hit, with the turn it is due', () => {
    const slowking = set('Slowking', ['Ability: Regenerator'], ['Future Sight']);
    const battle = started(team(slowking), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    const truth = truthOf(battle);
    expect(truth.sides.p2.slotConditions).toEqual({ futuremove: { move: 'futuresight', by: 'Slowking', endingTurn: 2, order: expect.any(Number) as number } });
    expect(truth.sides.p1.slotConditions).toEqual({});
  });

  it('reads the battle without changing it', () => {
    const battle = started(STRONG, team(BLISSEY));
    const before = snapshot(battle);
    truthOf(battle);
    requestOf(battle, 'p1');
    expect(snapshot(battle)).toBe(before);
  });

  it('reads the richer truth without changing the battle, mid-fight with boosts, status and terrain', () => {
    const lead = set('Pikachu @ Booster Energy', ['Ability: Protosynthesis'], ['Swords Dance', 'Thunder Wave']);
    // Rillaboom, not an Electric type: Thunder Wave cannot paralyse an Electric type.
    const foe = set('Rillaboom', ['Ability: Grassy Surge'], ['Spikes']);
    const battle = started(team(lead), team(foe));
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Swords Dance; Spikes
    step(battle, { p1: { kind: 'move', slot: 2 }, p2: MOVE_1 }); // Thunder Wave; Spikes
    expect(truthOf(battle).sides.p2.active?.status).toBe('par');
    expect(truthOf(battle).sides.p1.active?.boosts.atk).toBe(2);
    expect(truthOf(battle).terrain?.id).toBe('grassyterrain');
    const before = snapshot(battle);
    truthOf(battle);
    expect(snapshot(battle)).toBe(before);
  });

  it('reports level, ability, nature, EVs, IVs, boosts, status, HP and gender for a scripted set', () => {
    const jolly = set(
      'Pikachu (F)',
      ['Ability: Static', 'Level: 50', 'Jolly Nature', 'EVs: 252 Atk / 4 Def / 252 Spe', 'IVs: 0 SpA'],
      ['Swords Dance'],
    );
    const battle = started(team(jolly), team(BLISSEY));
    const active = truthOf(battle).sides.p1.active;
    expect(active).toMatchObject({
      level: 50,
      ability: 'static',
      nature: 'Jolly',
      evs: { hp: 0, atk: 252, def: 4, spa: 0, spd: 0, spe: 252 },
      ivs: { hp: 31, atk: 31, def: 31, spa: 0, spd: 31, spe: 31 },
      boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 },
      status: '',
      gender: 'F',
      transformed: false,
      transformedInto: null,
      // Pikachu's base stats 55, 40, 50, 50, 90 at level 50 with this set; Jolly raises Speed and lowers Sp. Atk.
      stats: { atk: 107, def: 61, spa: 49, spd: 70, spe: 156 },
    });
    expect(Object.keys(active?.evs ?? {}).sort()).toEqual(['atk', 'def', 'hp', 'spa', 'spd', 'spe']);
    expect(Object.keys(active?.ivs ?? {}).sort()).toEqual(['atk', 'def', 'hp', 'spa', 'spd', 'spe']);
    expect(Object.keys(active?.boosts ?? {}).sort()).toEqual([
      'accuracy',
      'atk',
      'def',
      'evasion',
      'spa',
      'spd',
      'spe',
    ]);
    expect(active?.hp).toBe(active?.maxHp);
  });

  it('reports a Pokémon transformed by Imposter: the copied species and stats, its own level and HP', () => {
    const ditto = set('Ditto', ['Ability: Imposter', 'Level: 50'], ['Transform']);
    const battle = started(team(ditto), team(BLISSEY));
    const { p1, p2 } = truthOf(battle).sides;
    expect(p2.active).toMatchObject({ species: 'Blissey', transformed: false, level: 100 });
    expect(p1.active).toMatchObject({ species: 'Blissey', transformed: true, level: 50, ability: 'naturalcure' });
    // The copied ability replaces `ability` only: the base ability is still its own.
    expect(p1.active?.baseAbility).toBe('imposter');
    expect(p1.active?.stats).toEqual(p2.active?.stats);
    expect(p1.active?.maxHp).toBeLessThan(p2.active?.maxHp ?? 0);
  });

  it('reports no nature when the set names none', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    expect(truthOf(battle).sides.p1.active?.nature).toBe('');
  });

  it('reports boosts, status and HP as a turn changes them', () => {
    const lead = set('Pikachu', ['Ability: Static'], ['Swords Dance', 'Thunder Wave', 'Thunderbolt']);
    const battle = started(team(lead), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Swords Dance; Seismic Toss
    const afterDance = truthOf(battle).sides;
    expect(afterDance.p1.active?.boosts.atk).toBe(2);
    expect(afterDance.p1.active?.hp).toBeLessThan(afterDance.p1.active?.maxHp ?? 0);
    step(battle, { p1: { kind: 'move', slot: 2 }, p2: MOVE_1 }); // Thunder Wave; Seismic Toss
    expect(truthOf(battle).sides.p2.active?.status).toBe('par');
  });

  it('shows an entry ability in the opponent boosts', () => {
    const gyarados = set('Gyarados', ['Ability: Intimidate'], ['Splash']);
    const battle = started(team(gyarados), team(BLISSEY));
    expect(truthOf(battle).sides.p2.active?.boosts.atk).toBe(-1);
    expect(truthOf(battle).sides.p1.active?.ability).toBe('intimidate');
  });

  it('reports Spikes layers', () => {
    const spiker = set('Ferrothorn', ['Ability: Iron Barbs'], ['Spikes']);
    const battle = started(team(spiker), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(truthOf(battle).sides.p2.conditions).toEqual({ spikes: { layers: 1, order: expect.any(Number) as number } });
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(truthOf(battle).sides.p2.conditions).toEqual({ spikes: { layers: 2, order: expect.any(Number) as number } });
  });

  it('numbers a side condition anew when it is set again after it was removed, but not when a layer is added', () => {
    const spiker = set('Ferrothorn', ['Ability: Iron Barbs'], ['Spikes', 'Splash']);
    const defogger = set('Corviknight', ['Ability: Pressure'], ['Splash', 'Defog']);
    const battle = started(team(spiker), team(defogger));
    const orderOf = (): number | undefined => truthOf(battle).sides.p2.conditions['spikes']?.order;
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const first = orderOf();
    expect(first).toBeGreaterThan(0);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(orderOf()).toBe(first);
    step(battle, { p1: MOVE_2, p2: MOVE_2 });
    expect(truthOf(battle).sides.p2.conditions['spikes']).toBeUndefined();
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(orderOf()).toBeGreaterThan(first ?? 0);
  });

  it('numbers a major status and a volatile', () => {
    const blissey = set('Blissey', ['Ability: Natural Cure'], ['Substitute', 'Splash']);
    const toxer = set('Toxapex', ['Ability: Regenerator'], ['Toxic', 'Splash']);
    const battle = started(team(blissey), team(toxer));
    step(battle, { p1: MOVE_2, p2: MOVE_1 });
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    const mon = truthOf(battle).sides.p1.active;
    expect(mon?.volatiles['substitute']?.order).toBeGreaterThan(0);
    expect(mon?.status).toBe('tox');
    expect(mon?.statusOrder).toBeGreaterThan(0);
    expect(truthOf(battle).sides.p2.active?.statusOrder).toBeUndefined();
  });

  it('reports no terrain at first and the terrain once it is set', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    expect(truthOf(battle).terrain).toBeNull();
    const surger = set('Pincurchin', ['Ability: Electric Surge'], ['Splash']);
    const surged = started(team(surger), team(BLISSEY));
    expect(truthOf(surged).terrain).toEqual({ id: 'electricterrain', duration: 5 });
  });

  it('reports the stat Protosynthesis stored for a Pokémon holding Booster Energy', () => {
    const lead = set('Roaring Moon @ Booster Energy', ['Ability: Protosynthesis'], ['Splash']);
    const battle = started(team(lead), team(BLISSEY));
    const volatiles = truthOf(battle).sides.p1.active?.volatiles ?? {};
    expect(volatiles['protosynthesis']?.bestStat).toBe('atk');
  });
});

describe('reseed', () => {
  const STRIKER = team(set('Pikachu', ['Ability: Static'], ['Thunderbolt']));
  const TARGET = team(BLISSEY);

  function withoutTimes(log: readonly string[]): string[] {
    return log.filter((line) => !line.startsWith('|t:|'));
  }

  it('gives copies of one snapshot the same future when they are reseeded alike', () => {
    const text = snapshot(started(STRIKER, TARGET));
    const a = restore(text);
    reseed(a, toSeed([9, 8, 7, 6]));
    // The reseed must be visible in the snapshot, or the comparison below proves nothing.
    expect(JSON.parse(snapshot(a))).not.toEqual(JSON.parse(text));
    const b = restore(snapshot(a));
    step(a, { p1: MOVE_1, p2: MOVE_1 });
    step(b, { p1: MOVE_1, p2: MOVE_1 });
    expect(withoutTimes(logOf(a))).toEqual(withoutTimes(logOf(b)));
  });

  it('gives different seeds different outcomes for a damaging move', () => {
    const text = snapshot(started(STRIKER, TARGET));
    const hps = new Set<number | undefined>();
    for (let i = 1; i <= 10; i++) {
      const copy = restore(text);
      reseed(copy, toSeed([i, 2 * i, 3 * i, 5 * i]));
      step(copy, { p1: MOVE_1, p2: MOVE_1 });
      hps.add(truthOf(copy).sides.p2.active?.hp);
    }
    expect(hps.size).toBeGreaterThan(1);
  });

  it('refuses a battle that has ended', () => {
    const battle = started(STRONG, team(MAGIKARP));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle).ended).toBe(true);
    expect(() => reseed(battle, SEED)).toThrow(SimulatorError);
  });

  it('leaves the original battle untouched when a copy is reseeded', () => {
    const original = started(STRIKER, TARGET);
    const before = snapshot(original);
    const copy = restore(before);
    reseed(copy, toSeed([5, 5, 5, 5]));
    expect(snapshot(copy)).not.toBe(before);
    expect(snapshot(original)).toBe(before);
  });
});

describe('requestOf', () => {
  const parsed = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

  it("gives a side's request as the JSON text the simulator sends: team preview, then moves", () => {
    const battle = create({ format: AG, seed: SEED, teams: { p1: STRONG, p2: WEAK_THREE } });
    expect(parsed(requestOf(battle, 'p1'))).toMatchObject({ teamPreview: true, side: { id: 'p1' } });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    expect(parsed(requestOf(battle, 'p2'))).toMatchObject({
      active: [{ moves: [{ id: 'splash' }] }],
      side: { id: 'p2', pokemon: [{ ident: 'p2: Magikarp' }, { ident: 'p2: Feebas' }, { ident: 'p2: Caterpie' }] },
    });
  });

  it('gives the forced switch to the side that must switch and the wait request to the other', () => {
    const battle = started(STRONG, WEAK_THREE);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(parsed(requestOf(battle, 'p2'))).toMatchObject({ forceSwitch: [true], side: { id: 'p2' } });
    expect(parsed(requestOf(battle, 'p1'))).toMatchObject({ wait: true, side: { id: 'p1' } });
  });

  it('is null once the battle has ended', () => {
    const battle = started(STRONG, team(MAGIKARP));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle).ended).toBe(true);
    expect(requestOf(battle, 'p1')).toBeNull();
    expect(requestOf(battle, 'p2')).toBeNull();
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
