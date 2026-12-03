# BattleLens feasibility experiments

Scripts and captured output behind section 2 of the evaluation report.
Run on 26 November 2026 on a 2-vCPU 2.1 GHz Xeon, Node 22.

## Setup

    npm init -y
    npm install pokemon-showdown @smogon/calc @pkmn/client @pkmn/protocol @pkmn/dex @pkmn/data

Versions used: pokemon-showdown 0.11.11, @smogon/calc 0.12.0, @pkmn/client 0.7.4.

## Files

| Script | Output | What it checks |
| --- | --- | --- |
| e1_mechanics.js | e1.log | National Dex AG format, custom rules, validator mutation, Mega + Z-Move + Tera in one battle |
| e2_state.js | e2.log | Serialize and clone, RNG re-seeding, state injection, legal actions, throughput |
| e2_shared_object_trap.js | e2_trap.log | Reusing one parsed JSON object across clones corrupts the simulator |
| e3_exampleA.js | e3.log | Example A: damage and speed numbers, two-turn simulated payoff table |
| e4_calc.js | e4a.log | @smogon/calc on Mega, Z-Move and Tera cases |
| e4_protocol_view.js | e4b.log | Player view versus spectator view; state tracking with @pkmn/client |
| teams.js | | Stand-in four-Pokemon teams. Not real tournament teams. |

## poke-engine benchmark

    git clone https://github.com/pmariglia/poke-engine && cd poke-engine
    cargo build --release --features terastallization --no-default-features
    ./target/release/benchmark --file-name gen9randombattle.txt -i 100000

Result here: 101 states x 100,000 MCTS iterations in 33.25 s on one thread.

## Caveats

All sets and spreads are guesses made to resemble the examples in the brief.
Timings are from a slow shared machine and will be faster on a desktop.
