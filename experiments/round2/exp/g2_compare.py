"""Experiment G2 (step 2) — poke-engine vs @smogon/calc and the official simulator on turn-1 single-hit damage.
usage: python3 exp/g2_compare.py <label> [path-to-alternative-poke_engine-build]
The first build on sys.path is used; pass the Gen 9 build directory to test it instead of the PyPI default."""
import sys, json, collections, time
label = sys.argv[1]
if len(sys.argv) > 2: sys.path.insert(0, sys.argv[2])
import poke_engine as pe
from poke_engine import State, Side, Pokemon, Move, calculate_damage, monte_carlo_tree_search

W = {'sunnyday':'sun','raindance':'rain','sandstorm':'sand','snowscape':'snow','hail':'hail','none':'none','desolateland':'harshsun','primordialsea':'heavyrain'}
T = {'electricterrain':'electricterrain','grassyterrain':'grassyterrain','mistyterrain':'mistyterrain','psychicterrain':'psychicterrain','none':'none'}
def mon(m):
    return Pokemon(id=m['id'], level=m['level'], types=tuple(m['types']), base_types=tuple(m['types']), hp=m['hp'], maxhp=m['maxhp'],
        ability=m['ability'], base_ability=m['ability'], item=m['item'], nature=m['nature'], evs=tuple(m['evs']),
        attack=m['stats']['atk'], defense=m['stats']['def'], special_attack=m['stats']['spa'], special_defense=m['stats']['spd'], speed=m['stats']['spe'],
        status=m['status'], weight_kg=m['weightkg'], moves=[Move(id=x['id'], pp=x['pp']) for x in m['moves']], tera_type=m['tera'])
def side(s):
    b = s['boosts']
    return Side(pokemon=[mon(m) for m in s['pokemon']], attack_boost=b['atk'], defense_boost=b['def'], special_attack_boost=b['spa'],
        special_defense_boost=b['spd'], speed_boost=b['spe'])
pos = json.load(open('data_g2_positions.json'))
res = collections.defaultdict(lambda: dict(cases=0, build_fail=0, calc_fail=0, exact=0, within2pct=0, off=0, sim_above_max=0, sim_checked=0))
bad = []; fails = collections.Counter(); states = []
for p in pos:
    r = res[p['label']]
    try:
        st = State(side_one=side(p['p1']), side_two=side(p['p2']), weather=W.get(p['weather'],'none'), terrain=T.get(p['terrain'],'none'))
        st.to_string(); states.append((p['label'], st))
    except BaseException as e:
        r['build_fail'] += len(p['moves']); r['cases'] += len(p['moves']); fails[str(e)[:60]] += 1; continue
    for mv in p['moves']:
        r['cases'] += 1
        try: d1, d2 = calculate_damage(st, mv['id'], p['oppMove'], True)
        except BaseException as e:
            r['calc_fail'] += 1; fails[str(e)[:60]] += 1; continue
        eng_max = d1[0] if d1 else 0
        cm = mv['calcMax']
        if cm == 0 and eng_max == 0: r['exact'] += 1
        elif abs(eng_max - cm) <= 1: r['exact'] += 1
        elif cm and abs(eng_max - cm) / cm <= 0.02: r['within2pct'] += 1
        else:
            r['off'] += 1
            a, d = p['p1']['pokemon'][0], p['p2']['pokemon'][0]
            bad.append((p['label'], f"{a['id']}[{a['ability']}/{a['item']}] {mv['id']} -> {d['id']}[{d['ability']}/{d['item']}]", eng_max, cm, mv['simObserved'][:3]))
        if mv['simObserved']:
            r['sim_checked'] += 1
            if max(mv['simObserved']) > eng_max + 1: r['sim_above_max'] += 1
print(f"== G2 [{label}] poke-engine max-roll damage vs @smogon/calc max roll (calc agreed with the simulator on 99.3% of hits in G1) ==")
for k, r in res.items():
    ok = r['cases'] - r['build_fail'] - r['calc_fail']
    print(f"  {k:9s} cases {r['cases']:4d} | state/calc failed {r['build_fail']+r['calc_fail']:3d} | within 1 HP {r['exact']:4d} ({100*r['exact']/max(1,ok):.1f}%) | within 2% {r['within2pct']:3d} | off by more {r['off']:3d} ({100*r['off']/max(1,ok):.1f}%) | simulator hit exceeded engine max in {r['sim_above_max']}/{r['sim_checked']}")
if fails: print("  failures:", dict(fails.most_common(5)))
cause = collections.Counter()
for b in bad:
    ratio = b[2] / b[3] if b[3] else float('inf')
    cause['engine higher' if ratio > 1 else 'engine lower'] += 1
print("  direction of larger disagreements:", dict(cause))
for b in bad[:14]: print(f"   [{b[0]}] {b[1]}: engine max {b[2]} vs calc max {b[3]} (sim saw {b[4]})")
# search speed on real positions
t = time.time(); its = 0; n = 0
for lab, st in states[:12]:
    r = monte_carlo_tree_search(st, duration_ms=250, threads=1); its += r.total_visits; n += 1
print(f"  MCTS throughput: {its/(0.25*n):,.0f} iterations/s single thread (mean of {n} positions, 250 ms each)")
