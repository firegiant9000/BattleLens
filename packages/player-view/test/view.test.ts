// S2-14: the player's view against ground truth, in seeded random games: oracle agent as one side, the random
// player as the other. The agent builds its view from the PlayerObservation fields only; the truth is kept beside it.
import { describe, expect, it } from 'vitest';
import { AdapterError, mulberry32, toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerObservation, SideId } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { playGame } from '@battlelens/arena';
import type { OracleAgent, Provenance } from '@battlelens/arena';
import { generateTeam, speciesInfo } from '@battlelens/sim-adapter';
import type { BattleTruth } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { createPlayerView } from '../src/index.js';
import type { PlayerView } from '../src/index.js';

const FORMAT = toFormatId('gen9randombattle');
const START: GameStart = { format: FORMAT, side: 'p1', seed: 1 };

const PROVENANCE: Provenance = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: { '@battlelens/player-view': '0.0.0' },
};

interface Step {
  readonly observation: PlayerObservation;
  readonly view: PlayerView;
  readonly truth: BattleTruth;
  /** Every line handed to the side up to and including this observation. */
  readonly handed: readonly string[];
}

function playOne(game: number): { side: SideId; steps: Step[] } {
  const side: SideId = game % 2 === 0 ? 'p1' : 'p2';
  const other: SideId = side === 'p1' ? 'p2' : 'p1';
  const steps: Step[] = [];
  const handed: string[] = [];
  const agent: OracleAgent = {
    kind: 'oracle',
    info: { id: 'view-test-oracle', version: '1', settings: {}, datasets: [] },
    start(start) {
      const view = createPlayerView(start);
      const rng = mulberry32(start.seed);
      return (o): Action => {
        const observation: PlayerObservation = {
          format: o.format,
          side: o.side,
          request: o.request,
          legalActions: o.legalActions,
          newLines: o.newLines,
          refused: null,
        };
        handed.push(...o.newLines);
        steps.push({ observation: structuredClone(observation), view: view(observation), truth: o.truth, handed: [...handed] });
        const chosen = o.legalActions[Math.floor(rng() * o.legalActions.length)];
        if (chosen === undefined) throw new Error('no legal actions');
        const { possiblyIllegal: _flag, ...action } = chosen;
        return action as Action;
      };
    },
  };
  const seeds = { p1: seed4(840_000 + 2 * game), p2: seed4(840_000 + 2 * game + 1) };
  playGame({
    format: FORMAT,
    seed: seed4(850_000 + game),
    teams: {
      p1: { packed: generateTeam(FORMAT, seeds.p1), source: { kind: 'generated', seed: seeds.p1 } },
      p2: { packed: generateTeam(FORMAT, seeds.p2), source: { kind: 'generated', seed: seeds.p2 } },
    },
    agents: { [side]: agent, [other]: random } as Record<SideId, OracleAgent | typeof random>,
    agentSeeds: { p1: 860_000 + 2 * game, p2: 860_000 + 2 * game + 1 },
    provenance: PROVENANCE,
  });
  return { side, steps };
}

const GAMES = tierSize({ smoke: 4, full: 40 });
let memo: { side: SideId; steps: Step[] }[] | undefined;
function games(): { side: SideId; steps: Step[] }[] {
  memo ??= Array.from({ length: GAMES }, (_, g) => playOne(g));
  return memo;
}

const letters = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The species or forme names a side was handed for the Pokemon called `name` on `side`: the details field of
 * every |switch|, |drag|, |replace| and |detailschange| line whose ident names it.
 */
function formesNamed(handed: readonly string[], side: SideId, name: string): string[] {
  const formes: string[] = [];
  for (const line of handed) {
    const [, command, ident, details] = line.split('|');
    if (command !== 'switch' && command !== 'drag' && command !== 'replace' && command !== 'detailschange') continue;
    if (ident === undefined || details === undefined) continue;
    const m = /^(p[1-4])[ab]?: (.*)$/.exec(ident);
    if (m === null || m[1]!.slice(0, 2) !== side || letters(m[2]!) !== letters(name)) continue;
    formes.push(details.split(',')[0]!);
  }
  return formes;
}

/**
 * True when `ability` is the only ability the dex gives some forme named in a handed line for that Pokemon.
 * Why this exists: @pkmn/client's |detailschange| handler sets `ability` and `baseAbility` to the new forme's
 * first ability (node_modules/@pkmn/client/build/index.js:682), so Palafin-Hero holds Zero to Hero though no
 * line names it; a player knows it from the forme shown. A forme with several abilities never qualifies.
 */
function soleAbilityOfShownForme(handed: readonly string[], side: SideId, name: string, ability: string): boolean {
  return formesNamed(handed, side, name).some((forme) => {
    const abilities = [...new Set(speciesInfo(FORMAT, forme).abilities.map(letters))];
    return abilities.length === 1 && abilities[0] === letters(ability);
  });
}

describe('S2-14: the player view', () => {
  it('every view equals its own JSON copy', { timeout: 120_000 }, () => {
    let views = 0;
    for (const { steps } of games()) {
      for (const { view } of steps) {
        expect(JSON.parse(JSON.stringify(view))).toStrictEqual(view);
        views++;
      }
    }
    expect(views).toBeGreaterThan(GAMES);
  });

  it('the own team agrees with ground truth', { timeout: 120_000 }, () => {
    let compared = 0;
    let statsCompared = 0;
    let transformed = 0;
    let ppCompared = 0;
    for (const { side, steps } of games()) {
      for (const { view, truth } of steps) {
        const mine = truth.sides[side].team;
        expect(view.team).toHaveLength(mine.length);
        expect(view.turn).toBe(view.tracked.turn);
        for (const p of view.team) {
          const t = mine.find((x) => x.name === p.name);
          if (t === undefined) throw new Error(`no ground truth Pokemon named ${p.name}`);
          compared++;
          expect(p.hp, `${p.name} hp`).toBe(t.hp);
          expect(p.fainted).toBe(t.fainted);
          if (t.fainted) expect(p.maxHp).toBeNull();
          else expect(p.maxHp, `${p.name} maxHp`).toBe(t.maxHp);
          expect(p.item, `${p.name} item`).toBe(t.item);
          expect(p.ability, `${p.name} ability`).toBe(t.ability);
          expect(p.moves.map((m) => m.id), `${p.name} moves`).toEqual(t.moves.map((m) => m.id));
          expect(p.teraType, `${p.name} teraType`).toBe(t.created.teraType);
          expect(p.terastallized, `${p.name} terastallized`).toBe(t.terastallized);
          for (const m of p.moves) {
            if (m.pp === null) continue;
            const tm = t.moves.find((x) => x.id === m.id);
            expect(m.pp, `${p.name} ${m.id} pp`).toBe(tm?.pp);
            expect(m.maxPp, `${p.name} ${m.id} maxPp`).toBe(tm?.maxPp);
            ppCompared++;
          }
          if (t.transformed) {
            transformed++;
            continue;
          }
          expect(p.stats, `${p.name} stats`).toEqual(t.stats);
          statsCompared++;
        }
      }
    }
    // Reported, not hidden: a transformed Pokemon's stats are not compared, and these counts say how many.
    console.log(`S2-14 own team: Pokemon compared ${compared}, stats compared ${statsCompared}, transformed (stats not compared) ${transformed}, PP compared ${ppCompared}`);
    expect(compared).toBeGreaterThan(0);
    expect(statsCompared + transformed).toBe(compared);
    expect(ppCompared).toBeGreaterThan(0);
  });

  it('everything the view holds about an opposing Pokemon is in a line that side was handed', { timeout: 120_000 }, () => {
    let checked = 0;
    let abilitiesFromSoleForme = 0;
    for (const { side, steps } of games()) {
      const opposing: SideId = side === 'p1' ? 'p2' : 'p1';
      for (const { view, handed } of steps) {
        const lines = handed.map(letters);
        const inLines = (what: string, text: string): void => {
          const needle = letters(text);
          expect(lines.some((l) => l.includes(needle)), `${what} ${text}`).toBe(true);
          checked++;
        };
        for (const p of view.tracked.sides[opposing].team) {
          inLines('name', p.name);
          for (const m of p.moves) inLines('move', m);
          if (p.item.state !== 'unseen' && p.item.id !== null) inLines('item', p.item.id);
          if (p.ability !== null) {
            const needle = letters(p.ability.id);
            if (lines.some((l) => l.includes(needle))) checked++;
            else {
              // The one exception: the client's detailschange rule (see soleAbilityOfShownForme).
              expect(soleAbilityOfShownForme(handed, opposing, p.name, p.ability.id), `ability ${p.ability.id}`).toBe(true);
              abilitiesFromSoleForme++;
            }
          }
          if (p.teraType !== null) inLines('tera type', p.teraType);
        }
      }
    }
    console.log(`S2-14 opposing: facts checked ${checked}, abilities accepted from a sole-ability forme ${abilitiesFromSoleForme}`);
    expect(checked).toBeGreaterThan(0);
  });

  it('a sole-ability forme explains an ability no line names; a species with several abilities does not', () => {
    const hero = ['|switch|p2a: Palafin|Palafin, L80, M|100/100', '|detailschange|p2a: Palafin|Palafin-Hero, L80, M'];
    expect(soleAbilityOfShownForme(hero, 'p2', 'Palafin', 'zerotohero')).toBe(true);
    // The forme is shown for p2 only, and a different ability is not explained by it.
    expect(soleAbilityOfShownForme(hero, 'p1', 'Palafin', 'zerotohero')).toBe(false);
    expect(soleAbilityOfShownForme(hero, 'p2', 'Palafin', 'intimidate')).toBe(false);
    expect(soleAbilityOfShownForme(hero, 'p2', 'Other', 'zerotohero')).toBe(false);
    // Charizard has Blaze and Solar Power: a guess of either is not accepted.
    const zard = ['|switch|p2a: Charizard|Charizard, L80, M|100/100'];
    expect(speciesInfo(FORMAT, 'Charizard').abilities.length).toBeGreaterThan(1);
    expect(soleAbilityOfShownForme(zard, 'p2', 'Charizard', 'blaze')).toBe(false);
    expect(soleAbilityOfShownForme(zard, 'p2', 'Charizard', 'solarpower')).toBe(false);
  });

  it('the builder takes a GameStart, and its function one observation', () => {
    expect(createPlayerView.length).toBe(1);
    expect(createPlayerView(START).length).toBe(1);
  });

  it('asked again after a refusal, the view has the updated request and the tracker is fed nothing twice', { timeout: 120_000 }, () => {
    const { steps } = games()[0]!;
    // A move request that offers a switch as well.
    const at = steps
      .map((s) => s.view.requestKind === 'move' && s.observation.legalActions.some((a) => a.kind === 'switch'))
      .lastIndexOf(true);
    expect(at).toBeGreaterThanOrEqual(0);
    const view = createPlayerView({ format: FORMAT, side: games()[0]!.side, seed: 1 });
    for (const s of steps.slice(0, at + 1)) view(s.observation);
    const before = steps[at]!.view;
    const request = JSON.parse(steps[at]!.observation.request) as { active: { trapped?: boolean }[] };
    request.active[0]!.trapped = true;
    const noSwitches = steps[at]!.observation.legalActions.filter((a) => a.kind !== 'switch');
    const again = view({
      ...steps[at]!.observation,
      request: JSON.stringify(request),
      legalActions: noSwitches,
      newLines: [],
      refused: { action: { kind: 'switch', slot: 2 }, reason: 'trapped' },
    });
    expect(again.legalActions).toEqual(noSwitches);
    expect(again.legalActions.some((a) => a.kind === 'switch')).toBe(false);
    expect(again.activeRequest).toEqual({ ...before.activeRequest!, trapped: true });
    expect(again.activeRequest).not.toEqual(before.activeRequest);
    expect(again.tracked).toEqual(before.tracked);
  });

  it('a line the tracker cannot read throws its AdapterError unchanged', { timeout: 120_000 }, () => {
    const { side, steps } = games()[0]!;
    const view = createPlayerView({ format: FORMAT, side, seed: 1 });
    let error: unknown;
    try {
      view({ ...steps[0]!.observation, newLines: ['|-sidestart|p3: P2|move: Stealth Rock'] });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AdapterError);
    expect(error).toMatchObject({ reason: 'protocol-exception' });
  });

  it('an observation for the other side throws', { timeout: 120_000 }, () => {
    const { side, steps } = games()[0]!;
    const view = createPlayerView({ format: FORMAT, side, seed: 1 });
    const other: SideId = side === 'p1' ? 'p2' : 'p1';
    expect(() => view({ ...steps[0]!.observation, side: other })).toThrow(/^the observation is for side /);
    expect(() => view({ ...steps[0]!.observation, format: toFormatId('gen9ou') })).toThrow(/^the observation is for format /);
  });

  it('the other side\'s request under this side\'s label throws and leaves the tracker unfed', { timeout: 120_000 }, () => {
    const { side, steps } = games()[0]!;
    const view = createPlayerView({ format: FORMAT, side, seed: 1 });
    const other: SideId = side === 'p1' ? 'p2' : 'p1';
    // The same request as the other side's own would read: its side id and every ident carry the other side.
    const request = JSON.parse(steps[0]!.observation.request) as { side: { id: string; pokemon: { ident: string }[] } };
    request.side.id = other;
    for (const p of request.side.pokemon) p.ident = other + p.ident.slice(2);
    expect(() => view({ ...steps[0]!.observation, request: JSON.stringify(request) })).toThrow(
      new RegExp(`^the request is for side ${other}, the game is ${side}`),
    );
    // Nothing was fed: the correct observation still gives the view it gave before.
    expect(view(steps[0]!.observation)).toEqual(steps[0]!.view);
  });
});
