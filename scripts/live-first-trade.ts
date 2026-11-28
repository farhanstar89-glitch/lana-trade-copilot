// First REAL testnet trade: wrap HSK -> WHSK, then swap WHSK -> USDT on the
// HSKSwap testnet USDT/WHSK pool (exactInputSingle, TWAP-based min-out - 1%).
// TESTNET ONLY (chain 133). Reads TESTNET_PRIVATE_KEY from repo .env.
// Never prints the key. Writes results to agent/state/first-trade.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, http, defineChain,
  parseEther, formatEther, formatUnits, type Address, type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAINS, TESTNET } from '../shared/chains.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const EXPLORER = CHAINS.testnet.explorer;

const WETH9_ABI = [
  { name: 'deposit', type: 'function', stateMutability: 'payable', inputs: [], outputs: [] },
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { name: 'allowance', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

const POOL_ABI = [
  { name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [
    { name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'observationIndex', type: 'uint16' }, { name: 'observationCardinality', type: 'uint16' },
    { name: 'observationCardinalityNext', type: 'uint16' }, { name: 'feeProtocol', type: 'uint8' },
    { name: 'unlocked', type: 'bool' }] },
  { name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'token1', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'observe', type: 'function', stateMutability: 'view', inputs: [{ name: 'secondsAgos', type: 'uint32[]' }],
    outputs: [{ name: 'tickCumulatives', type: 'int56[]' }, { name: 'secondsPerLiquidityCumulativeX128s', type: 'uint160[]' }] },
] as const;

const ROUTER_ABI = [
  { name: 'exactInputSingle', type: 'function', stateMutability: 'payable', inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' },
    { name: 'fee', type: 'uint24' }, { name: 'recipient', type: 'address' },
    { name: 'amountIn', type: 'uint256' },
    { name: 'amountOutMinimum', type: 'uint256' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }],
    outputs: [{ name: 'amountOut', type: 'uint256' }] },
] as const;

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path.join(repoRoot, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return env;
}

function priceFromTick(tick: number, dec0: number, dec1: number): number {
  return Math.pow(1.0001, tick) * Math.pow(10, dec0 - dec1);
}

async function main(): Promise<void> {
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

  const chainId = await publicClient.getChainId();
  if (chainId !== 133) throw new Error(`REFUSED: not testnet (chainId=${chainId}) — aborting`);
  console.log(`[trade] wallet ${account.address} on HSK testnet (133)`);

  const hskBefore = await publicClient.getBalance({ address: account.address });
  console.log(`[trade] HSK balance before: ${formatEther(hskBefore)} HSK`);
  if (hskBefore < parseEther('0.05')) throw new Error('Insufficient HSK for wrap+swap+gas — aborting');

  const pool = TESTNET.pools['USDT/WHSK'].address as Address;
  const whsk = TESTNET.tokens.WHSK.address as Address;
  const usdt = TESTNET.tokens.USDT.address as Address;
  const router = TESTNET.router as Address;

  // --- pool price: TWAP 300s if observe() works, else spot ---
  const [slot0, token0, token1] = await Promise.all([
    publicClient.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' }),
    publicClient.readContract({ address: pool, abi: POOL_ABI, functionName: 'token0' }),
    publicClient.readContract({ address: pool, abi: POOL_ABI, functionName: 'token1' }),
  ]);
  if (token0.toLowerCase() !== usdt.toLowerCase() || token1.toLowerCase() !== whsk.toLowerCase()) {
    throw new Error(`Unexpected pool token order: token0=${token0} token1=${token1}`);
  }
  const spotTick = slot0[1];
  let quoteTick = spotTick;
  let quoteSource = 'spot';
  try {
    const [cums] = await publicClient.readContract({
      address: pool, abi: POOL_ABI, functionName: 'observe', args: [[300, 0]],
    });
    quoteTick = Math.round(Number(cums[1] - cums[0]) / 300);
    quoteSource = 'TWAP-300s';
  } catch {
    console.log('[trade] observe() unavailable — falling back to spot for the quote');
  }
  // priceFromTick returns token1 per token0 = WHSK per USDT; invert for USDT per WHSK.
  const usdtPerWhsk = 1 / priceFromTick(quoteTick, 18, 18);
  const usdtPerWhskSpot = 1 / priceFromTick(spotTick, 18, 18);
  console.log(`[trade] USDT/WHSK pool ${pool} | spot ${usdtPerWhskSpot.toFixed(4)} USDT/WHSK | ${quoteSource} ${usdtPerWhsk.toFixed(4)} USDT/WHSK`);

  // --- 1. wrap 0.03 HSK -> WHSK (skip if already holding enough WHSK) ---
  const wrapAmount = parseEther('0.03');
  const swapAmountIn = parseEther('0.02'); // ~$1.08 at ~$54/WHSK (pool quote)
  const whskBefore = (await publicClient.readContract({
    address: whsk, abi: WETH9_ABI, functionName: 'balanceOf', args: [account.address],
  })) as bigint;
  let wrapHash: string | null = null;
  if (whskBefore < swapAmountIn) {
    wrapHash = await walletClient.writeContract({
      address: whsk, abi: WETH9_ABI, functionName: 'deposit', args: [],
      value: wrapAmount, account, chain,
    });
    const wrapReceipt = await publicClient.waitForTransactionReceipt({ hash: wrapHash });
    if (wrapReceipt.status !== 'success') throw new Error(`Wrap reverted: ${wrapHash}`);
    console.log(`[trade] wrap 0.03 HSK -> WHSK confirmed: ${wrapHash} (block ${wrapReceipt.blockNumber}) ${EXPLORER}/tx/${wrapHash}`);
  } else {
    console.log(`[trade] WHSK balance already ${formatEther(whskBefore)} — skipping wrap`);
  }

  const whskBal = (await publicClient.readContract({
    address: whsk, abi: WETH9_ABI, functionName: 'balanceOf', args: [account.address],
  })) as bigint;
  console.log(`[trade] WHSK balance after wrap: ${formatEther(whskBal)} WHSK`);
  if (whskBal < swapAmountIn) throw new Error('WHSK balance too low for the planned swap');

  // --- 2. approve router ---
  const allowance = (await publicClient.readContract({
    address: whsk, abi: WETH9_ABI, functionName: 'allowance', args: [account.address, router],
  })) as bigint;
  let approveHash: string | null = null;
  if (allowance < swapAmountIn) {
    approveHash = await walletClient.writeContract({
      address: whsk, abi: WETH9_ABI, functionName: 'approve',
      args: [router, swapAmountIn], account, chain,
    });
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
    if (approveReceipt.status !== 'success') throw new Error(`Approve reverted: ${approveHash}`);
    console.log(`[trade] approve router ${formatEther(swapAmountIn)} WHSK confirmed: ${approveHash} ${EXPLORER}/tx/${approveHash}`);
  } else {
    console.log('[trade] router allowance already sufficient — no approve needed');
  }

  // --- 3. swap 0.02 WHSK -> USDT, min-out = TWAP quote - 1% slippage ---
  const expectedOut = 0.02 * usdtPerWhsk; // USDT (18 decimals)
  const minOut = (expectedOut * 99) / 100;
  const amountOutMinimum = BigInt(Math.floor(minOut * 1e18));
  console.log(`[trade] swap plan: 0.02 WHSK -> expect ~${expectedOut.toFixed(4)} USDT, min ${formatUnits(amountOutMinimum, 18)} USDT (1% slippage, ${quoteSource} quote)`);
  const swapHash = await walletClient.writeContract({
    address: router, abi: ROUTER_ABI, functionName: 'exactInputSingle',
    args: [{ tokenIn: whsk, tokenOut: usdt, fee: 3000, recipient: account.address, amountIn: swapAmountIn, amountOutMinimum, sqrtPriceLimitX96: 0n }],
    account, chain,
  });
  const swapReceipt = await publicClient.waitForTransactionReceipt({ hash: swapHash });
  if (swapReceipt.status !== 'success') throw new Error(`Swap reverted: ${swapHash}`);
  console.log(`[trade] SWAP CONFIRMED: ${swapHash} (block ${swapReceipt.blockNumber}, gas used ${swapReceipt.gasUsed}) ${EXPLORER}/tx/${swapHash}`);

  const usdtBal = (await publicClient.readContract({
    address: usdt, abi: WETH9_ABI, functionName: 'balanceOf', args: [account.address],
  })) as bigint;
  const whskAfter = (await publicClient.readContract({
    address: whsk, abi: WETH9_ABI, functionName: 'balanceOf', args: [account.address],
  })) as bigint;
  const hskAfter = await publicClient.getBalance({ address: account.address });
  console.log(`[trade] balances after: HSK ${formatEther(hskAfter)} | WHSK ${formatEther(whskAfter)} | USDT ${formatUnits(usdtBal, 18)} (18 decimals)`);
  console.log(`[trade] gas spent total: ${formatEther(hskBefore - hskAfter - (wrapHash ? wrapAmount : 0n))} HSK (wrap excluded)`);

  const result = {
    at: new Date().toISOString(),
    wallet: account.address,
    pool, router,
    quoteSource, quoteUsdtPerWhsk: usdtPerWhsk, spotUsdtPerWhsk: usdtPerWhskSpot,
    wrap: wrapHash ? { amountHsk: '0.03', txHash: wrapHash, explorer: `${EXPLORER}/tx/${wrapHash}` } : { skipped: true, reason: 'WHSK balance already sufficient' },
    approve: approveHash ? { txHash: approveHash, explorer: `${EXPLORER}/tx/${approveHash}` } : null,
    swap: {
      amountInWhsk: '0.02', expectedOutUsdt: expectedOut, minOutUsdt: minOut,
      amountOutMinimum: amountOutMinimum.toString(),
      txHash: swapHash, explorer: `${EXPLORER}/tx/${swapHash}`,
      blockNumber: swapReceipt.blockNumber.toString(),
      actualUsdtReceived: formatUnits(usdtBal, 18),
    },
    balancesAfter: { hsk: formatEther(hskAfter), whsk: formatEther(whskAfter), usdt: formatUnits(usdtBal, 18) },
  };
  mkdirSync(path.join(repoRoot, 'agent', 'state'), { recursive: true });
  writeFileSync(path.join(repoRoot, 'agent', 'state', 'first-trade.json'), JSON.stringify(result, null, 2));
  console.log('[trade] results written to agent/state/first-trade.json');
}

main().catch((e) => {
  console.error('[trade] FATAL:', e);
  process.exit(1);
});
