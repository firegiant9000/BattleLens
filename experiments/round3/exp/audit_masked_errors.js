// Scratch diagnostic (not part of the preserved bundle): how often did Experiment E's silent fallbacks fire?
const R = (process.env.BATTLELENS_R2 || '/home/claude/battlelens-r2') + '/';
const fs = require('fs');
const C = require(R + 'lib/common'), S = require(R + 'lib/search'), A = require(R + 'lib/agents');
const model = JSON.parse(fs.readFileSync(R + 'model_f_logistic.json'));
let inEval = 0; const cnt = { evals: 0, evalNaN: 0, gameStepThrows: 0, steps: 0, msgs: {} };
const origEval = S.evalPair;
S.evalPair = function (...a) { inEval++; const v = origEval.apply(this, a); inEval--; cnt.evals++; if (Number.isNaN(v)) cnt.evalNaN++; return v; };
const origStep = C.step;
C.step = function (...a) { if (!inEval) cnt.steps++; try { return origStep.apply(this, a); } catch (e) { if (!inEval) { cnt.gameStepThrows++; const k = e.message.replace(/p[12] illegal: /, '').slice(0, 70); cnt.msgs[k] = (cnt.msgs[k] || 0) + 1; } throw e; } };
const mk = n => ({ random: A.randomPolicy, maxdmg: (b, s, r) => A.maxDamagePolicy(b, s, r, 0), search_hp: A.makeSearchPolicy(S.evalHP, 1),
  search_hp_om: A.makeSearchPolicy(S.evalHP, 3, (b, s, r) => A.maxDamagePolicy(b, s, r, 0)),
  search_lr_om: A.makeSearchPolicy(A.makeLearnedEval(model.weights_all), 3, (b, s, r) => A.maxDamagePolicy(b, s, r, 0)) }[n]);
for (const [an, bn, first, num] of [['maxdmg', 'random', 0, 50], ['search_hp', 'maxdmg', 1000, 25], ['search_hp_om', 'maxdmg', 1000, 25], ['search_lr_om', 'maxdmg', 1000, 25]]) {
  Object.assign(cnt, { evals: 0, evalNaN: 0, gameStepThrows: 0, steps: 0, msgs: {} });
  let games = 0, ties = 0, gamesWithThrow = 0;
  for (let k = first; k < first + num; k++) {
    const t1 = C.randTeam('gen9randombattle', 700000 + 2 * k), t2 = C.randTeam('gen9randombattle', 700001 + 2 * k);
    for (const [p, q] of [[mk(an), mk(bn)], [mk(bn), mk(an)]]) { const before = cnt.gameStepThrows; const r = A.playGame('gen9randombattle', t1, t2, 800000 + k, p, q); games++; if (r === 'tie') ties++; if (cnt.gameStepThrows > before) gamesWithThrow++; }
  }
  console.log(`${an} vs ${bn}: ${games} games | game-level choice errors masked by fallback: ${cnt.gameStepThrows} in ${cnt.steps} steps, affecting ${gamesWithThrow} games | search evaluations returning NaN (scored as -1): ${cnt.evalNaN} of ${cnt.evals} | ties ${ties}`);
  for (const [m, c] of Object.entries(cnt.msgs)) console.log(`     ${c}x ${m}`);
}
