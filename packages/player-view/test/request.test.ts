// S2-13: the agent's own team, read from its request text. Requests come from real battles through
// `requestOf`; the test reads ground truth only to check the reading against it.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action } from '@battlelens/core';
import { choose, create, generateTeam, importTeam, requestOf, step, truthOf } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { readRequest } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const AG = toFormatId('gen9nationaldexag');

const DEFAULT: Action = { kind: 'default' };
const MOVE_1: Action = { kind: 'move', slot: 1 };
const MOVE_2: Action = { kind: 'move', slot: 2 };

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}
function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

const PIKACHU = set('Pikachu', ['Ability: Static', 'Tera Type: Electric'], ['Thunderbolt', 'Quick Attack']);
const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']);
const MAGIKARP = set('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
const FEEBAS = set('Feebas', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
const CATERPIE = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);

/** A National Dex AG battle taken through team preview to the first move request. */
function started(p1: string, p2: string): SimBattle {
  const battle = create({ format: AG, seed: seed4(1), teams: { p1, p2 } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return battle;
}

function randomBattle(): SimBattle {
  return create({
    format: RANDOM,
    seed: seed4(21),
    teams: { p1: generateTeam(RANDOM, seed4(22)), p2: generateTeam(RANDOM, seed4(23)) },
  });
}

const request = (battle: SimBattle, side: 'p1' | 'p2'): string => requestOf(battle, side) as string;

describe('readRequest', () => {
  it('reads the own team of a move request, and it agrees with ground truth', () => {
    const battle = randomBattle();
    for (const side of ['p1', 'p2'] as const) {
      const own = readRequest(request(battle, side));
      const truth = truthOf(battle).sides[side].team;
      const activeName = truthOf(battle).sides[side].active?.name;
      expect(own.kind).toBe('move');
      expect(own.team).toHaveLength(truth.length);
      expect(own.team.filter((p) => p.active)).toHaveLength(1);
      own.team.forEach((p, i) => {
        const t = truth[i]!;
        expect(p.name).toBe(t.name);
        expect(p.species).toBe(t.species);
        expect(p.hp).toBe(t.hp);
        expect(p.maxHp).toBe(t.maxHp);
        expect(p.level).toBe(t.level);
        expect(p.gender).toBe(t.gender === 'N' ? '' : t.gender);
        expect(p.stats).toEqual({ atk: t.stats.atk, def: t.stats.def, spa: t.stats.spa, spd: t.stats.spd, spe: t.stats.spe });
        expect(p.item).toBe(t.item);
        expect(p.ability).toBe(t.ability);
        expect(p.moves.map((m) => m.id)).toEqual(t.moves.map((m) => m.id));
        expect(p.teraType).toBe(t.created.teraType);
        expect(p.terastallized).toBe(t.terastallized);
        expect(p.status).toBe(t.status);
        expect(p.fainted).toBe(t.fainted);
        expect(p.active).toBe(activeName === t.name);
      });
    }
  });

  it('PP is read for the active Pokémon and is null on the bench', () => {
    const battle = randomBattle();
    const own = readRequest(request(battle, 'p1'));
    const truth = truthOf(battle).sides.p1.team;
    own.team.forEach((p, i) => {
      p.moves.forEach((m, j) => {
        if (p.active) {
          expect(m.pp).toBe(truth[i]!.moves[j]!.pp);
          expect(m.maxPp).toBe(truth[i]!.moves[j]!.maxPp);
        } else {
          expect(m.pp).toBeNull();
          expect(m.maxPp).toBeNull();
        }
      });
    });
    expect(own.activeRequest?.moves.map((m) => m.id)).toEqual(own.team.find((p) => p.active)?.moves.map((m) => m.id));
    expect(own.activeRequest?.moves.every((m) => m.pp !== null && m.maxPp !== null && !m.disabled)).toBe(true);
  });

  it('a locked move lists one move in activeRequest and four on the Pokémon', () => {
    const skarmory = team(set('Skarmory', ['Ability: Keen Eye'], ['Roost']));
    const dragonite = team(set('Dragonite', ['Ability: Inner Focus', 'Tera Type: Dragon'], ['Outrage', 'Roost', 'Earthquake', 'Dragon Dance']));
    const battle = started(skarmory, dragonite);
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const own = readRequest(request(battle, 'p2'));
    expect(own.kind).toBe('move');
    expect(own.activeRequest?.moves.map((m) => m.id)).toEqual(['outrage']);
    expect(own.team[0]?.moves.map((m) => m.id)).toEqual(['outrage', 'roost', 'earthquake', 'dragondance']);
    // The simulator's request lists no pp or maxpp for a locked move, so the Pokémon's pp is null for all four.
    expect(JSON.parse(request(battle, 'p2')).active[0].moves[0].pp).toBeUndefined();
    expect(own.team[0]?.moves.map((m) => m.pp)).toEqual([null, null, null, null]);
    expect(own.team[0]?.moves.map((m) => m.maxPp)).toEqual([null, null, null, null]);
  });

  it('reads trapped, maybeTrapped, maybeDisabled and canTerastallize', () => {
    const arenaTrap = set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake']);
    const maybeTrapped = readRequest(request(started(team(BLISSEY, PIKACHU), team(arenaTrap)), 'p1')).activeRequest;
    expect(maybeTrapped).toMatchObject({ trapped: false, maybeTrapped: true, maybeDisabled: false });

    const trappedBattle = started(team(BLISSEY, PIKACHU), team(arenaTrap));
    choose(trappedBattle, 'p2', MOVE_1);
    expect(() => choose(trappedBattle, 'p1', { kind: 'switch', slot: 2 })).toThrow(/trapped/);
    expect(readRequest(request(trappedBattle, 'p1')).activeRequest).toMatchObject({ trapped: true, maybeTrapped: false });

    const mew = team(set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss']));
    const imprisoned = started(mew, team(BLISSEY));
    step(imprisoned, { p1: MOVE_1, p2: MOVE_2 });
    expect(readRequest(request(imprisoned, 'p2')).activeRequest).toMatchObject({ maybeDisabled: true, trapped: false });

    const tera = readRequest(request(started(team(PIKACHU), team(BLISSEY)), 'p1'));
    expect(tera.activeRequest?.canTerastallize).toBe('Electric');
    expect(tera.team[0]?.teraType).toBe('Electric');
    expect(tera.team[0]?.terastallized).toBeNull();
    expect(readRequest(request(randomBattle(), 'p1')).activeRequest?.canTerastallize).toBe(
      truthOf(randomBattle()).sides.p1.team[0]?.created.teraType,
    );
  });

  it('reads a Terastallized Pokémon', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    step(battle, { p1: { kind: 'move', slot: 1, modifier: 'terastallize' }, p2: MOVE_1 });
    const own = readRequest(request(battle, 'p1'));
    expect(own.team[0]?.terastallized).toBe('Electric');
    expect(own.activeRequest?.canTerastallize).toBeNull();
  });

  it('a forced switch has kind switch, a waiting side kind wait and no activeRequest', () => {
    const battle = started(team(PIKACHU), team(MAGIKARP, FEEBAS, CATERPIE));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const forced = readRequest(request(battle, 'p2'));
    expect(forced.kind).toBe('switch');
    expect(forced.activeRequest).toBeNull();
    expect(forced.team).toHaveLength(3);
    const waiting = readRequest(request(battle, 'p1'));
    expect(waiting.kind).toBe('wait');
    expect(waiting.activeRequest).toBeNull();
    expect(waiting.team).toHaveLength(1);
  });

  it('team preview has kind preview and no activeRequest', () => {
    const battle = create({ format: AG, seed: seed4(1), teams: { p1: team(PIKACHU, BLISSEY), p2: team(BLISSEY) } });
    const own = readRequest(request(battle, 'p1'));
    expect(own.kind).toBe('preview');
    expect(own.activeRequest).toBeNull();
    expect(own.team.map((p) => p.species)).toEqual(['Pikachu', 'Blissey']);
  });

  it('a fainted Pokémon has hp 0 and fainted true', () => {
    const battle = started(team(PIKACHU), team(MAGIKARP, FEEBAS, CATERPIE));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    const fainted = readRequest(request(battle, 'p2')).team[0];
    expect(fainted).toMatchObject({ species: 'Magikarp', hp: 0, fainted: true, maxHp: null, level: 1 });
  });

  it('reads a status and the exact HP from the condition', () => {
    const parsed = JSON.parse(request(randomBattle(), 'p1'));
    parsed.side.pokemon[1].condition = '123/250 par';
    parsed.side.pokemon[2].condition = '0 fnt';
    const own = readRequest(JSON.stringify(parsed));
    expect(own.team[1]).toMatchObject({ hp: 123, maxHp: 250, status: 'par', fainted: false });
    expect(own.team[2]).toMatchObject({ hp: 0, fainted: true, maxHp: null, status: '' });
    expect(own.team[0]?.status).toBe('');
  });

  it('text that is not a request throws, and a missing field is named', () => {
    expect(() => readRequest('{}')).toThrow();
    expect(() => readRequest('not json')).toThrow();
    const parsed = JSON.parse(request(randomBattle(), 'p1'));
    delete parsed.side.pokemon[0].stats;
    expect(() => readRequest(JSON.stringify(parsed))).toThrow(/stats/);
    const noItem = JSON.parse(request(randomBattle(), 'p1'));
    delete noItem.side.pokemon[0].item;
    expect(() => readRequest(JSON.stringify(noItem))).toThrow(/item/);
  });

  it('a non-fainted condition without a usable max throws and names the field', () => {
    for (const bad of ['50', '50/x', '50/']) {
      const parsed = JSON.parse(request(randomBattle(), 'p1'));
      parsed.side.pokemon[0].condition = bad;
      expect(() => readRequest(JSON.stringify(parsed))).toThrow(/side\.pokemon\[0\]\.condition/);
    }
    const missing = JSON.parse(request(randomBattle(), 'p1'));
    delete missing.side.pokemon[0].condition;
    expect(() => readRequest(JSON.stringify(missing))).toThrow(/condition/);
  });

  it('the side the request is for is returned, and a missing or invalid side.id throws', () => {
    expect(readRequest(request(randomBattle(), 'p1')).side).toBe('p1');
    expect(readRequest(request(randomBattle(), 'p2')).side).toBe('p2');
    const missing = JSON.parse(request(randomBattle(), 'p1'));
    delete missing.side.id;
    expect(() => readRequest(JSON.stringify(missing))).toThrow(/side\.id/);
    const invalid = JSON.parse(request(randomBattle(), 'p1'));
    invalid.side.id = 'p3';
    expect(() => readRequest(JSON.stringify(invalid))).toThrow(/side\.id/);
  });

  it('an ident on another side than side.id throws and names the path', () => {
    const parsed = JSON.parse(request(randomBattle(), 'p1'));
    parsed.side.pokemon[1].ident = 'p2' + parsed.side.pokemon[1].ident.slice(2);
    expect(() => readRequest(JSON.stringify(parsed))).toThrow(/side\.pokemon\[1\]\.ident/);
  });

  it('a missing teraType or terastallized throws and names the field', () => {
    const noTera = JSON.parse(request(randomBattle(), 'p1'));
    delete noTera.side.pokemon[0].teraType;
    expect(() => readRequest(JSON.stringify(noTera))).toThrow(/teraType/);
    const noTerastallized = JSON.parse(request(randomBattle(), 'p1'));
    delete noTerastallized.side.pokemon[0].terastallized;
    expect(() => readRequest(JSON.stringify(noTerastallized))).toThrow(/terastallized/);
  });

  it('a malformed active move throws and names the field', () => {
    const parsed = JSON.parse(request(randomBattle(), 'p1'));
    delete parsed.active[0].moves[0].id;
    expect(() => readRequest(JSON.stringify(parsed))).toThrow(/active\[0\]\.moves\[0\]\.id/);
  });

  it('a request with more than one active Pokémon throws: only singles is read', () => {
    const parsed = JSON.parse(request(randomBattle(), 'p1'));
    parsed.active.push(parsed.active[0]);
    expect(() => readRequest(JSON.stringify(parsed))).toThrow(/singles/);
  });
});
