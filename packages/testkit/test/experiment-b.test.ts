// Port of round-2 Experiment B (exp/b_state.js), parts B1, B1b, B2 and B3: a battle restored from a
// snapshot string is the same battle as the one it was taken from, and stays the same when both go on.
// B4 and B5 are not ported. Expected values are those of round 2's out_b.txt on the same pinned
// simulator; the Disable and Taunt lines are new, because round 2 did not assert either.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { actionToChoice, toFormatId, toSeed } from '@battlelens/core';
import type { Action, FormatId, MoveModifier, SideId } from '@battlelens/core';
import {
  create,
  importTeam,
  leadWith,
  legalActions,
  logOf,
  requestOf,
  restore,
  snapshot,
  statusOf,
  step,
  truthOf,
} from '@battlelens/sim-adapter';
import type { CreateOptions, SimBattle, StepActions } from '@battlelens/sim-adapter';
import { fixtureTeam, mulberry32, randomActions, randomTeam, seed4, tierSize } from '../src/index.js';

const OU = toFormatId('gen9ou');
const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');
const GEN7_RANDOM = toFormatId('gen7randombattle');

const DEFAULT: Action = { kind: 'default' };
const BOTH_DEFAULT: StepActions = { p1: DEFAULT, p2: DEFAULT };

function move(slot: number, modifier?: MoveModifier): Action {
  return modifier ? { kind: 'move', slot, modifier } : { kind: 'move', slot };
}

function switchTo(slot: number): Action {
  return { kind: 'switch', slot };
}

/** The simulator stamps each turn with the wall-clock time, so two runs of one battle differ there. */
function withoutTimestamps(log: readonly string[]): string[] {
  return log.filter((line) => !line.startsWith('|t:|'));
}

/** Everything the adapter lets a caller read about a battle, apart from its log. */
function reading(battle: SimBattle): unknown {
  return {
    status: statusOf(battle),
    truth: truthOf(battle),
    requests: { p1: requestOf(battle, 'p1'), p2: requestOf(battle, 'p2') },
    omniscient: { p1: legalActions(battle, 'p1', 'omniscient'), p2: legalActions(battle, 'p2', 'omniscient') },
    player: { p1: legalActions(battle, 'p1', 'player'), p2: legalActions(battle, 'p2', 'player') },
  };
}

/** The whole snapshot as data. Snapshot text is not canonical (decision 0005), so text is not compared. */
function state(battle: SimBattle): unknown {
  const parsed = JSON.parse(snapshot(battle)) as { log: string[] };
  return { ...parsed, log: withoutTimestamps(parsed.log) };
}

function expectSameReading(original: SimBattle, copy: SimBattle, where: string): void {
  expect(reading(copy), `${where}: what the adapter reads from the copy`).toEqual(reading(original));
}

/** Requests, legal actions under both views, status, ground truth and the full state, log included. */
function expectSameBattle(original: SimBattle, copy: SimBattle, where: string): void {
  expectSameReading(original, copy, where);
  expect(state(copy), `${where}: the copy's state`).toEqual(state(original));
}

/**
 * Takes `original` and `copy` through the same `decisions` random decisions. Before each one they must
 * read the same; afterwards the lines each has logged since, and their whole states, must be equal.
 */
function followTogether(original: SimBattle, copy: SimBattle, seedNumber: number, decisions: number, where: string): void {
  const from = { original: logOf(original).length, copy: logOf(copy).length };
  const random = mulberry32(seedNumber);
  for (let decision = 1; decision <= decisions && !statusOf(original).ended; decision++) {
    expectSameReading(original, copy, `${where}, before decision ${decision} of ${decisions}`);
    const actions = randomActions(original, random);
    step(original, actions);
    step(copy, actions);
  }
  expect(
    withoutTimestamps(logOf(copy).slice(from.copy)),
    `${where}: the copy's log over the next ${decisions} decisions`,
  ).toEqual(withoutTimestamps(logOf(original).slice(from.original)));
  expectSameBattle(original, copy, `${where}, after ${decisions} decisions`);
}

describe('B1: a battle restored from a snapshot string shares nothing with its source', () => {
  // Round 2 found that a battle restored from a parsed object shares its log array with the source
  // battle and with every other battle restored from that object. The adapter restores from text only.
  function afterTwoDecisions(): SimBattle {
    const battle = create({
      format: OU,
      seed: toSeed([1, 2, 3, 4]),
      teams: { p1: fixtureTeam('OU_A'), p2: fixtureTeam('OU_B') },
    });
    step(battle, BOTH_DEFAULT);
    step(battle, { p1: move(4), p2: move(1) });
    return battle;
  }
  const next: StepActions = { p1: move(1), p2: move(2) };

  it("stepping a clone leaves the original's log, state and snapshot as they were", () => {
    const original = afterTwoDecisions();
    const text = snapshot(original);
    const logBefore = logOf(original);
    const stateBefore = state(original);

    const clone = restore(text);
    step(clone, next);

    expect(logOf(clone).length).toBeGreaterThan(logBefore.length);
    expect(logOf(clone).slice(0, logBefore.length)).toEqual(logBefore);
    expect(logOf(original)).toEqual(logBefore);
    expect(state(original)).toEqual(stateBefore);
    expect(snapshot(original)).toBe(text);
  });

  it("a second clone of the same snapshot does not inherit the first clone's turn", () => {
    const original = afterTwoDecisions();
    const text = snapshot(original);
    const first = restore(text);
    step(first, next);
    expect(statusOf(first).turn).toBe(3);
    expect(logOf(first)).toContain('|turn|3');

    const second = restore(text);
    expect(statusOf(second).turn).toBe(2);
    expect(logOf(second)).not.toContain('|turn|3');
    expectSameBattle(original, second, 'second clone');
  });

  it('200 clones of one snapshot string are identical after one step', () => {
    const text = snapshot(afterTwoDecisions());
    const reference = restore(text);
    step(reference, next);
    const expected = withoutTimestamps(logOf(reference));
    const different: number[] = [];
    for (let i = 0; i < 200; i++) {
      const clone = restore(text);
      step(clone, next);
      if (withoutTimestamps(logOf(clone)).join('\n') !== expected.join('\n')) different.push(i);
    }
    expect(different).toEqual([]);
  });
});

describe('B1b: many clones of one snapshot never reach the "Infinite loop" guard', () => {
  // Round 1 restored every clone from one parsed object. All of them wrote to one log, and once it had
  // grown 1000 lines past a clone's own position the simulator threw "Infinite loop" (the 70th clone
  // in round 2's reproduction). Restoring from text gives each clone its own log.
  it('300 clones, each taking a different pair of actions, all step, and no log grows another', () => {
    const original = create({
      format: ND_AG,
      seed: toSeed([1, 2, 3, 4]),
      teams: { p1: fixtureTeam('ND_A'), p2: fixtureTeam('ND_B') },
    });
    step(original, BOTH_DEFAULT);
    const text = snapshot(original);
    const logBefore = logOf(original);
    const p1 = legalActions(original, 'p1', 'omniscient');
    const p2 = legalActions(original, 'p2', 'omniscient');
    expect(p1.length * p2.length).toBeGreaterThan(1);

    const failures: string[] = [];
    const starts = new Set<number>();
    const outcomes = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const clone = restore(text);
      starts.add(logOf(clone).length);
      const actions = { p1: p1[i % p1.length], p2: p2[Math.floor(i / p1.length) % p2.length] };
      try {
        step(clone, actions as StepActions);
      } catch (error) {
        failures.push(`clone ${i}: ${error instanceof Error ? error.message : String(error)}`);
      }
      outcomes.add(withoutTimestamps(logOf(clone).slice(logBefore.length)).join('\n'));
    }

    expect(failures).toEqual([]);
    // Every clone started from the snapshot's log, however many clones had been stepped before it.
    expect([...starts]).toEqual([logBefore.length]);
    expect(logOf(original)).toEqual(logBefore);
    // The clones did go different ways, so they were not 300 repetitions of one turn.
    expect(outcomes.size).toBeGreaterThan(1);
  });
});

/** Checkpoints in Random Battle game 0, measured once on pokemon-showdown 0.11.11. */
const GAME_0_CHECKPOINTS = 8;

describe('B2: snapshot and restore do not change the future (property)', () => {
  /**
   * Plays one seeded random game as round 2 did. Every one to six decisions it stops, restores a copy
   * from a snapshot, and takes the original and the copy through the next four decisions together.
   * Returns the number of such checkpoints; any difference throws.
   */
  function cloneCheckpoints(format: FormatId, teams: Record<SideId, string>, game: number): number {
    const battle = create({ format, seed: seed4(5000 + game), teams });
    const random = mulberry32(900 + game);
    let checkpoints = 0;
    for (let status = statusOf(battle); !status.ended && status.turn < 150; status = statusOf(battle)) {
      const decisions = 1 + Math.floor(random() * 6);
      for (let d = 0; d < decisions && !statusOf(battle).ended; d++) step(battle, randomActions(battle, random));
      if (statusOf(battle).ended) break;
      const where = `game ${game}, checkpoint ${checkpoints + 1}, turn ${statusOf(battle).turn}`;
      const copy = restore(snapshot(battle));
      expectSameBattle(battle, copy, where);
      followTogether(battle, copy, 77 + checkpoints, 4, where);
      checkpoints++;
    }
    return checkpoints;
  }

  const fixed = (a: 'OU_A' | 'ND_A', b: 'OU_B' | 'ND_B') => (): Record<SideId, string> => ({
    p1: fixtureTeam(a),
    p2: fixtureTeam(b),
  });
  const randomTeamsOf =
    (format: FormatId) =>
    (game: number): Record<SideId, string> => ({
      p1: randomTeam(format, 2 * game + 101),
      p2: randomTeam(format, 2 * game + 102),
    });
  const randomTeams = randomTeamsOf(RANDOM);

  const cases: readonly (readonly [FormatId, number, (game: number) => Record<SideId, string>])[] = [
    [RANDOM, tierSize({ smoke: 20, full: 60 }), randomTeams],
    [GEN7_RANDOM, tierSize({ smoke: 10, full: 30 }), randomTeamsOf(GEN7_RANDOM)],
    [ND_AG, tierSize({ smoke: 10, full: 30 }), fixed('ND_A', 'ND_B')],
    [OU, tierSize({ smoke: 10, full: 30 }), fixed('OU_A', 'OU_B')],
  ];

  // The property quantifies over the game number, which seeds the battle, the teams of a Random Battle
  // and every choice. A smaller game number is not a simpler game, so a failure is not shrunk; the
  // report names the game, and the fixed seed makes every run play the same games.
  it.each(cases)('%s: %d games, zero divergences over the four decisions after each checkpoint', { timeout: 600_000 }, (format, games, teamsFor) => {
    const played = new Set<number>();
    let checkpoints = 0;
    fc.assert(
      fc.property(fc.noBias(fc.nat({ max: 99_999 })), (game) => {
        const found = cloneCheckpoints(format, teamsFor(game), game);
        expect(found, `game ${game} reached no checkpoint`).toBeGreaterThan(0);
        played.add(game);
        checkpoints += found;
      }),
      { numRuns: games, seed: 20261202, endOnFailure: true },
    );
    // A repeated game number would quietly make the sample smaller than its stated size.
    expect(played.size).toBe(games);
    console.log(`B2 ${format}: ${games} games, ${checkpoints} checkpoints, 0 divergences`);
  });

  // Round 2's first Random Battle game. This pins the seeds and the order of the random draws; with
  // them, round 2's own game numbers give its 533, 339 and 354 checkpoints (out_b.txt).
  it('is reproducible: game 0 always has this many checkpoints', () => {
    expect(cloneCheckpoints(RANDOM, randomTeams(0), 0)).toBe(GAME_0_CHECKPOINTS);
    expect(cloneCheckpoints(RANDOM, randomTeams(0), 0)).toBe(GAME_0_CHECKPOINTS);
  });

  describe('the comparison can fail', () => {
    const start = (seed: number): SimBattle => create({ format: RANDOM, seed: seed4(seed), teams: randomTeams(0) });

    it('for a copy that has taken a different action', () => {
      const original = start(1);
      const copy = restore(snapshot(original));
      expectSameBattle(original, copy, 'fresh copy');
      const [first, second] = legalActions(original, 'p1', 'omniscient');
      const reply = legalActions(original, 'p2', 'omniscient')[0];
      if (!first || !second || !reply) throw new Error('the test needs two actions for p1 and one for p2');
      step(original, { p1: first, p2: reply });
      step(copy, { p1: second, p2: reply });
      // The message is matched so that only a failed comparison passes, not some other error.
      expect(() => expectSameBattle(original, copy, 'after different actions')).toThrow(/^after different actions: /);
    });

    it('for a battle that only looks like a copy: the same teams under another seed', () => {
      expect(() => followTogether(start(1), start(2), 77, 4, 'another seed')).toThrow(/^another seed[:,] /);
    });
  });
});

// The two three-Pokémon teams of round 2's B3, unchanged.
const SCRIPT_A = importTeam(`
Iron Valiant @ Choice Scarf
Ability: Quark Drive
Tera Type: Fairy
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Close Combat
- Spirit Break
- Knock Off
- Encore

Ninetales-Alola @ Light Clay
Ability: Snow Warning
Tera Type: Water
EVs: 252 HP / 4 SpA / 252 Spe
Timid Nature
- Aurora Veil
- Encore
- Disable
- Freeze-Dry

Slowking-Galar @ Sitrus Berry
Ability: Regenerator
Tera Type: Water
EVs: 252 HP / 4 Def / 252 SpD
Sassy Nature
- Future Sight
- Sludge Bomb
- Chilly Reception
- Thunder Wave
`);
const SCRIPT_B = importTeam(`
Blissey @ Leftovers
Ability: Natural Cure
Tera Type: Fairy
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Soft-Boiled
- Seismic Toss
- Stealth Rock
- Protect

Garganacl @ Leftovers
Ability: Purifying Salt
Tera Type: Ghost
EVs: 252 HP / 4 Def / 252 SpD
Careful Nature
- Salt Cure
- Recover
- Protect
- Substitute

Corviknight @ Leftovers
Ability: Pressure
Tera Type: Dragon
EVs: 252 HP / 168 Def / 88 SpD
Impish Nature
- Brave Bird
- Roost
- Taunt
- U-turn
`);

interface Expectation {
  /** The mechanic the value shows, as a sentence. */
  readonly name: string;
  /** A dot-separated path into what `observation` returns. */
  readonly at: string;
  readonly equals: unknown;
}

interface Golden {
  /** Scripted line id, then checkpoint name in the order the line reaches them. */
  readonly lines: Readonly<Record<string, Readonly<Record<string, readonly Expectation[]>>>>;
}

const GOLDEN_FILE = 'fixtures/golden/clone-fidelity.json';
const golden = JSON.parse(readFileSync(new URL(`../../../${GOLDEN_FILE}`, import.meta.url), 'utf8')) as Golden;

/** What a golden expectation can point into. Legal actions are written in the simulator's choice syntax. */
function observation(battle: SimBattle): unknown {
  const choices = (side: SideId): string[] => legalActions(battle, side, 'omniscient').map(actionToChoice);
  return { status: statusOf(battle), legal: { p1: choices('p1'), p2: choices('p2') }, truth: truthOf(battle) };
}

function valueAt(root: unknown, path: string): unknown {
  let value = root;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) throw new Error(`nothing to read at "${key}" of the path ${path}`);
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/**
 * A scripted battle checked against the golden file. At each checkpoint a copy is restored from a
 * snapshot, and from then on it is given every action the original is given. The original and every
 * copy made so far must show each golden value of the checkpoint, and must be the same battle.
 */
function scriptedLine(id: string, options: CreateOptions) {
  const checkpoints = golden.lines[id];
  if (!checkpoints) throw new Error(`${GOLDEN_FILE} has no line ${JSON.stringify(id)}`);
  const original = create(options);
  const copies: { readonly since: string; readonly battle: SimBattle }[] = [];
  const reached: string[] = [];
  let assertions = 0;

  return {
    original,
    play(actions: StepActions): void {
      step(original, actions);
      for (const copy of copies) step(copy.battle, actions);
    },
    checkpoint(name: string): void {
      const expectations = checkpoints[name];
      if (!expectations) throw new Error(`${GOLDEN_FILE}: line ${id} has no checkpoint ${JSON.stringify(name)}`);
      reached.push(name);
      copies.push({ since: name, battle: restore(snapshot(original)) });
      const battles = [
        { label: 'the original', battle: original },
        ...copies.map((copy) => ({ label: `the copy restored at "${copy.since}"`, battle: copy.battle })),
      ];
      for (const { label, battle } of battles) {
        const seen = observation(battle);
        for (const expectation of expectations) {
          expect(valueAt(seen, expectation.at), `${id}, ${name}: ${expectation.name} (${label})`).toEqual(
            expectation.equals,
          );
          assertions++;
        }
      }
      for (const copy of copies) {
        expectSameBattle(original, copy.battle, `${id}, ${name}, the copy restored at "${copy.since}"`);
      }
    },
    /**
     * Every checkpoint of the golden file must have been reached, in its order, and every copy must
     * still be the same battle after the actions played since the last checkpoint. Returns the
     * number of golden assertions made.
     */
    finish(): number {
      expect(reached).toEqual(Object.keys(checkpoints));
      for (const copy of copies) {
        expectSameBattle(original, copy.battle, `${id}, at the end, the copy restored at "${copy.since}"`);
      }
      return assertions;
    },
  };
}

describe('B3: named mechanics survive snapshot and restore (golden values)', () => {
  it('choice lock, PP, a removed item, hazards, weather, a screen, the Protect counter, Encore and a delayed move', () => {
    const line = scriptedLine('choice-lock-to-future-sight', {
      format: ND_AG,
      seed: toSeed([9, 9, 9, 9]),
      teams: { p1: SCRIPT_A, p2: SCRIPT_B },
    });
    line.play(BOTH_DEFAULT);
    line.play({ p1: move(3), p2: move(3) }); // Iron Valiant (Choice Scarf) Knock Off; Blissey Stealth Rock
    line.checkpoint('turn 1: Knock Off, Stealth Rock');
    line.play({ p1: switchTo(2), p2: move(4) }); // Ninetales-Alola comes in and starts snow; Protect
    line.play({ p1: move(1), p2: move(4) }); // Aurora Veil; Protect again
    line.checkpoint('turn 3: Aurora Veil in snow, Protect twice');
    line.play({ p1: move(2), p2: move(2) }); // Encore lands first and turns Seismic Toss into Protect
    line.checkpoint('turn 4: Encore');
    line.play({ p1: move(3), p2: move(4) }); // Disable is blocked by the encored Protect
    line.checkpoint('turn 5: Disable into Protect');
    line.play({ p1: switchTo(3), p2: move(4) }); // Slowking-Galar comes in; the last encored Protect
    line.play({ p1: move(1), p2: move(1) }); // Future Sight; Soft-Boiled
    line.checkpoint('turn 7: Future Sight');
    expect(line.finish()).toBeGreaterThan(0);

    // As in round 2: five more decisions, which take in Future Sight landing and the screen running out.
    followTogether(line.original, restore(snapshot(line.original)), 4242, 5, 'after Future Sight');
  });

  it('a pending forced switch, which the restored battle accepts', () => {
    const line = scriptedLine('forced-switch', {
      format: ND_AG,
      seed: toSeed([3, 1, 4, 1]),
      teams: { p1: SCRIPT_B, p2: SCRIPT_A },
    });
    line.play(BOTH_DEFAULT);
    line.play({ p1: switchTo(2), p2: move(1) }); // Garganacl comes in on Close Combat and survives
    line.play({ p1: move(1), p2: move(1) }); // the second Close Combat knocks it out
    line.checkpoint('Garganacl has fainted');
    line.play({ p1: switchTo(2) }); // only p1 acts; the copy restored above takes the switch too
    line.checkpoint('Blissey has replaced it');
    expect(line.finish()).toBeGreaterThan(0);
  });

  it('a Substitute, a used Tera and the forme change that comes with it', () => {
    const line = scriptedLine('substitute-and-tera', {
      format: OU,
      seed: toSeed([8, 6, 7, 5]),
      teams: { p1: fixtureTeam('OU_B'), p2: fixtureTeam('OU_A') },
    });
    line.play(BOTH_DEFAULT);
    line.play({ p1: switchTo(5), p2: switchTo(6) }); // Ogerpon-Wellspring against Slowking-Galar
    line.play({ p1: move(4, 'terastallize'), p2: move(4) }); // Substitute with Tera; Thunder Wave
    line.checkpoint('Substitute with Tera');
    line.play({ p1: switchTo(4), p2: move(2) }); // Corviknight comes in
    line.play({ p1: move(3), p2: switchTo(5) }); // Defog; the opponent goes to Zamazenta
    line.play({ p1: move(2), p2: move(4) }); // Roost; Roar drags a random Pokémon in
    expect(line.finish()).toBeGreaterThan(0);

    // As in round 2: six more decisions after the forced random switch.
    followTogether(line.original, restore(snapshot(line.original)), 99, 6, 'after Roar');
  });
});

describe('Disable and Taunt survive snapshot and restore (golden values, new in Stage 0)', () => {
  it('Disable: the move is withheld for the same turns in the original and in every copy, then offered again', () => {
    const line = scriptedLine('disable', {
      format: ND_AG,
      seed: toSeed([7, 7, 7, 7]),
      teams: { p1: leadWith(SCRIPT_A, 1), p2: SCRIPT_B },
    });
    line.play(BOTH_DEFAULT);
    line.play({ p1: move(1), p2: move(2) }); // Ninetales-Alola Aurora Veil; Blissey Seismic Toss
    line.play({ p1: move(3), p2: move(2) }); // Disable lands first, so Seismic Toss cannot be used
    line.checkpoint('turn 2: Disable');
    line.play({ p1: move(1), p2: move(1) }); // Aurora Veil fails; Soft-Boiled
    line.play({ p1: move(1), p2: move(1) });
    line.checkpoint('turn 4: Disable has one turn left');
    line.play({ p1: move(1), p2: move(1) });
    line.checkpoint('turn 5: Disable has ended');
    line.play({ p1: move(1), p2: move(2) }); // Seismic Toss works again
    line.checkpoint('turn 6: Seismic Toss used again');
    expect(line.finish()).toBeGreaterThan(0);
  });

  it('Taunt: status moves are withheld for the same turns in the original and in every copy, then offered again', () => {
    const line = scriptedLine('taunt', {
      format: ND_AG,
      seed: toSeed([7, 7, 7, 7]),
      teams: { p1: leadWith(SCRIPT_B, 2), p2: leadWith(SCRIPT_A, 2) },
    });
    line.play(BOTH_DEFAULT);
    line.play({ p1: move(3), p2: move(4) }); // Corviknight Taunt lands first; Thunder Wave cannot be used
    line.checkpoint('turn 1: Taunt');
    line.play({ p1: move(2), p2: move(2) }); // Roost; Sludge Bomb
    line.checkpoint('turn 2: Taunt has one turn left');
    line.play({ p1: move(2), p2: move(2) });
    line.checkpoint('turn 3: Taunt has ended');
    line.play({ p1: move(2), p2: move(4) }); // Thunder Wave is chosen and used
    line.checkpoint('turn 4: Thunder Wave used');
    expect(line.finish()).toBeGreaterThan(0);
  });
});
