// The agents module of the match runner tests (id 'match-runner-test' in bench/suites/shared/agents-modules.ts).
// 'steady' plays as random; 'faulty' plays as random but answers an unlisted action at its third decision in
// every game whose own seed is divisible by 3. It keeps nothing across games, so a record depends on the
// game's seeds alone. The tests use the same function in-process to make the reference records.
import { random } from '@battlelens/agents';
import type { PlayerAgent } from '@battlelens/core';
import type { AgentContext } from '../../suites/shared/match-worker.js';

export function createAgent(id: string, context: AgentContext): PlayerAgent {
  const settings = context.settings;
  if (settings.dieOnCreate) process.exit(3);
  return {
    kind: 'player',
    info: { id, version: '1', settings: {}, datasets: [] },
    start(game) {
      if (settings.throwOnStart) throw new Error('start failed');
      const decide = random.start(game);
      let calls = 0;
      const bad = id === 'faulty' && game.seed % 3 === 0;
      return (observation) => {
        calls += 1;
        if (bad && calls === 3) return { kind: 'move', slot: 9 } as never;
        return decide(observation);
      };
    },
  };
}
