# 0046. Reporting run 1

Date: 2026-12-10. Status: accepted.

## Context

Test 20 of the Stage 2 specification (section 7) asks for the ladder to be run on the reporting seeds at the numbers of
6.12, from a clean tree, and for a decision to record every line, the time it took, `K` and the comparisons. Section
5, point 3, sets one hard floor: `look-ahead` beats `moves-first` on the reporting seeds in a match with at most 5% of
its pairs incomplete. This is the record of the first reporting run. It also records the baseline run of test 19 made
for the stage's close-out.

## Decision

### The run

1. **Run 1.** The owner started it in their own terminal on 2026-12-10, from a clean tree at
   `121060d94806a137334702954eaf62f07f547993` (both manifests say `"dirty": false`):

   ```
   npm run bench:ladder -- --seeds reporting --results-dir <a folder outside the repository>
   ```

   It wrote `player/20261210T070304Z-ladder-reporting/` and `oracle/20261210T070304Z-ladder-reporting/`. No result
   folder is committed. The run was started before the continuous-integration run and the full tier of that commit
   had finished; both finished green afterwards, so the run stands.
2. **Its settings**, from the manifests: the reporting seeds; `K` = 8 (decision 0043) without the 25% margin, as the
   owner ruled (decision 0045, item 4); the score `hp-and-fainted` and the rule `half-and-half` (decision 0044); the
   set table `sets-gen9randombattle-3e1a4678a1ba8a7d`; the salt `efefd906a441b5f2d6f8d36f0514934b`; Node 22.20.0 on
   Windows. The interval is the percentile bootstrap of Stage 1 (10,000 resamples, seed 20261205).
3. **The pairs** match 6.12 and decision 0045, item 1: 1,000 pairs in each of the five matches of `max-damage` and
   `belief-max-damage`, and 200 in each of the six matches of `look-ahead` and `oracle-look-ahead`. Every pair of
   every match is complete.
4. **The time.** The manifests' `createdAt`, set when the run started, is 07:03:06 UTC, and the summaries were written
   at 15:23:41 UTC: **8 hours 21 minutes** for the eleven matches, in one process. Decision 0044 estimated 10.6 hours
   for the whole run (10.1 for the six look-ahead matches).

### Every line

5. As printed, leaving out the two `results (player|oracle): <folder>` lines, which name a folder on the machine,
   and the eleven `[i/n]` progress lines on standard error, which repeat the match lines:

   ```
   max-damage vs moves-first: mean pair score 0.8475, 95% interval [0.8315, 0.8630], pairs played 1000, complete 1000, incomplete 0, compromised games none
   max-damage vs oracle-max-damage: mean pair score 0.4795, 95% interval [0.4690, 0.4895], pairs played 1000, complete 1000, incomplete 0, compromised games none
   belief-max-damage vs max-damage: mean pair score 0.5195, 95% interval [0.5095, 0.5300], pairs played 1000, complete 1000, incomplete 0, compromised games none
   belief-max-damage vs moves-first: mean pair score 0.8650, 95% interval [0.8500, 0.8795], pairs played 1000, complete 1000, incomplete 0, compromised games none
   belief-max-damage vs oracle-max-damage: mean pair score 0.4985, 95% interval [0.4950, 0.5020], pairs played 1000, complete 1000, incomplete 0, compromised games none
   look-ahead vs belief-max-damage: mean pair score 0.7525, 95% interval [0.7150, 0.7900], pairs played 200, complete 200, incomplete 0, compromised games none
   look-ahead vs moves-first: mean pair score 0.8875, 95% interval [0.8550, 0.9175], pairs played 200, complete 200, incomplete 0, compromised games none
   look-ahead vs oracle-max-damage: mean pair score 0.7475, 95% interval [0.7100, 0.7850], pairs played 200, complete 200, incomplete 0, compromised games none
   oracle-look-ahead vs belief-max-damage: mean pair score 0.7775, 95% interval [0.7350, 0.8175], pairs played 200, complete 200, incomplete 0, compromised games none
   oracle-look-ahead vs moves-first: mean pair score 0.9000, 95% interval [0.8700, 0.9300], pairs played 200, complete 200, incomplete 0, compromised games none
   oracle-look-ahead vs oracle-max-damage: mean pair score 0.7675, 95% interval [0.7250, 0.8075], pairs played 200, complete 200, incomplete 0, compromised games none
   rung max-damage vs moves-first: mean 0.8475, 95% interval [0.8315, 0.8630], beats: yes
   rung belief-max-damage vs max-damage: mean 0.5195, 95% interval [0.5095, 0.5300], beats: yes
   rung look-ahead vs belief-max-damage: mean 0.7525, 95% interval [0.7150, 0.7900], beats: yes
   hard floor look-ahead vs moves-first: mean 0.8875, 95% interval [0.8550, 0.9175], met: yes
   against the oracle max-damage vs oracle-max-damage: mean 0.4795, 95% interval [0.4690, 0.4895], beats: no
   against the oracle belief-max-damage vs oracle-max-damage: mean 0.4985, 95% interval [0.4950, 0.5020], beats: no
   against the oracle look-ahead vs oracle-max-damage: mean 0.7475, 95% interval [0.7100, 0.7850], beats: yes
   beside the oracle look-ahead vs belief-max-damage: mean 0.7525, 95% interval [0.7150, 0.7900], beats: yes
   beside the oracle oracle-look-ahead vs belief-max-damage: mean 0.7775, 95% interval [0.7350, 0.8175], beats: yes
   beside the oracle look-ahead vs moves-first: mean 0.8875, 95% interval [0.8550, 0.9175], beats: yes
   beside the oracle oracle-look-ahead vs moves-first: mean 0.9000, 95% interval [0.8700, 0.9300], beats: yes
   beside the oracle look-ahead vs oracle-max-damage: mean 0.7475, 95% interval [0.7100, 0.7850], beats: yes
   beside the oracle oracle-look-ahead vs oracle-max-damage: mean 0.7675, 95% interval [0.7250, 0.8075], beats: yes
   ```

6. **The pair scores**, from the summaries (a pair scores 0, 0.5 or 1; no pair scored 0.25 or 0.75):

   | Match | 0 | 0.5 | 1 |
   | --- | ---: | ---: | ---: |
   | `max-damage` vs `moves-first` | 20 | 265 | 715 |
   | `max-damage` vs `oracle-max-damage` | 75 | 891 | 34 |
   | `belief-max-damage` vs `max-damage` | 35 | 891 | 74 |
   | `belief-max-damage` vs `moves-first` | 17 | 236 | 747 |
   | `belief-max-damage` vs `oracle-max-damage` | 8 | 987 | 5 |
   | `look-ahead` vs `belief-max-damage` | 6 | 87 | 107 |
   | `look-ahead` vs `moves-first` | 3 | 39 | 158 |
   | `look-ahead` vs `oracle-max-damage` | 6 | 89 | 105 |
   | `oracle-look-ahead` vs `belief-max-damage` | 12 | 65 | 123 |
   | `oracle-look-ahead` vs `moves-first` | 2 | 36 | 162 |
   | `oracle-look-ahead` vs `oracle-max-damage` | 12 | 69 | 119 |

7. **Compromised games: none**, in every match (agent 0, opponent 0, arena 0), so there is nothing to give by reason or
   by detail. `stream-rewritten` did not occur in the look-ahead matches (specification, section 8).

### The comparisons

8. **The rungs.** Each rung beats the rung below: `max-damage` against `moves-first` (0.8475), `belief-max-damage`
   against `max-damage` (0.5195, interval 0.5095 to 0.5300) and `look-ahead` against `belief-max-damage` (0.7525).
   There is no finding under section 5, point 3. Rung 2's margin over rung 1 is small, as section 11 foresaw, and its
   whole interval is still above 0.5.
9. **The hard floor is met.** `look-ahead` against `moves-first` is reportable (200 of 200 pairs complete, none
   compromised) and its whole interval, 0.8550 to 0.9175, is above 0.5.
10. **The gauge** (not a gate). Against `oracle-max-damage`, neither `max-damage` (0.4795, interval wholly below 0.5) nor
    `belief-max-damage` (0.4985, interval 0.4950 to 0.5020, which contains 0.5) beats it; `look-ahead` does (0.7475).
    Beside `oracle-look-ahead`, `look-ahead` scores a little lower against each opponent: 0.7525 against 0.7775
    (`belief-max-damage`), 0.8875 against 0.9000 (`moves-first`) and 0.7475 against 0.7675 (`oracle-max-damage`). Each
    pair of intervals overlaps; the difference between two separate matches is not tested here, and at 200 pairs it
    may not be resolved (section 11).
11. **What the lines do not say.** They are numbers on the reporting seeds with this salt; the interval covers the
    sampling of these pairs, not another choice of seeds or salt. Rung 3 is a bundle (section 11): its margin over
    rung 2 does not say how much comes from the simulator, from switching, from status moves or from the rule.

### Test 19: the baseline

12. `npm run bench:baseline` at `121060d`, clean tree, 200 pairs, salt `ff4fd86748ce378b08763fa2e8836eae`; its folders
    `player/20261210T065242Z-baseline/` and `oracle/20261210T065242Z-baseline/` are kept outside the repository with
    those of the reporting run:

    ```
    moves-first vs random: mean pair score 0.9425, 95% interval [0.9175, 0.9650], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
    oracle-max-damage vs moves-first: mean pair score 0.8575, 95% interval [0.8250, 0.8900], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
    oracle-max-damage vs random: mean pair score 0.9875, 95% interval [0.9750, 0.9975], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
    ```

    These are not decision 0025's numbers (0.9125, 0.8500, 0.9800). Decision 0025's run came before the salted agent
    seeds of decision 0027; every run since draws a salt, and the unsalted seeding no longer exists, so 0025's lines
    cannot be printed again number for number. The same three matches were played, every pair is complete, no game is
    compromised and each match falls the same way, well above 0.5. **The owner ruled (2026-12-10)** that test 19's
    baseline half is met in this sense: the same three matches, every pair complete, none compromised, the same
    orderings. The specification's text is left as it is. `npm run repro` and the full tier in CI on Windows and Linux are its other halves, and both passed at
    `121060d`.

## Consequences

- No agent is changed because of these numbers (specification, 6.11). If an agent is changed, this run stays as it is
  and the next reporting run is numbered 2, recorded with what changed. A fourth run needs the owner's agreement.
- With this record Stage 2's finish line (section 5, point 3) is reached: every rung exists, passes its tests and has
  its numbers reported.
