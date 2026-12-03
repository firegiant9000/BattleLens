// Experiment 2: arbitrary mid-battle positions, cloning, RNG control, legal actions, throughput
const {Dex, Teams, Battle} = require('pokemon-showdown');
const {State} = require('pokemon-showdown/dist/sim/state');
const {PRNG} = require('pokemon-showdown/dist/sim/prng');
const out = (...a) => console.log(...a);
const FMT = 'gen9nationaldexag';
const {myTeam, oppTeam} = require('./teams');

function fresh(seed = [1, 2, 3, 4]) {
  const b = new Battle({formatid: FMT, seed});
  b.setPlayer('p1', {name: 'Me', team: JSON.parse(JSON.stringify(myTeam))});
  b.setPlayer('p2', {name: 'Opp', team: JSON.parse(JSON.stringify(oppTeam))});
  b.makeChoices('team 1234', 'team 1234');
  return b;
}

// --- 2a. serialize / deserialize round trip and determinism
let b = fresh();
b.makeChoices('move dragondance', 'move swordsdance');
const json = State.serializeBattle(b);
const str = JSON.stringify(json);
out('2a. serialized state size (bytes):', str.length);
const c1 = State.deserializeBattle(JSON.parse(str));
const c2 = State.deserializeBattle(JSON.parse(str));
c1.makeChoices('move earthquake', 'move ivycudgel');
c2.makeChoices('move earthquake', 'move ivycudgel');
out('    two clones, same choices -> identical logs:', c1.log.join('\n') === c2.log.join('\n'));
out('    original untouched (turn):', b.turn, '| clone turn:', c1.turn);

// --- 2b. clone timing
const N = 300;
let t0 = process.hrtime.bigint();
for (let i = 0; i < N; i++) State.deserializeBattle(JSON.parse(str));
let ms = Number(process.hrtime.bigint() - t0) / 1e6;
out(`2b. deserialize from JSON string: ${(ms / N).toFixed(2)} ms per clone (${N} clones)`);
t0 = process.hrtime.bigint();
for (let i = 0; i < N; i++) State.serializeBattle(b);
ms = Number(process.hrtime.bigint() - t0) / 1e6;
out(`    serialize: ${(ms / N).toFixed(2)} ms per call`);

// --- 2c. RNG control: reseed a clone to sample different outcomes of the same joint action
const outcomes = {};
for (let s = 0; s < 200; s++) {
  const c = State.deserializeBattle(JSON.parse(str));
  c.prng = new PRNG([s, s * 7 + 1, s * 13 + 2, s * 17 + 3]);
  c.makeChoices('move earthquake', 'move ivycudgel');
  const d = c.p1.active[0], o = c.p2.active[0];
  const key = `Dragonite ${d.fainted ? 'KO' : 'alive'} / Ogerpon ${o.fainted ? 'KO' : 'alive'}`;
  outcomes[key] = (outcomes[key] || 0) + 1;
}
out('2c. 200 reseeded samples of (Earthquake, Ivy Cudgel) after DD/SD turn:', outcomes);

// --- 2d. inject an arbitrary position by direct mutation (HP, status, boosts, hazards, revealed tera)
const m = fresh();
const drag = m.p1.active[0], oger = m.p2.active[0];
m.actions.terastallize(oger);       // already Tera Fire (Embody Aspect fires and gives +1 Atk by itself)
oger.setBoost({atk: 1});            // pin the boost to exactly +1, as in Example A
m.makeRequest('move');              // refresh both players' request objects after mutating
m.p1.addSideCondition('stealthrock', oger);
m.p1.pokemon[1].sethp(Math.floor(m.p1.pokemon[1].maxhp * 0.4)); // Skarmory at 40%
m.p2.pokemon[1].setStatus('par');   // bench Metagross paralysed
out('2d. injected: Ogerpon boosts', JSON.stringify(oger.boosts), 'tera', oger.terastallized, '| types', oger.getTypes(), '| SR on my side:', !!m.p1.sideConditions.stealthrock, '| Skarmory hp', m.p1.pokemon[1].hp + '/' + m.p1.pokemon[1].maxhp, '| Metagross status', m.p2.pokemon[1].status);
const injected = JSON.stringify(State.serializeBattle(m));
const m2 = State.deserializeBattle(JSON.parse(injected));
out('    survives serialize round trip:', m2.p2.active[0].boosts.atk === 1 && m2.p1.sideConditions.stealthrock && m2.p2.pokemon[1].status === 'par' && m2.p2.active[0].terastallized === 'Fire' && m2.p1.pokemon[1].hp === m.p1.pokemon[1].hp);

// --- 2e. legal action enumeration from the request object
function legal(battle, sid) {
  const req = battle[sid].activeRequest; const acts = [];
  if (!req || req.wait) return acts;
  if (req.forceSwitch) {
    req.side.pokemon.forEach((p, i) => { if (!p.active && !p.condition.endsWith(' fnt')) acts.push(`switch ${i + 1}`); });
    return acts;
  }
  const a = req.active[0];
  a.moves.forEach((mv, i) => {
    if (mv.disabled) return;
    acts.push(`move ${i + 1}`);
    if (a.canTerastallize) acts.push(`move ${i + 1} terastallize`);
    if (a.canMegaEvo) acts.push(`move ${i + 1} mega`);
    if (a.canZMove && a.canZMove[i]) acts.push(`move ${i + 1} zmove`);
  });
  if (!a.trapped) req.side.pokemon.forEach((p, i) => { if (!p.active && !p.condition.endsWith(' fnt')) acts.push(`switch ${i + 1}`); });
  return acts;
}
out('2e. legal actions p1:', legal(m, 'p1').join(' | '));
out('    legal actions p2:', legal(m, 'p2').join(' | '));

// --- 2f. throughput: single-step joint actions from a cloned state, and full random playouts
// NOTE: deserializeBattle must get a freshly parsed object each time (see 2g)
const base = injected;
t0 = process.hrtime.bigint(); let steps = 0;
for (let i = 0; i < 300; i++) {
  const c = State.deserializeBattle(JSON.parse(base));
  c.prng = new PRNG([i, 1, 2, 3]);
  c.makeChoices('move earthquake', 'move ivycudgel'); steps++;
}
ms = Number(process.hrtime.bigint() - t0) / 1e6;
out(`2f. clone + one turn: ${(ms / steps).toFixed(2)} ms each -> ${(1000 * steps / ms).toFixed(0)} one-turn evaluations/sec (single thread)`);

function playout(battle, rng) {
  let turns = 0;
  while (!battle.ended && turns < 300) {
    for (const sid of ['p1', 'p2']) {
      const acts = legal(battle, sid);
      if (!acts.length) continue;
      let tries = 0;
      while (tries++ < 20) { if (battle.choose(sid, acts[Math.floor(rng() * acts.length)])) break; }
      if (tries > 20) battle.choose(sid, 'default');
    }
    if (battle.allChoicesDone()) battle.commitChoices();
    turns++;
  }
  return {winner: battle.winner, turns: battle.turn};
}
let seed = 12345; const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
t0 = process.hrtime.bigint(); let wins = {Me: 0, Opp: 0, '': 0}, totalTurns = 0; const P = 200;
for (let i = 0; i < P; i++) {
  const c = State.deserializeBattle(JSON.parse(base)); c.prng = new PRNG([i, 5, 6, 7]);
  const r = playout(c, rng); wins[r.winner || ''] = (wins[r.winner || ''] || 0) + 1; totalTurns += r.turns;
}
ms = Number(process.hrtime.bigint() - t0) / 1e6;
out(`    ${P} random playouts to the end: ${(ms / P).toFixed(1)} ms each (${(1000 * P / ms).toFixed(0)}/sec), avg ${(totalTurns / P).toFixed(1)} turns, ${(ms / totalTurns).toFixed(2)} ms per turn; results`, wins);

// --- 2g. gotcha check: reusing one parsed object across clones
try {
  const shared = JSON.parse(injected); let n = 0;
  for (let i = 0; i < 300; i++) { const c = State.deserializeBattle(shared); c.prng = new PRNG([i, 1, 2, 3]); c.makeChoices('move earthquake', 'move ivycudgel'); n++; }
  out('2g. reusing one parsed object for 300 clones: ok', n);
} catch (e) { out('2g. reusing one parsed object across clones FAILS:', e.message); }
