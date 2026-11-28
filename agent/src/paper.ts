// PAPER mode entry: full loop, simulated execution only — no signing, no
// broadcast. Writes agent/state/paper-verified.json after the first complete
// paper trade cycle (required before live mode can start).
//
// Usage:
//   npm run agent:paper                       (loop every 30s, forever)
//   LOOP_SECONDS=10 AGENT_ITERATIONS=4 npm run agent:paper
//   VERIFY_CYCLE=1 npm run agent:paper       (force one labelled demo cycle
//                                              if no natural signal fires)
import { runLoop } from './loop.js';
import { loadEnv } from './util.js';

loadEnv();

async function main() {
  const loopSeconds = Number(process.env.LOOP_SECONDS ?? 30);
  const maxIterations = Number(process.env.AGENT_ITERATIONS ?? 0);
  const verifyCycle = process.env.VERIFY_CYCLE === '1';
  await runLoop({ mode: 'paper', loopSeconds, maxIterations, verifyCycle });
}

main().catch((e) => {
  console.error('[paper] FATAL:', e);
  process.exit(1);
});
