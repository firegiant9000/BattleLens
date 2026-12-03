'use strict';
// Experiment H — what can a player-view tracker (@pkmn/client fed ONLY p1's protocol stream) know, and is it right?
// Compares the tracker with the simulator's ground truth after every decision, and measures how much of the
// opponent's team is still unknown when the game ends.
const C = require('../lib/common');
const A = require('../lib/agents');
const T = require('../lib/teams');
const { extractChannelMessages } = require('pokemon-showdown/dist/sim/battle');
const { Battle: ClientBattle } = require('@pkmn/client');
const { Protocol } = require('@pkmn/protocol');
const { Generations } = require('@pkmn/data');
const { Dex } = require('@pkmn/dex');
const gens = new Generations(Dex, d => !!d.exists);
const { Battle } = C;

function run(format, mk, games, label) {
  const st = { checks: 0, ownHp: 0, oppHp: 0, status: 0, boosts: 0, weather: 0, hazards: 0, movesSubset: 0, handlerErrors: 0, lines: 0,
    oppSeen: 0, oppTotal: 0, movesKnown: 0, movesTotal: 0, itemKnown: 0, abilityKnown: 0, turns: 0, games: 0 };
  const firstBad = {};
  for (let g = 0; g < games; g++) {
    const [t1, t2] = mk(g);
    const p1Lines = [];
    const sim = new Battle({ formatid: format, seed: C.seed4(61000 + g), send: (type, data) => {
      if (type !== 'update') return;
      const chunk = Array.isArray(data) ? data.join('\n') : data;
      p1Lines.push(...extractChannelMessages(chunk, [1])[1]);
    } });
    sim.setPlayer('p1', { name: 'P1', team: t1 }); sim.setPlayer('p2', { name: 'P2', team: t2 });
    const cb = new ClientBattle(gens);
    let fed = 0;
    const feed = () => { sim.sendUpdates(); for (; fed < p1Lines.length; fed++) { st.lines++; try { const { args, kwArgs } = Protocol.parseBattleLine(p1Lines[fed]); cb.add(args, kwArgs); } catch (e) { st.handlerErrors++; } } };
    const r1 = C.mulberry32(g * 7 + 1), r2 = C.mulberry32(g * 11 + 2);
    const pol = (b, s, r) => A.maxDamagePolicy(b, s, r, 0.2);
    if (sim.requestState === 'teampreview') C.step(sim, 'default', 'default');
    let guard = 0;
    while (!sim.ended && sim.turn < 200 && guard++ < 600) {
      feed();
      if (sim.requestState === 'move') {
        const ta = sim.p1.active[0], to = sim.p2.active[0], ca = cb.p1.active[0], co = cb.p2.active[0];
        if (ta && to && ca && co && !ta.fainted && !to.fainted) {
          st.checks++;
          const ok = (k, cond, detail) => { if (cond) st[k]++; else if (!firstBad[k]) firstBad[k] = `${label} g${g} t${sim.turn}: ${detail}`; };
          ok('ownHp', ca.hp === ta.hp && ca.maxhp === ta.maxhp, `own hp tracker ${ca.hp}/${ca.maxhp} truth ${ta.hp}/${ta.maxhp}`);
          const truePct = 100 * to.hp / to.maxhp, trkPct = 100 * co.hp / co.maxhp;
          ok('oppHp', Math.abs(truePct - trkPct) <= 1.01, `opp hp% tracker ${trkPct.toFixed(1)} truth ${truePct.toFixed(1)}`);
          ok('status', (ca.status || '') === (ta.status || '') && (co.status || '') === (to.status || ''), `status tracker ${ca.status}/${co.status} truth ${ta.status}/${to.status}`);
          const bs = (p) => ['atk', 'def', 'spa', 'spd', 'spe'].map(k => (p.boosts[k] || 0)).join(',');
          ok('boosts', bs(ca) === bs(ta) && bs(co) === bs(to), `boosts tracker ${bs(ca)}|${bs(co)} truth ${bs(ta)}|${bs(to)}`);
          const wmap = { sunnyday: 'sun', raindance: 'rain', sandstorm: 'sand', snowscape: 'snow', hail: 'hail', '': '' };
          const tw = (cb.field.weather || '').toString().toLowerCase().replace(/[^a-z]/g, '');
          ok('weather', (tw === '' && !sim.field.weather) || tw.startsWith(wmap[sim.field.weather] || sim.field.weather) || tw === sim.field.weather, `weather tracker "${tw}" truth "${sim.field.weather}"`);
          const hz = s => ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'].filter(k => s.sideConditions[k]).join(',');
          ok('hazards', hz(cb.p1) === hz(sim.p1) && hz(cb.p2) === hz(sim.p2), `hazards tracker ${hz(cb.p1)}|${hz(cb.p2)} truth ${hz(sim.p1)}|${hz(sim.p2)}`);
          const trueMoves = new Set(to.baseMoveSlots.map(m => m.id));
          ok('movesSubset', co.moveSlots.every(m => trueMoves.has(m.id) || to.transformed || to.volatiles.mimic), `revealed ${co.moveSlots.map(m => m.id)} not subset of ${[...trueMoves]}`);
        }
      }
      const n1 = C.legalChoices(sim, 'p1').length > 0, n2 = C.legalChoices(sim, 'p2').length > 0;
      try { C.step(sim, n1 ? pol(sim, 'p1', r1) : null, n2 ? pol(sim, 'p2', r2) : null); }
      catch (e) { sim.undoChoice('p1'); sim.undoChoice('p2'); C.step(sim, n1 ? C.legalChoices(sim, 'p1', { gimmicks: false })[0] : null, n2 ? C.legalChoices(sim, 'p2', { gimmicks: false })[0] : null); }
    }
    feed();
    st.games++; st.turns += sim.turn;
    // end-of-game knowledge about the opponent's team
    st.oppTotal += sim.p2.pokemon.length;
    for (const tp of sim.p2.pokemon) {
      const cp = cb.p2.team.find(x => x.baseSpeciesForme === tp.baseSpecies.name || x.speciesForme === tp.species.name || x.speciesForme.startsWith(tp.baseSpecies.baseSpecies));
      st.movesTotal += tp.baseMoveSlots.length;
      if (!cp) continue;
      st.oppSeen++;
      st.movesKnown += cp.moveSlots.filter(m => tp.baseMoveSlots.some(x => x.id === m.id)).length;
      if (cp.item || cp.lastItem) st.itemKnown++;
      if (cp.ability || cp.baseAbility) st.abilityKnown++;
    }
  }
  const pct = k => `${st[k]}/${st.checks} (${(100 * st[k] / st.checks).toFixed(1)}%)`;
  console.log(`\n== H [${label}] ${st.games} games, mean ${(st.turns / st.games).toFixed(1)} turns, ${st.lines} protocol lines, handler errors ${st.handlerErrors} ==`);
  console.log(`  tracker vs truth at ${st.checks} decision points:`);
  for (const [k, name] of [['ownHp', 'own active HP exact'], ['oppHp', 'opposing active HP within 1 point'], ['status', 'status both actives'], ['boosts', 'stat stages both actives'], ['weather', 'weather'], ['hazards', 'hazards both sides'], ['movesSubset', 'revealed moves are a subset of the true moves']])
    console.log(`    ${name.padEnd(46)} ${pct(k)}${firstBad[k] ? '   first miss: ' + firstBad[k].slice(0, 150) : ''}`);
  console.log(`  still hidden when the game ended: opposing Pokémon never seen ${st.oppTotal - st.oppSeen}/${st.oppTotal} (${(100 * (st.oppTotal - st.oppSeen) / st.oppTotal).toFixed(0)}%); moves unrevealed ${st.movesTotal - st.movesKnown}/${st.movesTotal} (${(100 * (st.movesTotal - st.movesKnown) / st.movesTotal).toFixed(0)}%); of Pokémon seen: item unknown ${st.oppSeen - st.itemKnown}/${st.oppSeen} (${(100 * (st.oppSeen - st.itemKnown) / st.oppSeen).toFixed(0)}%), ability unknown ${st.oppSeen - st.abilityKnown}/${st.oppSeen} (${(100 * (st.oppSeen - st.abilityKnown) / st.oppSeen).toFixed(0)}%)`);
}
run('gen9randombattle', g => [C.randTeam('gen9randombattle', 90000 + 2 * g), C.randTeam('gen9randombattle', 90001 + 2 * g)], 60, 'gen9randombattle');
run('gen9ou', () => [T.OU_A, T.OU_B], 20, 'gen9ou');
run('gen9nationaldexag', () => [T.ND_A, T.ND_B], 20, 'gen9nationaldexag');
