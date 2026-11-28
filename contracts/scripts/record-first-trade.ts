// Record the first live trade on the deployed TradeJournal (testnet only).
// Reads agent/state/first-trade.json + contracts/deployments/testnet.json.
// Sends recordSignal -> recordDecision -> recordTrade, then verifies
// entryCount() == 3. Never prints the private key.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, defineChain, parseEther, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAINS, TESTNET } from '../../shared/chains.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const EXPLORER = CHAINS.testnet.explorer;

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path.join(repoRoot, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return env;
}

async function main(): Promise<void> {
  const firstTrade = JSON.parse(readFileSync(path.join(repoRoot, 'agent', 'state', 'first-trade.json'), 'utf8'));
  const deployment = JSON.parse(readFileSync(path.join(repoRoot, 'contracts', 'deployments', 'testnet.json'), 'utf8'));
  const artifact = JSON.parse(readFileSync(path.join(repoRoot, 'contracts', 'out', 'TradeJournal.json'), 'utf8'));

  const env = loadEnv();
  const key = env.TESTNET_PRIVATE_KEY;
  if (!key) throw new Error('TESTNET_PRIVATE_KEY missing in .env');
  const account = privateKeyToAccount((key.startsWith('0x') ? key : '0x' + key) as Hex);
  const chain = defineChain({
    id: CHAINS.testnet.id, name: CHAINS.testnet.name,
    nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
    rpcUrls: { default: { http: [CHAINS.testnet.rpc] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(CHAINS.testnet.rpc) });
  const walletClient = createWalletClient({ account, chain, transport: http(CHAINS.testnet.rpc) });

  const journal = deployment.address as Address;
  const pool = TESTNET.pools['USDT/WHSK'].address as Address;
  const swapTx = firstTrade.swap.txHash as Hex;
  const amountIn = parseEther('0.02'); // WHSK sold
  const amountOut = BigInt(Math.round(parseFloat(firstTrade.swap.actualUsdtReceived) * 1e18)); // USDT received (18 dec)

  const before = (await publicClient.readContract({
    address: journal, abi: artifact.abi, functionName: 'entryCount',
  })) as bigint;
  console.log(`[journal] ${journal} entries before: ${before}`);

  const send = async (label: string, functionName: string, args: unknown[]) => {
    const hash = await walletClient.writeContract({
      address: journal, abi: artifact.abi, functionName, args, account, chain,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
    console.log(`[journal] ${label}: ${hash} (block ${receipt.blockNumber}) ${EXPLORER}/tx/${hash}`);
    return hash;
  };

  // 1 = SELL (Direction enum: BUY=0, SELL=1); Action EXECUTED=0.
  await send('recordSignal', 'recordSignal', [
    pool, 'USDT/WHSK', 1, 5500,
    `Manual first live trade: TWAP-300s ${firstTrade.quoteUsdtPerWhsk.toFixed(4)} USDT/WHSK confirmed live; swap 0.02 WHSK -> USDT within 1% slippage guardrail (mandate min confidence 0.55)`,
  ]);
  await send('recordDecision', 'recordDecision', [
    pool, 'USDT/WHSK', 1, amountIn, 0,
    'Guardrails passed: size 0.02 WHSK (~$1.08) <= max $5, testnet allowlist USDT/WHSK, slippage 1%, cooldown clear',
  ]);
  await send('recordTrade', 'recordTrade', [pool, 'USDT/WHSK', 1, amountIn, amountOut, swapTx]);

  const after = (await publicClient.readContract({
    address: journal, abi: artifact.abi, functionName: 'entryCount',
  })) as bigint;
  console.log(`[journal] entries after: ${after}`);
  if (after !== before + 3n) throw new Error(`Expected ${before + 3n} entries, got ${after}`);
  const entry = await publicClient.readContract({
    address: journal, abi: artifact.abi, functionName: 'getEntry', args: [after - 1n],
  });
  console.log(`[journal] last entry (trade): pair=${(entry as any).pair} amountIn=${(entry as any).amountIn} amountOut=${(entry as any).amountOut} txRef=${(entry as any).txRef}`);
}

main().catch((e) => { console.error('[journal] FATAL:', e); process.exit(1); });
