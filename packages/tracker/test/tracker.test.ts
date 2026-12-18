import { describe, expect, it } from 'vitest';
import { AdapterError } from '@battlelens/core';
import { createTracker, feed, viewOf } from '../src/index.js';
import type { Tracker } from '../src/index.js';

const HEADER = [
  '|t:|1700000000',
  '|gametype|singles',
  '|player|p1|P1||',
  '|player|p2|P2||',
  '|teamsize|p1|2',
  '|teamsize|p2|2',
  '|gen|9',
  '|tier|[Gen 9] National Dex AG',
  '|start',
];
const P1_IN = '|switch|p1a: Blissey|Blissey, F|651/651';
const P2_IN = '|switch|p2a: Caterpie|Caterpie, L1, M|100/100';
const ZERO_BOOSTS = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0 };

/** A tracker that has seen the header and both leads. */
function started(...more: string[]): Tracker {
  const tracker = createTracker();
  feed(tracker, [...HEADER, P1_IN, P2_IN, ...more]);
  return tracker;
}

function p1(tracker: Tracker) {
  return viewOf(tracker).sides.p1;
}

function p2(tracker: Tracker) {
  return viewOf(tracker).sides.p2;
}

describe('tracker', () => {
  it('starts at turn 0 with no weather, no actives and no conditions', () => {
    const view = viewOf(createTracker());
    expect(view).toEqual({
      turn: 0,
      weather: null,
      weatherBegan: null,
      terrain: null,
      fieldEffects: [],
      sides: {
        p1: { active: null, activeIndex: null, team: [], size: 6, faintedCount: 0, totalFainted: 0, teraUsed: false, conditions: [], conditionStates: [] },
        p2: { active: null, activeIndex: null, team: [], size: 6, faintedCount: 0, totalFainted: 0, teraUsed: false, conditions: [], conditionStates: [] },
      },
    });
  });

  it('accepts the header lines', () => {
    const tracker = createTracker();
    expect(() => feed(tracker, HEADER)).not.toThrow();
    expect(viewOf(tracker).turn).toBe(0);
  });

  it('shows a switch-in with species, HP, no status, no boosts and no moves', () => {
    const tracker = started();
    expect(p1(tracker).active).toEqual({
      name: 'Blissey',
      firstSpecies: 'Blissey',
      level: 100,
      gender: 'F',
      lastItem: '',
      ateBerry: false,
      transformedInto: null,
      fainted: false,
      species: 'Blissey',
      hp: 651,
      maxHp: 651,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
      item: { state: 'unseen' },
      ability: null,
      teraType: null,
      moveUses: {},
      enteredTurn: 0,
      statusBegan: null,
      statusSource: null,
      effects: [],
    });
    expect(p2(tracker).active).toEqual({
      name: 'Caterpie',
      firstSpecies: 'Caterpie',
      level: 1,
      gender: 'M',
      lastItem: '',
      ateBerry: false,
      transformedInto: null,
      fainted: false,
      species: 'Caterpie',
      hp: 100,
      maxHp: 100,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
      item: { state: 'unseen' },
      ability: null,
      teraType: null,
      moveUses: {},
      enteredTurn: 0,
      statusBegan: null,
      statusSource: null,
      effects: [],
    });
  });

  it('updates HP on damage and heal for each side', () => {
    const tracker = started('|-damage|p2a: Caterpie|40/100', '|-damage|p1a: Blissey|500/651');
    expect(p2(tracker).active).toMatchObject({ hp: 40, maxHp: 100 });
    expect(p1(tracker).active).toMatchObject({ hp: 500, maxHp: 651 });
    feed(tracker, ['|-heal|p2a: Caterpie|70/100', '|-heal|p1a: Blissey|600/651']);
    expect(p2(tracker).active).toMatchObject({ hp: 70, maxHp: 100 });
    expect(p1(tracker).active).toMatchObject({ hp: 600, maxHp: 651 });
  });

  it('reads both HP and status from an HP text with a status suffix', () => {
    const tracker = started('|-damage|p2a: Caterpie|30/100 brn', '|-damage|p1a: Blissey|300/651 psn');
    expect(p2(tracker).active).toMatchObject({ hp: 30, maxHp: 100, status: 'brn' });
    expect(p1(tracker).active).toMatchObject({ hp: 300, maxHp: 651, status: 'psn' });
  });

  it('sets and cures a status on each side', () => {
    const tracker = started('|-status|p2a: Caterpie|brn', '|-status|p1a: Blissey|par');
    expect(p2(tracker).active?.status).toBe('brn');
    expect(p1(tracker).active?.status).toBe('par');
    feed(tracker, ['|-curestatus|p2a: Caterpie|brn', '|-curestatus|p1a: Blissey|par']);
    expect(p2(tracker).active?.status).toBe('');
    expect(p1(tracker).active?.status).toBe('');
  });

  it('tracks boosts, unboosts, accuracy and evasion, and clearallboost', () => {
    const tracker = started(
      '|-boost|p1a: Blissey|def|2',
      '|-unboost|p1a: Blissey|spa|1',
      '|-unboost|p2a: Caterpie|accuracy|1',
      '|-boost|p2a: Caterpie|evasion|3',
    );
    expect(p1(tracker).active?.boosts).toEqual({ ...ZERO_BOOSTS, def: 2, spa: -1 });
    expect(p2(tracker).active?.boosts).toEqual({ ...ZERO_BOOSTS, accuracy: -1, evasion: 3 });
    feed(tracker, ['|-clearallboost']);
    expect(p1(tracker).active?.boosts).toEqual(ZERO_BOOSTS);
    expect(p2(tracker).active?.boosts).toEqual(ZERO_BOOSTS);
  });

  it('drops boosts when the Pokemon switches out and another comes in', () => {
    const tracker = started('|-boost|p1a: Blissey|atk|2');
    feed(tracker, ['|switch|p1a: Chansey|Chansey, F|250/250']);
    expect(p1(tracker).active).toMatchObject({ species: 'Chansey', boosts: ZERO_BOOSTS });
    feed(tracker, ['|switch|p1a: Blissey|Blissey, F|651/651']);
    expect(p1(tracker).active?.boosts).toEqual(ZERO_BOOSTS);
  });

  describe('weather', () => {
    it.each([
      ['SunnyDay', 'sunnyday'],
      ['RainDance', 'raindance'],
      ['Sandstorm', 'sandstorm'],
      ['Hail', 'hail'],
      ['Snowscape', 'snowscape'],
      ['DesolateLand', 'desolateland'],
      ['PrimordialSea', 'primordialsea'],
      ['DeltaStream', 'deltastream'],
    ])('%s is reported as %s', (name, id) => {
      const tracker = started(`|-weather|${name}`);
      expect(viewOf(tracker).weather).toBe(id);
    });

    it('keeps the weather through an upkeep line and clears it on none', () => {
      const tracker = started('|-weather|SunnyDay');
      feed(tracker, ['|-weather|SunnyDay|[upkeep]']);
      expect(viewOf(tracker).weather).toBe('sunnyday');
      feed(tracker, ['|-weather|none']);
      expect(viewOf(tracker).weather).toBeNull();
    });
  });

  describe('side conditions', () => {
    it('lists each condition once, sorted, on the side that has it', () => {
      const tracker = started(
        '|-sidestart|p2: P2|move: Stealth Rock',
        '|-sidestart|p2: P2|Spikes',
        '|-sidestart|p2: P2|Spikes',
        '|-sidestart|p2: P2|move: Toxic Spikes',
        '|-sidestart|p2: P2|move: Sticky Web',
        '|-sidestart|p1: P1|Reflect',
      );
      expect(p2(tracker).conditions).toEqual(['spikes', 'stealthrock', 'stickyweb', 'toxicspikes']);
      expect(p1(tracker).conditions).toEqual(['reflect']);
    });

    it('removes a condition on sideend', () => {
      const tracker = started(
        '|-sidestart|p2: P2|move: Stealth Rock',
        '|-sidestart|p2: P2|move: Sticky Web',
      );
      feed(tracker, [
        '|-sideend|p2: P2|move: Stealth Rock|[from] move: Rapid Spin|[of] p2a: Caterpie',
      ]);
      expect(p2(tracker).conditions).toEqual(['stickyweb']);
    });
  });

  it('lists a used move once, appends a second move, and keeps moves per Pokemon', () => {
    const tracker = started(
      '|move|p2a: Caterpie|Tackle|p1a: Blissey',
      '|move|p2a: Caterpie|Tackle|p1a: Blissey',
    );
    expect(p2(tracker).active?.moves).toEqual(['tackle']);
    feed(tracker, ['|move|p2a: Caterpie|String Shot|p1a: Blissey']);
    expect(p2(tracker).active?.moves).toEqual(['tackle', 'stringshot']);
    feed(tracker, ['|switch|p2a: Metapod|Metapod, L1|100/100']);
    expect(p2(tracker).active?.moves).toEqual([]);
    feed(tracker, ['|move|p2a: Metapod|Harden|p2a: Metapod']);
    feed(tracker, ['|switch|p2a: Caterpie|Caterpie, L1, M|100/100']);
    expect(p2(tracker).active?.moves).toEqual(['tackle', 'stringshot']);
    expect(p1(tracker).active?.moves).toEqual([]);
  });

  describe('Z-Moves', () => {
    const koko = (...more: string[]): Tracker => {
      const tracker = createTracker();
      feed(tracker, [...HEADER, P1_IN, '|switch|p2a: Tapu Koko|Tapu Koko|100/100', ...more]);
      return tracker;
    };

    it('leaves out a type-based Z-Move, which shows no move slot', () => {
      const tracker = koko(
        '|move|p2a: Tapu Koko|Taunt|p1a: Blissey',
        '|-zpower|p2a: Tapu Koko',
        '|move|p2a: Tapu Koko|Gigavolt Havoc|p1a: Blissey|[zeffect]',
      );
      expect(p2(tracker).active?.moves).toEqual(['taunt']);
    });

    it('lists a signature Z-Move as the move its crystal powers up', () => {
      const tracker = koko('|-zpower|p2a: Tapu Koko', '|move|p2a: Tapu Koko|Guardian of Alola|p1a: Blissey|[zeffect]');
      expect(p2(tracker).active?.moves).toEqual(['naturesmadness']);
    });

    it('lists a status Z-Move as the status move', () => {
      const tracker = koko('|-zpower|p2a: Tapu Koko', '|move|p2a: Tapu Koko|Z-Taunt|p1a: Blissey|[zeffect]');
      expect(p2(tracker).active?.moves).toEqual(['taunt']);
    });
  });

  it('lists a move used under an unexposed Illusion for the Pokemon that was imitated', () => {
    // The stream cannot tell this Lokix from a Zoroark imitating it, so Hyper Voice stays with Lokix.
    const tracker = started('|switch|p2a: Lokix|Lokix, L82, F|32/100', '|move|p2a: Lokix|Hyper Voice|p1a: Blissey');
    feed(tracker, ['|switch|p2a: Caterpie|Caterpie, L1, M|100/100', '|switch|p2a: Lokix|Lokix, L82, F|54/100']);
    expect(p2(tracker).active?.moves).toEqual(['hypervoice']);
  });

  it('does not list a pending Future Sight, which the client files under side conditions', () => {
    const tracker = started(
      '|-sidestart|p1: P1|Reflect',
      '|move|p1a: Blissey|Future Sight|p2a: Caterpie',
      '|-start|p1a: Blissey|move: Future Sight',
    );
    expect(p1(tracker).conditions).toEqual(['reflect']);
    expect(p2(tracker).conditions).toEqual([]);
  });

  it('shows the Pokemon that was dragged in, and the new forme after a Mega Evolution', () => {
    const tracker = started('|drag|p2a: Charizard|Charizard, M|100/100');
    expect(p2(tracker).active?.species).toBe('Charizard');
    feed(tracker, ['|detailschange|p2a: Charizard|Charizard-Mega-Y, M', '|-mega|p2a: Charizard|Charizard|Charizardite Y']);
    expect(p2(tracker).active?.species).toBe('Charizard-Mega-Y');
  });

  it('accepts the bare separator line and other lines that carry no state', () => {
    const tracker = started();
    const before = viewOf(tracker);
    feed(tracker, ['|', '|upkeep', '|t:|1700000001', '|-hint|A hint.', '|rule|Sleep Clause Mod: Limit one foe put to sleep']);
    expect(viewOf(tracker)).toEqual(before);
  });

  describe('a line the client would drop without a word', () => {
    it.each([
      ['a type of line the protocol library does not know', '|-damge|p2a: Caterpie|40/100'],
      ['a line that lost its leading |', '-damage|p2a: Caterpie|40/100'],
      ['an empty line', ''],
      ['a weather with no name in the client', '|-weather|Fogweather'],
      ['a weather named after an inherited key', '|-weather|Constructor'],
    ])('refuses %s', (_what, line) => {
      const tracker = started();
      let error: unknown;
      try {
        feed(tracker, [line]);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(AdapterError);
      expect(error).toMatchObject({ reason: 'protocol-exception' });
      expect((error as Error).message).toContain(line);
      expect(() => viewOf(tracker)).toThrow(AdapterError);
    });
  });

  it('sets the turn from a turn line', () => {
    const tracker = started('|turn|1');
    expect(viewOf(tracker).turn).toBe(1);
    feed(tracker, ['|turn|3']);
    expect(viewOf(tracker).turn).toBe(3);
  });

  it('empties the active slot when the Pokemon faints, until its replacement is shown', () => {
    const tracker = started('|-status|p2a: Caterpie|brn', '|-damage|p2a: Caterpie|0 fnt', '|faint|p2a: Caterpie');
    expect(p2(tracker).active).toBeNull();
    expect(p1(tracker).active?.species).toBe('Blissey');
    feed(tracker, ['|switch|p2a: Magikarp|Magikarp, L1, M|100/100']);
    expect(p2(tracker).active).toEqual({
      name: 'Magikarp',
      firstSpecies: 'Magikarp',
      level: 1,
      gender: 'M',
      lastItem: '',
      ateBerry: false,
      transformedInto: null,
      fainted: false,
      species: 'Magikarp',
      hp: 100,
      maxHp: 100,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
      item: { state: 'unseen' },
      ability: null,
      teraType: null,
      moveUses: {},
      enteredTurn: 0,
      statusBegan: null,
      statusSource: null,
      effects: [],
    });
  });

  describe('a line the client cannot apply', () => {
    const BAD = '|-sidestart|p3: P2|move: Stealth Rock';

    function failed(): { tracker: Tracker; error: unknown } {
      const tracker = started();
      let error: unknown;
      try {
        feed(tracker, ['|-damage|p2a: Caterpie|40/100', BAD, '|turn|2']);
      } catch (caught) {
        error = caught;
      }
      return { tracker, error };
    }

    it('throws a protocol-exception naming the line and its index', () => {
      const { error } = failed();
      expect(error).toBeInstanceOf(AdapterError);
      expect(error).toMatchObject({ reason: 'protocol-exception' });
      expect((error as Error).message).toContain(BAD);
      expect((error as Error).message).toContain('line 1 ');
    });

    it('breaks the tracker for later feed and viewOf calls', () => {
      const { tracker } = failed();
      expect(() => feed(tracker, ['|turn|3'])).toThrow(AdapterError);
      expect(() => viewOf(tracker)).toThrow(AdapterError);
      try {
        viewOf(tracker);
        expect.unreachable('viewOf should have thrown');
      } catch (error) {
        expect(error).toMatchObject({ reason: 'protocol-exception' });
        expect((error as Error).message).toContain('failed earlier');
        expect((error as Error).message).toContain(BAD);
      }
    });
  });

  describe('the whole team', () => {
    it('lists every Pokemon the stream has shown, in the order shown, and which is active', () => {
      const tracker = started(
        '|-damage|p2a: Caterpie|40/100',
        '|-status|p2a: Caterpie|brn',
        '|switch|p2a: Magikarp|Magikarp, L1, M|100/100',
      );
      const side = p2(tracker);
      expect(side.team.map((member) => member.name)).toEqual(['Caterpie', 'Magikarp']);
      expect(side.activeIndex).toBe(1);
      expect(side.active).toEqual(side.team[1]);
      expect(side.team[0]).toMatchObject({ hp: 40, maxHp: 100, status: 'brn' });
      expect(p1(tracker).team.map((member) => member.name)).toEqual(['Blissey']);
      expect(p1(tracker).activeIndex).toBe(0);
    });

    it('lists a Pokemon that was dragged in', () => {
      const tracker = started('|drag|p1a: Chansey|Chansey, F|250/250');
      expect(p1(tracker).team.map((member) => member.name)).toEqual(['Blissey', 'Chansey']);
      expect(p1(tracker).activeIndex).toBe(1);
    });

    it('reads level, size and the fainted count', () => {
      const tracker = started(
        '|switch|p1a: Garchomp|Garchomp, L77, M|250/250',
        '|-damage|p1a: Garchomp|0 fnt',
        '|faint|p1a: Garchomp',
      );
      const side = p1(tracker);
      expect(side.size).toBe(2);
      expect(side.faintedCount).toBe(1);
      expect(side.team[0]).toMatchObject({ name: 'Blissey', level: 100, fainted: false });
      expect(side.team[1]).toMatchObject({ name: 'Garchomp', level: 77, fainted: true, hp: 0 });
      expect(p2(tracker).faintedCount).toBe(0);
      expect(p2(tracker).team[0]?.level).toBe(1);
    });

    it('keeps firstSpecies when the forme changes', () => {
      const tracker = started(
        '|switch|p2a: Mimikyu|Mimikyu, L88, F|100/100',
        '|detailschange|p2a: Mimikyu|Mimikyu-Busted, L88, F',
      );
      expect(p2(tracker).active).toMatchObject({ species: 'Mimikyu-Busted', firstSpecies: 'Mimikyu' });
      expect(p2(tracker).team[1]).toMatchObject({ species: 'Mimikyu-Busted', firstSpecies: 'Mimikyu' });
    });

    it('keeps firstSpecies when a volatile forme change shows another forme', () => {
      const tracker = started(
        '|switch|p2a: Aegislash|Aegislash, L80, M|100/100',
        '|-formechange|p2a: Aegislash|Aegislash-Blade',
      );
      expect(p2(tracker).active).toMatchObject({ species: 'Aegislash-Blade', firstSpecies: 'Aegislash' });
    });

    it('has no active and no activeIndex after a faint, until the replacement is shown', () => {
      const tracker = started('|-damage|p2a: Caterpie|0 fnt', '|faint|p2a: Caterpie');
      expect(p2(tracker).active).toBeNull();
      expect(p2(tracker).activeIndex).toBeNull();
      expect(p2(tracker).team[0]).toMatchObject({ name: 'Caterpie', fainted: true });
      feed(tracker, ['|switch|p2a: Magikarp|Magikarp, L1, M|100/100']);
      expect(p2(tracker).activeIndex).toBe(1);
      expect(p2(tracker).faintedCount).toBe(1);
    });

    // T01-5: Supreme Overlord counts every faint, a Pokémon revived by Revival Blessing included.
    it('totalFainted counts every faint line, and keeps one whose Pokémon Revival Blessing brought back', () => {
      const tracker = started('|-damage|p2a: Caterpie|0 fnt', '|faint|p2a: Caterpie', '|switch|p2a: Magikarp|Magikarp, L1, M|100/100');
      expect(p2(tracker)).toMatchObject({ faintedCount: 1, totalFainted: 1 });
      expect(p1(tracker).totalFainted).toBe(0);
      feed(tracker, ['|-heal|p2: Caterpie|50/100|[from] move: Revival Blessing']);
      expect(p2(tracker)).toMatchObject({ faintedCount: 0, totalFainted: 1 });
      feed(tracker, ['|-damage|p2a: Magikarp|0 fnt', '|faint|p2a: Magikarp']);
      expect(p2(tracker)).toMatchObject({ faintedCount: 1, totalFainted: 2 });
    });

    it('holds one entry for a Terastallized Pokemon that switches out, back in and faints', () => {
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-terastallize|p2a: Morpeko|Electric',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-damage|p2a: Morpeko|0 fnt',
        '|faint|p2a: Morpeko',
      );
      const side = p2(tracker);
      expect(side.team.map((member) => member.name)).toEqual(['Caterpie', 'Morpeko']);
      // The client clears the Tera type of a fainted Pokémon; the earlier entry's copy must not bring it back.
      expect(side.team[1]).toMatchObject({ fainted: true, hp: 0, firstSpecies: 'Morpeko', teraType: null });
      expect(side.faintedCount).toBe(1);
      expect(side.active).toBeNull();
      expect(side.activeIndex).toBeNull();
    });

    it('takes the state of the earlier of two same-name entries when that one is the active Pokemon', () => {
      // Details that differ give two client entries of one name; the switch back in finds the first (L80).
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L81, M|90/100',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L80, M|50/100',
      );
      const side = p2(tracker);
      expect(side.team.map((member) => [member.name, member.hp, member.level])).toEqual([
        ['Caterpie', 100, 1],
        ['Morpeko', 50, 80],
      ]);
      expect(side.activeIndex).toBe(1);
    });

    it('holds a benched Pokemon fainted when another entry of its name fainted, and the active one alive', () => {
      // A faint is shown under the name, which an Illusion user shares with the Pokemon it imitates.
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L81, M|90/100',
        '|-damage|p2a: Morpeko|0 fnt',
        '|faint|p2a: Morpeko',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
      );
      const side = p2(tracker);
      expect(side.team.map((member) => [member.name, member.fainted, member.hp])).toEqual([
        ['Caterpie', false, 100],
        ['Morpeko', true, 0],
      ]);
      expect(side.faintedCount).toBe(1);
      const back = started(
        '|switch|p2a: Morpeko|Morpeko, L81, M|90/100',
        '|-damage|p2a: Morpeko|0 fnt',
        '|faint|p2a: Morpeko',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
      );
      expect(p2(back).team.map((member) => [member.name, member.fainted])).toEqual([['Caterpie', false], ['Morpeko', false]]);
    });

    it('keeps the side Tera use after the Terastallized Pokemon faints', () => {
      const tracker = started('|-terastallize|p2a: Caterpie|Water', '|-damage|p2a: Caterpie|0 fnt', '|faint|p2a: Caterpie');
      expect(p2(tracker).teraUsed).toBe(true);
      expect(p1(tracker).teraUsed).toBe(false);
      expect(p2(tracker).faintedCount).toBe(1);
    });

    it('keeps the Tera type of the live Pokemon when a fainted entry of its name came before it', () => {
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L81, M|90/100',
        '|-damage|p2a: Morpeko|0 fnt',
        '|faint|p2a: Morpeko',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-terastallize|p2a: Morpeko|Electric',
      );
      const side = p2(tracker);
      expect(side.team.map((member) => [member.name, member.fainted, member.teraType])).toEqual([
        ['Caterpie', false, null],
        ['Morpeko', false, 'Electric'],
      ]);
      expect(side.faintedCount).toBe(0);
    });

    it('keeps the moves a Terastallized Pokemon showed before it left', () => {
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-terastallize|p2a: Morpeko|Electric',
        '|move|p2a: Morpeko|Aura Wheel|p1a: Blissey',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L80, M|50/100',
      );
      const side = p2(tracker);
      expect(side.team).toHaveLength(2);
      expect(side.active).toMatchObject({ name: 'Morpeko', hp: 50, moves: ['aurawheel'] });
      expect(side.activeIndex).toBe(1);
    });
  });

  describe('what a Pokemon carries and has used', () => {
    it('an item is unseen, then held, then gone', () => {
      const tracker = started();
      expect(p2(tracker).active!.item).toEqual({ state: 'unseen' });
      feed(tracker, ['|-item|p2a: Caterpie|Leftovers|[from] ability: Frisk|[of] p1a: Blissey']);
      expect(p2(tracker).active!.item).toEqual({ state: 'held', id: 'leftovers', original: true });
      feed(tracker, ['|-enditem|p2a: Caterpie|Leftovers|[from] move: Knock Off|[of] p1a: Blissey']);
      expect(p2(tracker).active!.item).toEqual({ state: 'gone', id: 'leftovers', original: true });
    });

    it('an item shown only as it is lost is gone with its id', () => {
      const tracker = started('|-enditem|p2a: Caterpie|Sitrus Berry|[eat]');
      expect(p2(tracker).active!.item).toEqual({ state: 'gone', id: 'sitrusberry', original: true });
    });

    it('lastItem follows what its holder used up, not what was taken from it', () => {
      const tracker = started('|-enditem|p2a: Caterpie|Sitrus Berry|[eat]');
      expect(p2(tracker).active!.lastItem).toBe('sitrusberry');
      const taken = started('|-enditem|p2a: Caterpie|Leftovers|[silent]|[from] ability: Pickpocket|[of] p2a: Caterpie');
      expect(p2(taken).active!.lastItem).toBe('');
      const micle = started('|-enditem|p2a: Caterpie|Micle Berry');
      expect(p2(micle).active!.lastItem).toBe('');
    });

    it('an item that came by Trick is held and not original', () => {
      const tracker = started(
        '|-activate|p2a: Caterpie|move: Trick|[of] p1a: Blissey',
        '|-item|p2a: Caterpie|Choice Scarf|[from] move: Trick',
        '|-item|p1a: Blissey|Leftovers|[from] move: Trick',
      );
      expect(p2(tracker).active!.item).toEqual({ state: 'held', id: 'choicescarf', original: false });
      expect(p1(tracker).active!.item).toEqual({ state: 'held', id: 'leftovers', original: false });
    });

    it('an item that came by Pickup is held and not original', () => {
      const tracker = started('|-item|p2a: Caterpie|Leftovers|[from] ability: Pickup');
      expect(p2(tracker).active!.item).toEqual({ state: 'held', id: 'leftovers', original: false });
    });

    it('an item that came by Thief is not original for the thief, and is gone for the victim', () => {
      const tracker = started('|-item|p2a: Caterpie|Leftovers|[from] move: Thief|[of] p1a: Blissey');
      expect(p2(tracker).active!.item).toEqual({ state: 'held', id: 'leftovers', original: false });
      expect(p1(tracker).active!.item).toEqual({ state: 'gone', id: 'leftovers', original: true });
    });

    it('an ability is null until shown, and not original after Skill Swap', () => {
      const tracker = started();
      expect(p2(tracker).active!.ability).toBeNull();
      feed(tracker, ['|-ability|p2a: Caterpie|Shield Dust']);
      expect(p2(tracker).active!.ability).toEqual({ id: 'shielddust', original: true });
      feed(tracker, [
        '|-activate|p2a: Caterpie|move: Skill Swap|p1a: Blissey|[ability] Natural Cure|[ability2] Shield Dust',
      ]);
      expect(p2(tracker).active!.ability).toEqual({ id: 'naturalcure', original: false });
      expect(p1(tracker).active!.ability).toEqual({ id: 'shielddust', original: false });
    });

    it('a forme with one ability gives it, and a forme with several leaves it unknown (the client names the first)', () => {
      const tracker = started('|switch|p2a: Scizor|Scizor, F|100/100');
      expect(p2(tracker).active!.ability).toBeNull();
      feed(tracker, ['|detailschange|p2a: Scizor|Scizor-Mega, F', '|-mega|p2a: Scizor|Scizor|Scizorite']);
      expect(p2(tracker).active!.ability).toEqual({ id: 'technician', original: true });
      // A fainted Mega Pokémon reverts silently; Scizor has Swarm, Technician and Light Metal, and none was shown.
      feed(tracker, ['|faint|p2a: Scizor', '|detailschange|p2: Scizor|Scizor, F|[silent]']);
      expect(p2(tracker).team[1]!.ability).toBeNull();
    });

    it('an ability the stream shows after a forme change is known', () => {
      const tracker = started('|switch|p2a: Scizor|Scizor, F|100/100');
      feed(tracker, ['|detailschange|p2a: Scizor|Scizor-Mega, F', '|detailschange|p2a: Scizor|Scizor, F']);
      expect(p2(tracker).team[1]!.ability).toBeNull();
      feed(tracker, ['|-ability|p2a: Scizor|Light Metal']);
      expect(p2(tracker).team[1]!.ability).toEqual({ id: 'lightmetal', original: true });
    });

    it('a transformer whose target ability was not shown has no known ability, and a shown one is not original', () => {
      const tracker = started(
        '|switch|p2a: Ditto|Ditto, L80|100/100',
        '|-ability|p2a: Ditto|Imposter|boost',
        '|-transform|p2a: Ditto|p1a: Blissey|[from] ability: Imposter',
      );
      expect(p2(tracker).active!.ability).toBeNull();
      feed(tracker, ['|-ability|p1a: Blissey|Natural Cure']);
      const known = started(
        '|-ability|p1a: Blissey|Natural Cure',
        '|switch|p2a: Ditto|Ditto, L80|100/100',
        '|-transform|p2a: Ditto|p1a: Blissey|[from] ability: Imposter',
      );
      expect(p2(known).active!.ability).toEqual({ id: 'naturalcure', original: false });
    });

    it('a Pokemon with a copied ability that switches out has its own back', () => {
      const tracker = started(
        '|switch|p2a: Ditto|Ditto, L80|100/100',
        '|-ability|p2a: Ditto|Imposter|boost',
        '|-transform|p2a: Ditto|p1a: Blissey|[from] ability: Imposter',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Ditto|Ditto, L80|100/100',
      );
      expect(p2(tracker).active!.ability).toEqual({ id: 'imposter', original: true });
    });

    it('an ability taken by Mummy is not original', () => {
      const tracker = started('|-ability|p2a: Caterpie|Mummy|[from] ability: Mummy|[of] p1a: Blissey');
      expect(p2(tracker).active!.ability).toEqual({ id: 'mummy', original: false });
    });

    it('a Tera type appears with |-terastallize|', () => {
      const tracker = started();
      expect(p2(tracker).active!.teraType).toBeNull();
      feed(tracker, ['|-terastallize|p2a: Caterpie|Water']);
      expect(p2(tracker).active!.teraType).toBe('Water');
    });

    it('counts each use of a move', () => {
      const tracker = started(
        '|move|p2a: Caterpie|Earthquake|p1a: Blissey',
        '|move|p2a: Caterpie|Protect|p2a: Caterpie',
        '|move|p2a: Caterpie|Earthquake|p1a: Blissey',
      );
      expect(p2(tracker).active!.moveUses).toEqual({ earthquake: 2, protect: 1 });
    });

    it('a move called by another move is not counted as a use of its own', () => {
      const tracker = started(
        '|move|p2a: Caterpie|Sleep Talk|p2a: Caterpie',
        '|move|p2a: Caterpie|Earthquake|p1a: Blissey|[from] move: Sleep Talk',
        '|move|p2a: Caterpie|Outrage|p1a: Blissey|[from]lockedmove',
        '|move|p2a: Caterpie|Struggle|p1a: Blissey',
      );
      const uses = p2(tracker).active!.moveUses;
      expect(uses.sleeptalk).toBe(1);
      expect(uses.earthquake ?? 0).toBe(0);
      expect(uses.outrage ?? 0).toBe(0);
      expect(uses.struggle).toBeUndefined();
    });

    it('keeps the uses of a move a Terastallized Pokemon showed before it left', () => {
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|move|p2a: Morpeko|Aura Wheel|p1a: Blissey',
        '|-terastallize|p2a: Morpeko|Electric',
        '|move|p2a: Morpeko|Aura Wheel|p1a: Blissey',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|move|p2a: Morpeko|Protect|p2a: Morpeko',
      );
      const side = p2(tracker);
      expect(side.team).toHaveLength(2);
      expect(side.active).toMatchObject({
        moves: ['aurawheel', 'protect'],
        moveUses: { aurawheel: 2, protect: 1 },
        teraType: 'Electric',
      });
    });

    it('keeps the item, ability and Tera type of a Terastallized Pokemon that left and came back', () => {
      const tracker = started(
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-item|p2a: Morpeko|Leftovers|[from] ability: Frisk|[of] p1a: Blissey',
        '|-ability|p2a: Morpeko|Hunger Switch',
        '|-terastallize|p2a: Morpeko|Electric',
        '|switch|p2a: Caterpie|Caterpie, L1, M|100/100',
        '|switch|p2a: Morpeko|Morpeko, L80, M|100/100',
        '|-enditem|p2a: Morpeko|Leftovers|[from] move: Knock Off|[of] p1a: Blissey',
      );
      const side = p2(tracker);
      expect(side.team).toHaveLength(2);
      expect(side.active).toMatchObject({
        name: 'Morpeko',
        teraType: 'Electric',
        ability: { id: 'hungerswitch', original: true },
        item: { state: 'gone', id: 'leftovers', original: true },
      });
    });
  });

  describe('a view', () => {
    it('with the team is plain data', () => {
      const tracker = started('|switch|p2a: Magikarp|Magikarp, L1, M|100/100', '|faint|p1a: Blissey');
      const view = viewOf(tracker);
      expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    });

    it('is plain data that survives a JSON round trip', () => {
      const tracker = started(
        '|-weather|RainDance',
        '|-sidestart|p1: P1|Reflect',
        '|move|p1a: Blissey|Soft-Boiled|p1a: Blissey',
        '|-boost|p2a: Caterpie|spe|1',
      );
      const view = viewOf(tracker);
      expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    });

    it('does not change when more lines are fed', () => {
      const tracker = started('|-sidestart|p1: P1|Reflect', '|move|p1a: Blissey|Soft-Boiled|p1a: Blissey');
      const before = viewOf(tracker);
      const snapshot = JSON.parse(JSON.stringify(before));
      feed(tracker, [
        '|-damage|p1a: Blissey|100/651',
        '|-boost|p1a: Blissey|def|2',
        '|-weather|Sandstorm',
        '|-sidestart|p1: P1|Spikes',
        '|move|p1a: Blissey|Seismic Toss|p2a: Caterpie',
        '|turn|2',
      ]);
      expect(before).toEqual(snapshot);
      expect(viewOf(tracker)).not.toEqual(snapshot);
    });
  });
});

describe('tracker turns and effects', () => {
  const P1_SECOND = '|switch|p1a: Chansey|Chansey, F|450/450';
  const P2_SECOND = '|switch|p2a: Pidgey|Pidgey, L1, M|100/100';

  it('a Pokémon that comes in on turn 4 has enteredTurn 4, and again the new turn when it returns', () => {
    const tracker = started('|turn|1', '|turn|2', '|turn|3', '|turn|4', P1_SECOND);
    expect(viewOf(tracker).sides.p1.team.map((p) => [p.name, p.enteredTurn])).toEqual([
      ['Blissey', 0],
      ['Chansey', 4],
    ]);
    feed(tracker, ['|turn|5', '|turn|6', '|switch|p1a: Blissey|Blissey, F|651/651']);
    const { team } = viewOf(tracker).sides.p1;
    expect(team.map((p) => p.enteredTurn)).toEqual([6, 4]);
  });

  it('sleep and bad poison carry the turn they began; other statuses and a cured status carry null', () => {
    const tracker = started('|turn|1', '|turn|2', '|-status|p1a: Blissey|slp', '|-status|p2a: Caterpie|brn');
    expect(p1(tracker).active?.statusBegan).toBe(2);
    expect(p2(tracker).active?.statusBegan).toBeNull();
    feed(tracker, ['|turn|3', '|-curestatus|p1a: Blissey|slp', '|turn|4', '|-status|p1a: Blissey|tox']);
    expect(p1(tracker).active?.statusBegan).toBe(4);
    feed(tracker, ['|turn|5', P1_SECOND]);
    expect(p1(tracker).team[0]?.statusBegan).toBe(4);
    feed(tracker, ['|-curestatus|p1a: Chansey|tox']);
    expect(p1(tracker).team[0]?.statusBegan).toBe(4);
    feed(tracker, ['|switch|p1a: Blissey|Blissey, F|651/651', '|-curestatus|p1a: Blissey|tox']);
    expect(p1(tracker).active?.statusBegan).toBeNull();
  });

  // T01-4: the rebuild needs a Rest's sleep to know its source (Sleep Clause skips it, and its length is 3).
  it('a sleep or bad poison carries the move its line named, kept on the bench and dropped with the status', () => {
    const tracker = started('|turn|1', '|-status|p1a: Blissey|slp|[from] move: Rest', '|-status|p2a: Caterpie|slp');
    expect(p1(tracker).active?.statusSource).toBe('rest');
    expect(p2(tracker).active?.statusSource).toBeNull();
    feed(tracker, ['|turn|2', P1_SECOND]);
    expect(p1(tracker).team[0]?.statusSource).toBe('rest');
    feed(tracker, ['|switch|p1a: Blissey|Blissey, F|651/651', '|-curestatus|p1a: Blissey|slp']);
    expect(p1(tracker).active?.statusSource).toBeNull();
    feed(tracker, ['|-status|p1a: Blissey|tox|[from] item: Toxic Orb', '|-status|p2a: Caterpie|brn|[from] move: Scald']);
    expect(p1(tracker).active?.statusSource).toBeNull();
    expect(p2(tracker).active?.statusSource).toBeNull();
  });

  it('an effect appears with its turn and its move, and goes with |-end|', () => {
    const tracker = started(
      '|turn|1',
      '|turn|2',
      '|turn|3',
      '|move|p2a: Caterpie|Protect|p2a: Caterpie',
      '|-start|p2a: Caterpie|Encore',
      '|-start|p1a: Blissey|Disable|Seismic Toss',
      '|-start|p1a: Blissey|move: Taunt',
      '|-start|p1a: Blissey|confusion',
      '|-start|p1a: Blissey|perish3',
      '|-start|p1a: Blissey|Taunt',
    );
    expect(p2(tracker).active?.effects).toEqual([{ id: 'encore', began: 3, move: 'protect' }]);
    expect(p1(tracker).active?.effects).toEqual([
      { id: 'confusion', began: 3, move: null },
      { id: 'disable', began: 3, move: 'seismictoss' },
      { id: 'perishsong', began: 3, move: null },
      { id: 'taunt', began: 3, move: null },
    ]);
    feed(tracker, ['|turn|4', '|-start|p1a: Blissey|Taunt', '|-end|p2a: Caterpie|Encore', '|-curestatus|p1a: Blissey|confusion|[msg]']);
    expect(p2(tracker).active?.effects).toEqual([]);
    expect(p1(tracker).active?.effects.map((e) => [e.id, e.began])).toEqual([
      ['disable', 3],
      ['perishsong', 3],
      ['taunt', 3],
    ]);
  });

  it('effects go when the Pokémon switches out, and a Substitute has no HP in the view', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|Substitute', '|-damage|p1a: Blissey|500/651');
    const [effect] = p1(tracker).active!.effects;
    expect(effect).toEqual({ id: 'substitute', began: 1, move: null });
    expect(Object.keys(effect!).sort()).toEqual(['began', 'id', 'move']);
    feed(tracker, ['|turn|2', P1_SECOND]);
    expect(p1(tracker).team[0]?.effects).toEqual([]);
    expect(p1(tracker).active?.effects).toEqual([]);
    feed(tracker, ['|switch|p1a: Blissey|Blissey, F|500/651']);
    expect(p1(tracker).active?.effects).toEqual([]);
  });

  it('an effect that starts again after ending carries the later turn', () => {
    const tracker = started('|turn|1', '|-start|p2a: Caterpie|move: Taunt', '|turn|2', '|-start|p2a: Caterpie|move: Taunt');
    expect(p2(tracker).active?.effects).toEqual([{ id: 'taunt', began: 1, move: null }]);
    feed(tracker, ['|turn|3', '|-end|p2a: Caterpie|move: Taunt', '|turn|4', '|-start|p2a: Caterpie|move: Taunt']);
    expect(p2(tracker).active?.effects).toEqual([{ id: 'taunt', began: 4, move: null }]);
  });

  it('Shed Tail gives the incoming Pokémon a Substitute from the switch turn; a Baton Pass copy keeps its turn', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|move: Taunt', '|-start|p1a: Blissey|confusion', '|turn|2');
    feed(tracker, ['|switch|p1a: Chansey|Chansey, F|450/450|[from] Baton Pass']);
    expect(p1(tracker).active?.effects).toEqual([
      { id: 'confusion', began: 1, move: null },
      { id: 'taunt', began: 1, move: null },
    ]);
    expect(p1(tracker).active?.enteredTurn).toBe(2);
    feed(tracker, ['|turn|3', '|-start|p2a: Caterpie|Substitute', '|turn|4', P2_SECOND.replace('|100/100', '|100/100|[from] Shed Tail')]);
    expect(p2(tracker).active?.effects).toEqual([{ id: 'substitute', began: 4, move: null }]);
    expect(p2(tracker).team[0]?.effects).toEqual([]);
  });
});

describe('tracker turns and effects: removals and Illusion', () => {
  const effectsOf = (tracker: Tracker) => p1(tracker).active?.effects.map((e) => e.id);

  it('a Substitute is exactly id, turn and move', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|Substitute');
    expect(p1(tracker).active?.effects).toStrictEqual([{ id: 'substitute', began: 1, move: null }]);
  });

  it('a status ends Yawn', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|move: Yawn', '|-start|p1a: Blissey|move: Taunt');
    expect(effectsOf(tracker)).toEqual(['taunt', 'yawn']);
    feed(tracker, ['|-status|p1a: Blissey|slp']);
    expect(effectsOf(tracker)).toEqual(['taunt']);
  });

  it('a forme change or a details change ends a type change', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|typechange|Water', '|-start|p1a: Blissey|move: Taunt');
    expect(effectsOf(tracker)).toEqual(['taunt', 'typechange']);
    feed(tracker, ['|-formechange|p1a: Blissey|Chansey']);
    expect(effectsOf(tracker)).toEqual(['taunt']);
    feed(tracker, ['|-start|p1a: Blissey|typechange|Fire', '|detailschange|p1a: Blissey|Chansey, F|651/651']);
    expect(effectsOf(tracker)).toEqual(['taunt']);
  });

  it('Gravity ends Magnet Rise', () => {
    const tracker = started('|turn|1', '|-start|p1a: Blissey|Magnet Rise');
    expect(effectsOf(tracker)).toEqual(['magnetrise']);
    feed(tracker, ['|-activate|p1a: Blissey|move: Gravity']);
    expect(effectsOf(tracker)).toEqual([]);
  });

  it('an Illusion reveal keeps the turns of the disguising switch for the real Pokémon, and gives the disguise name back its own', () => {
    const tracker = createTracker();
    feed(tracker, [...HEADER.map((l) => l.replace('|teamsize|p2|2', '|teamsize|p2|3')), P1_IN, P2_IN, '|turn|1', '|turn|2']);
    feed(tracker, [
      '|turn|3',
      '|switch|p2a: Chansey|Chansey, F|100/100',
      '|-status|p2a: Chansey|slp',
      '|turn|4',
      '|-start|p2a: Chansey|move: Taunt',
      '|turn|5',
      '|replace|p2a: Zoroark|Zoroark, L50|100/100',
    ]);
    const { team, active } = p2(tracker);
    expect(active?.name).toBe('Zoroark');
    expect(active?.enteredTurn).toBe(3);
    expect(active?.statusBegan).toBe(3);
    expect(active?.effects).toEqual([{ id: 'taunt', began: 4, move: null }]);
    const disguise = team.find((p) => p.name === 'Chansey');
    expect(disguise?.enteredTurn).toBeNull();
    expect(disguise?.statusBegan).toBeNull();
    expect(disguise?.effects).toEqual([]);
  });
});

describe('tracker effects the client adds on lines other than |-start|', () => {
  const effectsOf = (side: typeof p1) => (tracker: Tracker) => side(tracker).active?.effects;

  it('Destiny Bond on a |-singlemove| line shows with its turn and goes when the Pokémon moves again', () => {
    const tracker = started('|turn|1', '|turn|2', '|-singlemove|p1a: Blissey|Destiny Bond');
    expect(effectsOf(p1)(tracker)).toEqual([{ id: 'destinybond', began: 2, move: null }]);
    feed(tracker, ['|turn|3', '|move|p1a: Blissey|Seismic Toss|p2a: Caterpie']);
    expect(effectsOf(p1)(tracker)).toEqual([]);
  });

  it('a |-mustrecharge| line shows mustrecharge, which goes when the Pokémon has recharged', () => {
    const tracker = started('|turn|1', '|move|p2a: Caterpie|Hyper Beam|p1a: Blissey', '|-mustrecharge|p2a: Caterpie');
    expect(effectsOf(p2)(tracker)).toEqual([{ id: 'mustrecharge', began: 1, move: null }]);
    feed(tracker, ['|turn|2', '|cant|p2a: Caterpie|recharge', '|move|p2a: Caterpie|Tackle|p1a: Blissey']);
    expect(effectsOf(p2)(tracker)).toEqual([]);
  });

  it('Psych Up gives the user the target\'s Focus Energy, and a later copy without it takes it away', () => {
    const tracker = started('|turn|1', '|-start|p2a: Caterpie|move: Focus Energy', '|turn|2');
    feed(tracker, ['|-copyboost|p1a: Blissey|p2a: Caterpie|[from] move: Psych Up']);
    expect(effectsOf(p1)(tracker)).toEqual([{ id: 'focusenergy', began: 2, move: null }]);
    feed(tracker, ['|turn|3', '|-end|p2a: Caterpie|move: Focus Energy']);
    feed(tracker, ['|-copyboost|p1a: Blissey|p2a: Caterpie|[from] move: Psych Up']);
    expect(effectsOf(p1)(tracker)).toEqual([]);
  });
});

describe('tracker traps, which the protocol announces only with |-activate|', () => {
  it('a partial trap shows under its move with the turn, and goes with its |-end| line', () => {
    const tracker = started('|turn|1', '|turn|2', '|-activate|p1a: Blissey|move: Fire Spin|[of] p2a: Caterpie');
    expect(p1(tracker).active?.effects).toEqual([{ id: 'firespin', began: 2, move: null }]);
    feed(tracker, ['|turn|3', '|-damage|p1a: Blissey|600/651|[from] move: Fire Spin|[partiallytrapped]']);
    expect(p1(tracker).active?.effects.map((e) => e.id)).toEqual(['firespin']);
    feed(tracker, ['|-end|p1a: Blissey|Fire Spin|[partiallytrapped]']);
    expect(p1(tracker).active?.effects).toEqual([]);
  });

  it('a trapped Pokémon shows trapped until it switches out or the Pokémon that trapped it leaves', () => {
    const tracker = started('|turn|1', '|-activate|p1a: Blissey|trapped');
    expect(p1(tracker).active?.effects).toEqual([{ id: 'trapped', began: 1, move: null }]);
    feed(tracker, ['|turn|2', '|switch|p2a: Pidgey|Pidgey, L1, M|100/100']);
    expect(p1(tracker).active?.effects).toEqual([]);
    feed(tracker, ['|-activate|p1a: Blissey|trapped', '|switch|p1a: Chansey|Chansey, F|450/450']);
    expect(p1(tracker).active?.effects).toEqual([]);
    expect(p1(tracker).team[0]?.effects).toEqual([]);
  });
});

describe('tracker Illusion reveal and an earlier sleep', () => {
  it('keeps the real Pokémon\'s own sleep turn when it comes back asleep under a disguise', () => {
    const tracker = createTracker();
    feed(tracker, [
      ...HEADER.map((l) => l.replace('|teamsize|p2|2', '|teamsize|p2|3')),
      P1_IN,
      '|switch|p2a: Zoroark|Zoroark, L50|100/100',
      '|turn|1',
      '|turn|2',
      '|-status|p2a: Zoroark|slp',
      '|turn|3',
      P2_IN,
      '|turn|4',
      '|turn|5',
      '|turn|6',
      '|switch|p2a: Chansey|Chansey, F|100/100 slp',
      '|replace|p2a: Zoroark|Zoroark, L50|100/100 slp',
    ]);
    const active = p2(tracker).active;
    expect(active?.name).toBe('Zoroark');
    expect(active?.statusBegan).toBe(2);
    expect(p2(tracker).team.find((p) => p.name === 'Chansey')?.statusBegan).toBeNull();
  });
});

describe('tracker side conditions, weather, terrain and field', () => {
  it('Spikes set twice has 2 layers and the turn of the first', () => {
    const tracker = started(
      '|turn|1',
      '|-sidestart|p2: P2|Spikes',
      '|turn|2',
      '|turn|3',
      '|-sidestart|p2: P2|Spikes',
    );
    expect(p2(tracker).conditionStates).toEqual([{ id: 'spikes', layers: 2, began: 1 }]);
    expect(p1(tracker).conditionStates).toEqual([]);
  });

  it('a screen carries the turn it began and goes with |-sideend|', () => {
    const tracker = started('|turn|1', '|turn|2', '|-sidestart|p1: P1|move: Reflect');
    expect(p1(tracker).conditionStates).toEqual([{ id: 'reflect', layers: 1, began: 2 }]);
    feed(tracker, ['|turn|3', '|-sideend|p1: P1|Reflect', '|turn|4', '|-sidestart|p1: P1|move: Reflect']);
    expect(p1(tracker).conditionStates).toEqual([{ id: 'reflect', layers: 1, began: 4 }]);
    feed(tracker, ['|-sideend|p1: P1|Reflect']);
    expect(p1(tracker).conditionStates).toEqual([]);
  });

  it('Court Change moves the layers and the turns with the conditions', () => {
    const tracker = started(
      '|turn|1',
      '|-sidestart|p1: P1|Spikes',
      '|turn|2',
      '|-sidestart|p1: P1|Spikes',
      '|-sidestart|p2: P2|move: Reflect',
      '|turn|3',
      '|-swapsideconditions',
    );
    expect(p1(tracker).conditionStates).toEqual([{ id: 'reflect', layers: 1, began: 2 }]);
    expect(p2(tracker).conditionStates).toEqual([{ id: 'spikes', layers: 2, began: 1 }]);
  });

  it('the weather keeps the turn it began through its upkeep lines, and loses it when it ends', () => {
    const tracker = started('|turn|1', '|-weather|SunnyDay|[from] ability: Drought|[of] p1a: Blissey');
    expect(viewOf(tracker).weather).toBe('sunnyday');
    expect(viewOf(tracker).weatherBegan).toBe(1);
    feed(tracker, ['|-weather|SunnyDay|[upkeep]', '|turn|2', '|-weather|SunnyDay|[upkeep]', '|turn|3']);
    expect(viewOf(tracker).weatherBegan).toBe(1);
    feed(tracker, ['|-weather|none']);
    expect(viewOf(tracker).weather).toBeNull();
    expect(viewOf(tracker).weatherBegan).toBeNull();
    expect(viewOf(createTracker()).weatherBegan).toBeNull();
  });

  it('a terrain and Trick Room appear with their turns and go with |-fieldend|', () => {
    const tracker = started(
      '|turn|1',
      '|-fieldstart|move: Electric Terrain',
      '|turn|2',
      '|-fieldstart|move: Trick Room',
      '|-fieldstart|move: Gravity',
      '|turn|3',
      '|-fieldstart|move: Grassy Terrain',
    );
    expect(viewOf(tracker).terrain).toEqual({ id: 'grassyterrain', began: 3 });
    expect(viewOf(tracker).fieldEffects).toEqual([
      { id: 'gravity', began: 2 },
      { id: 'trickroom', began: 2 },
    ]);
    feed(tracker, ['|-fieldend|move: Grassy Terrain', '|-fieldend|move: Trick Room']);
    expect(viewOf(tracker).terrain).toBeNull();
    expect(viewOf(tracker).fieldEffects).toEqual([{ id: 'gravity', began: 2 }]);
    expect(viewOf(createTracker()).terrain).toBeNull();
    expect(viewOf(createTracker()).fieldEffects).toEqual([]);
  });

  it('conditions and conditionStates name the same ids', () => {
    const tracker = started(
      '|turn|1',
      '|-sidestart|p1: P1|move: Stealth Rock',
      '|-sidestart|p1: P1|move: Future Sight',
      '|-sidestart|p1: P1|Toxic Spikes',
      '|-sidestart|p1: P1|move: Light Screen',
    );
    const side = p1(tracker);
    expect(side.conditionStates.map((c) => c.id)).toEqual(side.conditions);
    expect(side.conditions).toEqual(['lightscreen', 'stealthrock', 'toxicspikes']);
  });

  it('a field effect the tracker has no name for is refused', () => {
    const tracker = started('|turn|1');
    let error: unknown;
    try {
      feed(tracker, ['|-fieldstart|move: Fake Room']);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).reason).toBe('protocol-exception');
  });
});
