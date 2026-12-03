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
      sides: { p1: { active: null, conditions: [] }, p2: { active: null, conditions: [] } },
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
      species: 'Blissey',
      hp: 651,
      maxHp: 651,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
    });
    expect(p2(tracker).active).toEqual({
      species: 'Caterpie',
      hp: 100,
      maxHp: 100,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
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
      species: 'Magikarp',
      hp: 100,
      maxHp: 100,
      status: '',
      boosts: ZERO_BOOSTS,
      moves: [],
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

  describe('a view', () => {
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
