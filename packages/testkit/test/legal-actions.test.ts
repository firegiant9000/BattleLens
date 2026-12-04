// S0-08, which round 2 lacked: with ground truth (`view: 'omniscient'`) the simulator accepts every
// action that legalActions lists, and refuses every other choice an Action can express. Each choice is
// tried on its own battle, restored from a snapshot, because a refused choice can leave the other
// side's accepted choice recorded (decision 0005).
import { describe, expect, it } from 'vitest';
import { IllegalChoiceError, SIDE_IDS, actionToChoice, opponentOf, toFormatId, toSeed } from '@battlelens/core';
import type { Action, FormatId, MoveModifier, SideId } from '@battlelens/core';
import {
  create,
  importTeam,
  legalActions,
  logOf,
  requestOf,
  restore,
  snapshot,
  statusOf,
  step,
} from '@battlelens/sim-adapter';
import type { SimBattle, StepActions } from '@battlelens/sim-adapter';
import { fixtureTeam, mulberry32, randomActions, randomTeam, seed4, tierSize } from '../src/index.js';

const OU = toFormatId('gen9ou');
const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');
const GEN7_RANDOM = toFormatId('gen7randombattle');

const DEFAULT: Action = { kind: 'default' };
const MOVE_1: Action = { kind: 'move', slot: 1 };
const MOVE_2: Action = { kind: 'move', slot: 2 };

const MODIFIERS: readonly (MoveModifier | undefined)[] = [undefined, 'mega', 'ultra', 'zmove', 'terastallize'];

/**
 * Every choice an Action can express, apart from `default`: moves 1 to 4, each plain and with each
 * modifier, and switches 1 to 6. `default` is left out because the simulator accepts it at every
 * request, which `examine` asserts; legalActions lists it only at team preview, where it is the only
 * thing listed.
 */
const UNIVERSE: readonly Action[] = [
  ...[1, 2, 3, 4].flatMap((slot) =>
    MODIFIERS.map((modifier): Action => (modifier ? { kind: 'move', slot, modifier } : { kind: 'move', slot })),
  ),
  ...[1, 2, 3, 4, 5, 6].map((slot): Action => ({ kind: 'switch', slot })),
];

type RequestKind = 'teamPreview' | 'forceSwitch' | 'move';

/** The kind of request `side` has to answer, or `null` when it is waiting or the battle has ended. */
function requestKind(battle: SimBattle, side: SideId): RequestKind | null {
  const text = requestOf(battle, side);
  if (text === null) return null;
  const request = JSON.parse(text) as { wait?: boolean; teamPreview?: boolean; forceSwitch?: unknown };
  if (request.wait) return null;
  if (request.teamPreview) return 'teamPreview';
  return request.forceSwitch ? 'forceSwitch' : 'move';
}

/**
 * Gives `action` to `side` in a battle restored from `text`, together with the other side's first legal
 * action when that side has to act too. Returns the reason of the refusal, or `null` when the choice
 * was accepted and the battle moved on. Any other failure is thrown.
 */
function refusal(text: string, side: SideId, action: Action): string | null {
  const battle = restore(text);
  const partner = legalActions(battle, opponentOf(side), 'omniscient')[0];
  const actions: StepActions =
    side === 'p1' ? { p1: action, ...(partner && { p2: partner }) } : { p2: action, ...(partner && { p1: partner }) };
  try {
    step(battle, actions);
  } catch (error) {
    if (error instanceof IllegalChoiceError && error.side === side) return error.reason;
    throw error;
  }
  return null;
}

interface Tally {
  /** Decision points examined, one per side that had to act. */
  points: number;
  /** Listed actions the simulator accepted. */
  accepted: number;
  /** Other choices that were refused. */
  refused: number;
  /** Of `refused`: accepted by the simulator without their modifier, which `step` reports as a refusal. */
  dropped: number;
  readonly kinds: Set<RequestKind>;
  /** A listed action that was refused, or another choice that was accepted. Must stay empty. */
  readonly failures: string[];
}

function newTally(): Tally {
  return { points: 0, accepted: 0, refused: 0, dropped: 0, kinds: new Set(), failures: [] };
}

/** Up to `count` of `items`, drawn without replacement. All of them, with no draw, when `count` covers them. */
function sample<T>(items: readonly T[], count: number, random: () => number): T[] {
  if (count >= items.length) return [...items];
  const pool = [...items];
  const drawn: T[] = [];
  for (let i = 0; i < count; i++) drawn.push(...pool.splice(Math.floor(random() * pool.length), 1));
  return drawn;
}

/**
 * One decision point of one side. Every action in `listed` must be accepted, and so must `default`.
 * Of the choices in the universe that are not in `listed`, `others` are drawn, and each must be refused.
 */
function examine(
  text: string,
  side: SideId,
  listed: readonly Action[],
  others: number,
  random: () => number,
  where: string,
  tally: Tally,
): void {
  tally.points++;
  for (const action of listed) {
    const reason = refusal(text, side, action);
    if (reason === null) tally.accepted++;
    else tally.failures.push(`${where}: "${actionToChoice(action)}" is listed but was refused: ${reason}`);
  }
  const names = new Set(listed.map(actionToChoice));
  // `default` is not a candidate for refusal because the simulator accepts it everywhere. That is checked.
  if (!names.has('default')) {
    const reason = refusal(text, side, DEFAULT);
    if (reason !== null) tally.failures.push(`${where}: "default" was refused: ${reason}`);
  }
  const unlisted = UNIVERSE.filter((action) => !names.has(actionToChoice(action)));
  for (const action of sample(unlisted, others, random)) {
    const reason = refusal(text, side, action);
    if (reason === null) {
      tally.failures.push(`${where}: "${actionToChoice(action)}" is not listed but was accepted`);
      continue;
    }
    tally.refused++;
    if (reason.includes('but dropped "')) tally.dropped++;
  }
}

/** For a call that tries the whole universe, where nothing is drawn. */
function never(): number {
  throw new Error('no choice is drawn when the whole universe is tried');
}

/** Examines every side that has to act at the battle's current decision point, against the whole universe. */
function examineAll(battle: SimBattle): Tally {
  const tally = newTally();
  const text = snapshot(battle);
  for (const side of SIDE_IDS) {
    const kind = requestKind(battle, side);
    if (kind === null) continue;
    tally.kinds.add(kind);
    examine(text, side, legalActions(battle, side, 'omniscient'), UNIVERSE.length, never, side, tally);
  }
  return tally;
}

/**
 * Plays one seeded random game and examines every decision point on the way, team preview and forced
 * switches included. `others` is the number of unlisted choices tried per side at each of them.
 */
function walk(format: FormatId, teams: Record<SideId, string>, game: number, others: number, tally: Tally): void {
  const battle = create({ format, seed: seed4(7000 + game), teams });
  const random = mulberry32(300 + game);
  // Its own generator, so that the number of choices tried does not change the game that is played.
  const sampler = mulberry32(40_000 + game);
  for (let status = statusOf(battle); !status.ended && status.turn < 150; status = statusOf(battle)) {
    const text = snapshot(battle);
    for (const side of SIDE_IDS) {
      const kind = requestKind(battle, side);
      if (kind === null) continue;
      const where = `game ${game}, turn ${status.turn}, ${side} (${kind})`;
      const listed = legalActions(battle, side, 'omniscient');
      if (listed.length === 0) tally.failures.push(`${where}: the side has to act but nothing is listed`);
      tally.kinds.add(kind);
      examine(text, side, listed, others, sampler, where, tally);
    }
    step(battle, randomActions(battle, random));
  }
}

const randomTeamsOf =
  (format: FormatId) =>
  (game: number): Record<SideId, string> => ({
    p1: randomTeam(format, 2 * game + 101),
    p2: randomTeam(format, 2 * game + 102),
  });
const randomTeams = randomTeamsOf(RANDOM);
const fixed = (a: 'OU_A' | 'ND_A', b: 'OU_B' | 'ND_B') => (): Record<SideId, string> => ({
  p1: fixtureTeam(a),
  p2: fixtureTeam(b),
});

/** Random Battle game 0 with three unlisted choices tried per decision point, measured once on pokemon-showdown 0.11.11. */
const GAME_0 = { points: 149, accepted: 1065, refused: 447, failures: [] };

describe('S0-08: every listed action is accepted and every other choice is refused (omniscient view)', () => {
  // The smoke tier tries a sample of the unlisted choices at each decision point, the full tier all of them.
  const others = tierSize({ smoke: 4, full: UNIVERSE.length });
  const cases: readonly (readonly [FormatId, number, (game: number) => Record<SideId, string>, readonly RequestKind[]])[] = [
    [RANDOM, tierSize({ smoke: 4, full: 20 }), randomTeams, ['forceSwitch', 'move']],
    [GEN7_RANDOM, tierSize({ smoke: 4, full: 20 }), randomTeamsOf(GEN7_RANDOM), ['forceSwitch', 'move']],
    [ND_AG, tierSize({ smoke: 2, full: 10 }), fixed('ND_A', 'ND_B'), ['forceSwitch', 'move', 'teamPreview']],
    [OU, tierSize({ smoke: 2, full: 10 }), fixed('OU_A', 'OU_B'), ['forceSwitch', 'move', 'teamPreview']],
  ];

  it.each(cases)('%s: %d seeded games', { timeout: 900_000 }, (format, games, teamsFor, kinds) => {
    const tally = newTally();
    for (let game = 0; game < games; game++) walk(format, teamsFor(game), game, others, tally);

    expect(tally.failures).toEqual([]);
    expect(tally.accepted).toBeGreaterThan(0);
    expect(tally.refused).toBeGreaterThan(0);
    expect([...tally.kinds].sort()).toEqual(kinds);
    console.log(
      `S0-08 ${format}: ${games} games, ${tally.points} decision points, ` +
        `${tally.accepted} of ${tally.accepted} listed actions accepted, ` +
        `${tally.refused} of ${tally.refused} other choices refused (${tally.dropped} for a dropped modifier)`,
    );
  });

  // Pins the seeds and the order of the random draws, with a sample size that does not depend on the tier.
  // Two walks are about 3,000 tries, which is over Vitest's default limit of five seconds on a CI runner.
  it('is reproducible: Random Battle game 0 always gives these counts', { timeout: 120_000 }, () => {
    const counts = (): unknown => {
      const tally = newTally();
      walk(RANDOM, randomTeams(0), 0, 3, tally);
      return { points: tally.points, accepted: tally.accepted, refused: tally.refused, failures: tally.failures };
    };
    expect(counts()).toEqual(GAME_0);
    expect(counts()).toEqual(GAME_0);
  });

  describe('the check can fail', () => {
    const start = (): SimBattle => create({ format: RANDOM, seed: seed4(1), teams: randomTeams(0) });

    it('for a listed action that the simulator refuses', () => {
      const battle = start();
      const tally = newTally();
      const toTheActivePokemon: Action = { kind: 'switch', slot: 1 };
      examine(snapshot(battle), 'p1', [...legalActions(battle, 'p1', 'omniscient'), toTheActivePokemon], 0, never, 'here', tally);
      expect(tally.failures).toHaveLength(1);
      expect(tally.failures[0]).toMatch(/^here: "switch 1" is listed but was refused: /);
    });

    it('for a legal action that is missing from the list', () => {
      const battle = start();
      const tally = newTally();
      const [first, ...rest] = legalActions(battle, 'p1', 'omniscient');
      if (!first) throw new Error('the test needs a legal action for p1');
      examine(snapshot(battle), 'p1', rest, UNIVERSE.length, never, 'here', tally);
      expect(tally.failures).toEqual([`here: "${actionToChoice(first)}" is not listed but was accepted`]);
    });
  });
});

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}

function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

const PIKACHU = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']);
const MAGIKARP = set('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
const CATERPIE = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);

/** A National Dex AG battle taken through team preview to the first move request. */
function started(p1: string, p2: string): SimBattle {
  const battle = create({ format: ND_AG, seed: toSeed([1, 2, 3, 4]), teams: { p1, p2 } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return battle;
}

function activeRequest(battle: SimBattle, side: SideId): Record<string, unknown> {
  const request = JSON.parse(requestOf(battle, side) ?? '{}') as { active?: Record<string, unknown>[] };
  return request.active?.[0] ?? {};
}

const choices = (battle: SimBattle, side: SideId): string[] => legalActions(battle, side, 'omniscient').map(actionToChoice);

describe('S0-08: named cases, each tried against every choice an Action can express', () => {
  it('team preview: only the default order is accepted', () => {
    const battle = create({
      format: ND_AG,
      seed: toSeed([1, 2, 3, 4]),
      teams: { p1: team(PIKACHU, BLISSEY), p2: team(BLISSEY) },
    });
    const tally = examineAll(battle);
    expect(tally.failures).toEqual([]);
    expect(tally).toMatchObject({ points: 2, accepted: 2, refused: 2 * UNIVERSE.length });
  });

  describe('maybeTrapped', () => {
    const dugtrio = (ability: string): string => team(set('Dugtrio', [`Ability: ${ability}`], ['Earthquake']));

    it('a real Arena Trap: the switch is not listed and the simulator refuses it', () => {
      const battle = started(team(PIKACHU, BLISSEY), dugtrio('Arena Trap'));
      expect(activeRequest(battle, 'p1')).toMatchObject({ maybeTrapped: true });
      expect(choices(battle, 'p1')).not.toContain('switch 2');
      expect(refusal(snapshot(battle), 'p1', { kind: 'switch', slot: 2 })).toMatch(/trapped/);
      expect(examineAll(battle).failures).toEqual([]);
    });

    it('an Arena Trap that is only possible: the switch is listed and the simulator accepts it', () => {
      const battle = started(team(PIKACHU, BLISSEY), dugtrio('Sand Veil'));
      expect(activeRequest(battle, 'p1')).toMatchObject({ maybeTrapped: true });
      expect(choices(battle, 'p1')).toContain('switch 2');
      expect(refusal(snapshot(battle), 'p1', { kind: 'switch', slot: 2 })).toBeNull();
      expect(examineAll(battle).failures).toEqual([]);
    });
  });

  it('Revival Blessing: the fainted teammate is accepted; the healthy one, the user itself and every move are refused', () => {
    const rabsca = set('Rabsca', ['Ability: Synchronize'], ['Revival Blessing']);
    const battle = started(team(MAGIKARP, rabsca, CATERPIE), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Seismic Toss knocks out the level 1 Magikarp
    step(battle, { p1: { kind: 'switch', slot: 2 } });
    step(battle, { p1: MOVE_1, p2: MOVE_2 }); // Rabsca uses Revival Blessing

    // Rabsca is in slot 1, the fainted Magikarp in slot 2, the healthy Caterpie in slot 3.
    const text = snapshot(battle);
    expect(choices(battle, 'p1')).toEqual(['switch 2']);
    expect(refusal(text, 'p1', { kind: 'switch', slot: 2 })).toBeNull();
    expect(refusal(text, 'p1', { kind: 'switch', slot: 3 })).toMatch(/fainted/);
    expect(refusal(text, 'p1', { kind: 'switch', slot: 1 })).toMatch(/fainted/);
    expect(refusal(text, 'p1', MOVE_1)).toMatch(/switch/);

    const tally = examineAll(battle);
    expect(tally.failures).toEqual([]);
    expect(tally).toMatchObject({ points: 1, accepted: 1, refused: UNIVERSE.length - 1 });
  });

  describe('maybeDisabled', () => {
    const mew = team(set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss']));

    it('a move that a hidden Imprison disables is not listed and the simulator refuses it', () => {
      const battle = started(mew, team(BLISSEY));
      step(battle, { p1: MOVE_1, p2: MOVE_2 }); // Imprison; Soft-Boiled
      expect(activeRequest(battle, 'p2')).toMatchObject({ maybeDisabled: true, moves: [{ id: 'seismictoss', disabled: false }, {}] });
      expect(choices(battle, 'p2')).toEqual(['move 2', 'move 2 terastallize']);
      expect(refusal(snapshot(battle), 'p2', MOVE_1)).toMatch(/disabled/);
      expect(examineAll(battle).failures).toEqual([]);
    });

    it('when Imprison leaves no usable move, the listed move is accepted as Struggle and its Tera variant is refused', () => {
      const onlyTheSharedMove = set('Blissey', ['Ability: Natural Cure', 'Tera Type: Water'], ['Seismic Toss']);
      const battle = started(mew, team(onlyTheSharedMove));
      step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Imprison, then Blissey's Seismic Toss
      expect(activeRequest(battle, 'p2')).toMatchObject({ maybeDisabled: true, canTerastallize: 'Water' });
      expect(choices(battle, 'p2')).toEqual(['move 1']);

      const text = snapshot(battle);
      expect(refusal(text, 'p2', { kind: 'move', slot: 1, modifier: 'terastallize' })).toMatch(/dropped "terastallize"/);
      const after = restore(text);
      step(after, { p1: MOVE_2, p2: MOVE_1 });
      expect(logOf(after).some((line) => line.startsWith('|move|p2a: Blissey|Struggle|'))).toBe(true);

      const tally = examineAll(battle);
      expect(tally.failures).toEqual([]);
      expect(tally.dropped).toBeGreaterThan(0);
    });
  });

  it('a forced move: the plain move is accepted, and a modifier the simulator would drop is refused', () => {
    const skarmory = team(set('Skarmory', ['Ability: Keen Eye'], ['Roost']));
    const dragonite = team(set('Dragonite', ['Ability: Inner Focus', 'Tera Type: Dragon'], ['Outrage', 'Roost']));
    const battle = started(skarmory, dragonite);
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Roost; Outrage, which locks Dragonite in

    const text = snapshot(battle);
    expect(choices(battle, 'p2')).toEqual(['move 1']);
    expect(refusal(text, 'p2', { kind: 'move', slot: 1, modifier: 'terastallize' })).toMatch(/dropped "terastallize"/);
    expect(refusal(text, 'p2', { kind: 'move', slot: 1, modifier: 'mega' })).toMatch(/dropped "mega"/);
    expect(refusal(text, 'p2', { kind: 'move', slot: 1, modifier: 'ultra' })).toMatch(/dropped "ultra"/);

    const tally = examineAll(battle);
    expect(tally.failures).toEqual([]);
    // Dragonite's three (Tera, Mega, Ultra). Skarmory's move is not forced, so the simulator itself refuses
    // its Tera, Mega and Ultra variants, and it refuses a Z-Move from either.
    expect(tally.dropped).toBe(3);
  });

  it('Ultra Burst in gen7randombattle: listed, accepted, and nothing else changes', () => {
    const necrozma = team(set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser', 'Earthquake']));
    const battle = create({ format: GEN7_RANDOM, seed: toSeed([1, 2, 3, 4]), teams: { p1: necrozma, p2: team(BLISSEY) } });
    expect(choices(battle, 'p1')).toContain('move 1 ultra');
    expect(examineAll(battle).failures).toEqual([]);
  });
});
