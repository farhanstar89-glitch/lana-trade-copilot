// LIVE mode entry: real testnet swaps (chain 133 only).
// Hard requirements — refuses to start unless ALL hold:
//   1. LIVE_TRADING=1 in the environment
//   2. agent/state/paper-verified.json exists (paper.ts wrote it after a full
//      paper trade cycle)
//   3. TESTNET_PRIVATE_KEY present in .env
//   4. Wallet holds testnet HSK for gas (checked at startup; exits if 0)
// Mainnet execution is refused by design — this entry point is testnet-only.
//
// Usage:
//   LIVE_TRADING=1 npm run agent:live
import { createPublicClient, http, formatEther } from 'viem';
import { runLoop } from './loop.js';
import { loadEnv } from './util.js';
import { paperVerified, liveContext } from './execution/swap.js';
import { hskTestnet } from './chain/pool.js';

loadEnv();

async function main() {
  if (process.env.LIVE_TRADING !== '1') {
    console.error('[live] REFUSED: set LIVE_TRADING=1 to enable live mode. Paper mode is the default.');
    process.exit(1);
  }
  const pv = paperVerified();
  if (!pv.verified) {
    console.error('[live] REFUSED: no paper verification marker (agent/state/paper-verified.json). Run `npm run agent:paper` until a paper trade cycle completes first.');
    process.exit(1);
  }
  console.log(`[live] Paper verification found (at ${pv.at}, ${pv.cycles} cycle(s)).`);
  const live = liveContext();
  const client = createPublicClient({ chain: hskTestnet, transport: http('https://testnet.hsk.xyz') });
  const balance = await client.getBalance({ address: live.address });
  console.log(`[live] Wallet ${live.address} testnet HSK balance: ${formatEther(balance)} HSK`);
  if (balance === 0n) {
    console.error('[live] REFUSED: wallet is UNFUNDED (0 HSK). Fund it via the testnet faucet https://faucet.hsk.xyz/ first.');
    process.exit(1);
  }
  const loopSeconds = Number(process.env.LOOP_SECONDS ?? 30);
  const maxIterations = Number(process.env.AGENT_ITERATIONS ?? 0);
  await runLoop({ mode: 'live', loopSeconds, maxIterations, verifyCycle: false, live, walletAddress: live.address });
}

main().catch((e) => {
  console.error('[live] FATAL:', e);
  process.exit(1);
});
