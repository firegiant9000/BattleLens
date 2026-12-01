const out = (...a) => console.log(...a);
const {Battle: SimBattle, extractChannelMessages} = (() => { const ps = require('pokemon-showdown'); const bs = require('pokemon-showdown/dist/sim/battle'); return {Battle: ps.Battle, extractChannelMessages: bs.extractChannelMessages}; })();
const {myTeam, oppTeam} = require('./teams');
const {Battle: ClientBattle, Handler} = require('@pkmn/client');
const {Protocol} = require('@pkmn/protocol');
const {Generations} = require('@pkmn/data');
const {Dex} = require('@pkmn/dex');

// play a few turns in the real simulator, capturing what is sent to each player
const sent = {p1: [], p2: [], spectator: []};
const sim = new SimBattle({formatid: 'gen9nationaldexag', seed: [1, 2, 3, 4], send: (type, data) => {
  if (type !== 'update') return;
  const chunk = Array.isArray(data) ? data.join('\n') : data;
  const split = extractChannelMessages(chunk, [-1, 0, 1, 2]);
  sent.spectator.push(...split[0]); sent.p1.push(...split[1]); sent.p2.push(...split[2]);
}});
sim.setPlayer('p1', {name: 'Me', team: JSON.parse(JSON.stringify(myTeam))});
sim.setPlayer('p2', {name: 'Opp', team: JSON.parse(JSON.stringify(oppTeam))});
sim.makeChoices('team 1234', 'team 1234');
sim.makeChoices('move dragondance', 'move rocktomb terastallize');
sim.makeChoices('move extremespeed', 'move swordsdance');
sim.sendUpdates();
out('p1-visible protocol lines:', sent.p1.length, '| sample of HP lines as p1 sees them:');
sent.p1.filter(l => l.startsWith('|-damage') || l.startsWith('|switch')).slice(0, 4).forEach(l => out('   ', l));
out('same lines as a spectator sees them:');
sent.spectator.filter(l => l.startsWith('|-damage') || l.startsWith('|switch')).slice(0, 4).forEach(l => out('   ', l));

// feed the p1 view into @pkmn/client and see what state it reconstructs
const gens = new Generations(Dex, d => !!d.exists);   // include National Dex ("Past") data
const cb = new ClientBattle(gens); const h = null;
let errors = 0;
for (const line of sent.p1) {
  try { const {args, kwArgs} = Protocol.parseBattleLine(line); const key = Protocol.key(args); cb.add(args, kwArgs); } catch (e) { errors++; if (errors < 3) out('   parse/handle error on', line.slice(0, 60), '->', e.message); }
}
const opp = cb.p2.active[0], me = cb.p1.active[0];
out('client-tracked opponent active:', opp && {species: opp.speciesForme, hpPct: Math.round(100 * opp.hp / opp.maxhp), revealedMoves: opp.moveSlots.map(m => m.id), boosts: opp.boosts, terastallized: opp.terastallized, itemKnown: opp.item || '(unknown)', abilityKnown: opp.ability || '(unknown)'});
out('client-tracked my active:', me && {species: me.speciesForme, hp: me.hp + '/' + me.maxhp, boosts: me.boosts});
out('handler errors:', errors, '| turn:', cb.turn);
