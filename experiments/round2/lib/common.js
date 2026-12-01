'use strict';
// Shared helpers for all BattleLens round-2 experiments.
// Everything goes through the official simulator's public Battle API.
const PS = require('pokemon-showdown');
const { Battle, Dex, Teams, TeamValidator, PRNG } = PS;
const { State } = require('pokemon-showdown/dist/sim/state');

function makeBattle(formatid, p1team, p2team, seed) {
  const battle = new Battle({ formatid, seed: seed || [1, 2, 3, 4] });
  battle.setPlayer('p1', { name: 'P1', team: p1team });
  battle.setPlayer('p2', { name: 'P2', team: p2team });
  return battle;
}

// Safe clone: serialise to a STRING and parse a fresh object every time.
function snapshot(battle) { return JSON.stringify(battle.toJSON()); }
function restore(str) { return Battle.fromJSON(str); }
function clone(battle) { return restore(snapshot(battle)); }

// Enumerate legal choices for one side from its pending request.
// opts.gimmicks=false drops mega/z/tera variants (used to keep action sets small).
function legalChoices(battle, sideid, opts = {}) {
  const side = battle[sideid];
  const req = side.activeRequest;
  if (!req || req.wait) return [];
  const out = [];
  const pokes = req.side.pokemon;
  const switches = () => {
    const s = [];
    for (let i = 0; i < pokes.length; i++) {
      const p = pokes[i];
      if (p.active) continue;
      if (p.condition.endsWith(' fnt')) continue;
      s.push(`switch ${i + 1}`);
    }
    return s;
  };
  if (req.teamPreview) return ['default'];
  if (req.forceSwitch) {
    // Revival Blessing reuses the forceSwitch request but requires choosing a FAINTED teammate.
    if (pokes.some(p => p.reviving)) {
      const r = [];
      for (let i = 0; i < pokes.length; i++) if (!pokes[i].active && pokes[i].condition.endsWith(' fnt')) r.push(`switch ${i + 1}`);
      return r;
    }
    return switches();
  }
  const act = req.active[0];
  const gimmicks = opts.gimmicks !== false;
  act.moves.forEach((m, i) => {
    if (m.disabled) return;
    out.push(`move ${i + 1}`);
    if (gimmicks && act.canMegaEvo) out.push(`move ${i + 1} mega`);
    if (gimmicks && act.canTerastallize) out.push(`move ${i + 1} terastallize`);
  });
  if (gimmicks && act.canZMove) {
    act.canZMove.forEach((z, i) => { if (z) out.push(`move ${i + 1} zmove`); });
  }
  // The request only says `maybeTrapped` when the trapping source is hidden from the player
  // (e.g. an unrevealed Arena Trap / Shadow Tag). With full simulator state we can resolve it;
  // a player-view tracker cannot, and must treat switching as "possibly illegal".
  const mon = side.active[0];
  const reallyTrapped = act.trapped || (opts.omniscient !== false && mon && mon.trapped);
  if (!reallyTrapped) out.push(...switches());
  return out;
}

// Advance one decision point. Either choice may be null if that side is waiting.
function step(battle, c1, c2) {
  if (c1) { if (!battle.choose('p1', c1)) throw new Error(`p1 illegal: ${c1} :: ${battle.p1.choice.error}`); }
  if (c2) { if (!battle.choose('p2', c2)) throw new Error(`p2 illegal: ${c2} :: ${battle.p2.choice.error}`); }
}

function hpFrac(side) {
  let s = 0;
  for (const p of side.pokemon) s += p.hp / p.maxhp;
  return s / side.pokemon.length;
}
function alive(side) { return side.pokemon.filter(p => !p.fainted).length; }

// Deterministic small PRNG for experiment-level randomness (independent of sim PRNG).
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seed4(n) { return [n & 0xffff, (n >>> 16) & 0xffff, (n * 7919) & 0xffff, (n * 104729) & 0xffff]; }

// Seeded random-battle team (Teams.generate is unseeded by default, which breaks reproducibility).
function randTeam(format, n) { return Teams.pack(Teams.generate(format, { seed: seed4(n * 2654435761 >>> 0) })); }

function assert(cond, msg) {
  if (!cond) { console.log('  ASSERT FAIL: ' + msg); process.exitCode = 1; return false; }
  console.log('  ok: ' + msg); return true;
}

module.exports = { PS, Battle, Dex, Teams, TeamValidator, PRNG, State, makeBattle, snapshot, restore, clone,
  legalChoices, step, randTeam, hpFrac, alive, mulberry32, seed4, assert };
