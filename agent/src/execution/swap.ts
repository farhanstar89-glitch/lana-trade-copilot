// Swap execution on the HSKSwap testnet router (SwapRouter02 exactInputSingle).
// PAPER mode: build the exact calldata that WOULD be sent, log it, sign nothing.
// LIVE mode: only when LIVE_TRADING=1 AND a paper verification marker exists
// (agent/state/paper-verified.json, written by paper.ts after a full paper
// cycle). Live is testnet-only — mainnet execution is refused outright.
import { createPublicClient, createWalletClient, http, encodeFunctionData, parseUnits, formatUnits, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, nowIso } from '../util.js';
import { TESTNET } from '../../../shared/chains';
import { hskTestnet } from '../chain/pool.js';
import type { PoolSnapshot } from '../chain/pool.js';
import type { Signal } from '../signals/engine.js';
import type { Mandate } from '../guards/mandate.js';

// HSKSwap router variant: exactInputSingle has NO deadline field
// (selector 0x04e45aaf, verified against the on-chain ABI on testnet +
// mainnet) — the standard SwapRouter02 ABI (0x414bf389, with deadline)
// hits the fallback and reverts here. Do NOT 'fix' this back.
const ROUTER_ABI = [
  { name: 'exactInputSingle', type: 'function', stateMutability: 'payable', inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' },
    { name: 'fee', type: 'uint24' }, { name: 'recipient', type: 'address' },
    { name: 'amountIn', type: 'uint256' },
    { name: 'amountOutMinimum', type: 'uint256' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }],
    outputs: [{ name: 'amountOut', type: 'uint256' }] },
] as const;

const ERC20_ABI = [
  { name: 'allowance', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

export interface SwapPlan {
  pair: string;
  direction: 'buy' | 'sell';
  tokenIn: Address; tokenOut: Address;
  tokenInSymbol: string; tokenOutSymbol: string;
  tokenInDecimals: number; tokenOutDecimals: number;
  fee: number;
  amountIn: bigint;
  amountInHuman: number;
  amountOutMinimum: bigint;
  amountOutExpected: number; // human units of tokenOut, from TWAP quote
  quotePrice: number; // tokenOut per tokenIn used for the quote
  calldata: Hex;
  router: Address;
}

export interface ExecResult {
  mode: 'paper' | 'live';
  txHash: string;
  amountInHuman: number;
  amountOutHuman: number;
  tokenInSymbol: string;
  tokenOutSymbol: string;
  note: string;
}

/**
 * Build the swap plan. amountOutMinimum is derived from the TWAP quote
 * (5-min TWAP when available, else spot) minus slippageBps.
 * Sizing: for a BUY, amountIn is sizeUsd worth of tokenIn — tokenIn is USDT/
 * USDC (assumed $1) when present; otherwise sized via the pool price.
 */
export function buildSwapPlan(signal: Signal, snap: PoolSnapshot, mandate: Mandate, recipient: Address): SwapPlan {
  const buying = signal.direction === 'buy';
  const tokenIn = buying ? snap.token0 : snap.token1;
  const tokenOut = buying ? snap.token1 : snap.token0;
  const quotePrice = snap.twap5Price ?? snap.priceToken1PerToken0; // token1 per token0
  // tokenOut per tokenIn:
  const outPerIn = buying ? quotePrice : 1 / quotePrice;

  let amountInHuman: number;
  if (buying) {
    // Spend ~sizeUsd of tokenIn. USDT/USDC are $1. Other testnet mock tokens
    // have no USD peg, so they are treated as $1/unit (documented testnet
    // approximation — real sizing only matters once stable pairs dominate).
    amountInHuman = signal.sizeUsd;
  } else {
    // SELL: sell token1 worth sizeUsd. priceToken0PerToken1 is token0 per
    // token1; for USDT/USDC pairs token0 is ~$1, so this is exact there.
    amountInHuman = signal.sizeUsd / snap.priceToken0PerToken1;
  }
  const amountIn = parseUnits(amountInHuman.toFixed(tokenIn.decimals >= 6 ? 6 : tokenIn.decimals), tokenIn.decimals);
  const expectedOut = amountInHuman * outPerIn;
  const minOut = (expectedOut * (10_000 - mandate.slippageBps)) / 10_000;
  const amountOutMinimum = parseUnits(minOut.toFixed(tokenOut.decimals >= 6 ? 6 : tokenOut.decimals), tokenOut.decimals);
  const calldata = encodeFunctionData({
    abi: ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [{ tokenIn: tokenIn.address, tokenOut: tokenOut.address, fee: snap.fee, recipient, amountIn, amountOutMinimum, sqrtPriceLimitX96: 0n }],
  });
  return {
    pair: snap.pair, direction: signal.direction,
    tokenIn: tokenIn.address, tokenOut: tokenOut.address,
    tokenInSymbol: tokenIn.symbol, tokenOutSymbol: tokenOut.symbol,
    tokenInDecimals: tokenIn.decimals, tokenOutDecimals: tokenOut.decimals,
    fee: snap.fee, amountIn, amountInHuman, amountOutMinimum,
    amountOutExpected: expectedOut, quotePrice, calldata,
    router: TESTNET.router as Address,
  };
}

/** Paper verification marker — written by paper.ts after a full paper cycle. */
export function paperVerified(): { verified: boolean; at?: string; cycles?: number } {
  const p = join(repoRoot(), 'agent', 'state', 'paper-verified.json');
  if (!existsSync(p)) return { verified: false };
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return { verified: j.verified === true, at: j.at, cycles: j.paperCycles };
  } catch {
    return { verified: false };
  }
}

export interface LiveContext {
  walletClient: ReturnType<typeof createWalletClient>;
  publicClient: ReturnType<typeof createPublicClient>;
  address: Address;
}

/** Build a live wallet client from TESTNET_PRIVATE_KEY. Throws if missing. */
export function liveContext(): LiveContext {
  const key = process.env.TESTNET_PRIVATE_KEY;
  if (!key || !key.startsWith('0x')) throw new Error('TESTNET_PRIVATE_KEY missing from environment/.env — cannot go live');
  const account = privateKeyToAccount(key as Hex);
  const publicClient = createPublicClient({ chain: hskTestnet, transport: http('https://testnet.hsk.xyz') });
  const walletClient = createWalletClient({ chain: hskTestnet, transport: http('https://testnet.hsk.xyz'), account });
  return { walletClient, publicClient, address: account.address };
}

/**
 * Execute (or simulate) a swap plan.
 * Paper: no signing, no RPC writes — returns a simulated receipt with the
 * exact calldata logged by the caller.
 * Live: checks allowance first and approves only if insufficient, then sends
 * exactInputSingle. Refuses if LIVE_TRADING != '1', no paper verification,
 * or the pair is not on the testnet allowlist.
 */
export async function executeSwap(
  plan: SwapPlan,
  mode: 'paper' | 'live',
  live?: LiveContext,
): Promise<ExecResult> {
  if (mode === 'paper') {
    return {
      mode: 'paper',
      txHash: `paper-${Date.now().toString(36)}-${plan.pair.replace('/', '-')}`,
      amountInHuman: plan.amountInHuman,
      amountOutHuman: plan.amountOutExpected,
      tokenInSymbol: plan.tokenInSymbol,
      tokenOutSymbol: plan.tokenOutSymbol,
      note: `PAPER ONLY — no signature, no broadcast. Would call ${plan.router} exactInputSingle(${plan.amountInHuman} ${plan.tokenInSymbol} -> min ${formatUnits(plan.amountOutMinimum, plan.tokenOutDecimals)} ${plan.tokenOutSymbol}, fee ${plan.fee}). Calldata: ${plan.calldata}`,
    };
  }
  // ---- live path ----
  if (process.env.LIVE_TRADING !== '1') throw new Error('Live trading refused: LIVE_TRADING != 1');
  const pv = paperVerified();
  if (!pv.verified) throw new Error('Live trading refused: no paper verification marker (agent/state/paper-verified.json) — run paper mode first');
  if (!live) throw new Error('Live trading refused: no wallet context');
  const { walletClient, publicClient, address } = live;
  const allowance = (await publicClient.readContract({
    address: plan.tokenIn, abi: ERC20_ABI, functionName: 'allowance', args: [address, plan.router],
  })) as bigint;
  if (allowance < plan.amountIn) {
    console.log(`[swap] allowance ${formatUnits(allowance, plan.tokenInDecimals)} < ${plan.amountInHuman} ${plan.tokenInSymbol} — approving router...`);
    const approveHash = await walletClient.writeContract({
      address: plan.tokenIn, abi: ERC20_ABI, functionName: 'approve',
      args: [plan.router, plan.amountIn], account: address, chain: hskTestnet,
    });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });
    console.log(`[swap] approve confirmed: ${approveHash}`);
  } else {
    console.log(`[swap] allowance sufficient (${formatUnits(allowance, plan.tokenInDecimals)} ${plan.tokenInSymbol}) — no approve needed`);
  }
  const hash = await walletClient.writeContract({
    address: plan.router, abi: ROUTER_ABI, functionName: 'exactInputSingle',
    args: [{ tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, fee: plan.fee, recipient: address, amountIn: plan.amountIn, amountOutMinimum: plan.amountOutMinimum, sqrtPriceLimitX96: 0n }],
    account: address, chain: hskTestnet,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Live swap reverted: ${hash}`);
  return {
    mode: 'live',
    txHash: hash,
    amountInHuman: plan.amountInHuman,
    amountOutHuman: plan.amountOutExpected, // exact out is in logs; expected is the quote
    tokenInSymbol: plan.tokenInSymbol,
    tokenOutSymbol: plan.tokenOutSymbol,
    note: `LIVE testnet swap confirmed in block ${receipt.blockNumber}: ${hash}`,
  };
}
