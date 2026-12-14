import { describe, expect, it } from 'vitest';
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

describe('tracker item rules', () => {
  it('a popped Air Balloon leaves lastItem empty and ateBerry false', () => {
    const tracker = started('|turn|1', '|-enditem|p1a: Blissey|Air Balloon');
    expect(p1(tracker).active?.lastItem).toBe('');
    expect(p1(tracker).active?.ateBerry).toBe(false);
  });

  it('stealeat marks the eater, not the victim, and the victim keeps an empty lastItem', () => {
    const tracker = started('|turn|1', '|-enditem|p2a: Caterpie|Sitrus Berry|[from] stealeat|[of] p1a: Blissey');
    expect(p1(tracker).active?.ateBerry).toBe(true);
    expect(p2(tracker).active?.ateBerry).toBe(false);
    expect(p2(tracker).active?.lastItem).toBe('');
  });

  it.each(['[from] ability: Harvest', '[from] move: Recycle'])('%s clears lastItem after an eaten berry', (source) => {
    const tracker = started('|turn|1', '|-enditem|p1a: Blissey|Sitrus Berry|[eat]');
    expect(p1(tracker).active?.lastItem).toBe('sitrusberry');
    expect(p1(tracker).active?.ateBerry).toBe(true);
    feed(tracker, [`|-item|p1a: Blissey|Sitrus Berry|${source}`]);
    expect(p1(tracker).active?.lastItem).toBe('');
  });
});

describe('tracker Baton Pass rules', () => {
  it('keeps Taunt and Substitute and drops Encore, Yawn and Disable', () => {
    const tracker = started(
      '|turn|1',
      '|-start|p1a: Blissey|move: Taunt',
      '|-start|p1a: Blissey|Substitute',
      '|-start|p1a: Blissey|Encore',
      '|-start|p1a: Blissey|move: Yawn',
      '|-start|p1a: Blissey|Disable|Seismic Toss',
    );
    expect(p1(tracker).active?.effects.map((e) => e.id).sort()).toEqual(['disable', 'encore', 'substitute', 'taunt', 'yawn']);
    feed(tracker, ['|turn|2', '|switch|p1a: Chansey|Chansey, F|450/450|[from] Baton Pass']);
    expect(p1(tracker).active?.effects.map((e) => e.id).sort()).toEqual(['substitute', 'taunt']);
  });
});
