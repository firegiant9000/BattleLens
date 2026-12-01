const {Battle} = require('pokemon-showdown');
const {State} = require('pokemon-showdown/dist/sim/state');
const {PRNG} = require('pokemon-showdown/dist/sim/prng');
const {myTeam, oppTeam} = require('./teams');
function fresh() { const b = new Battle({formatid:'gen9nationaldexag', seed:[1,2,3,4]});
  b.setPlayer('p1',{team:JSON.parse(JSON.stringify(myTeam))}); b.setPlayer('p2',{team:JSON.parse(JSON.stringify(oppTeam))}); b.makeChoices('team 1234','team 1234'); return b; }
function run(label, setup, fresher) {
  const m = fresh(); setup(m); const s = JSON.stringify(State.serializeBattle(m)); const shared = JSON.parse(s);
  let ok = 0, err = {};
  for (let i = 0; i < 300; i++) { try { const c = State.deserializeBattle(fresher ? JSON.parse(s) : shared); c.prng = new PRNG([i,1,2,3]); c.makeChoices('move earthquake','move ivycudgel'); ok++; } catch (e) { err[e.message] = (err[e.message]||0)+1; } }
  console.log(label.padEnd(48), 'ok', ok, 'errors', JSON.stringify(err));
}
const A = m => { m.p2.active[0].setBoost({atk:1}); m.actions.terastallize(m.p2.active[0]); m.p1.addSideCondition('stealthrock', m.p2.active[0]); m.p1.pokemon[1].sethp(133); m.p2.pokemon[1].setStatus('par'); };
const B = m => { A(m); m.makeRequest('move'); };
run('old order, no makeRequest, fresh parse', A, true);
run('old order, no makeRequest, shared object', A, false);
run('with makeRequest, fresh parse', B, true);
run('with makeRequest, shared object', B, false);
