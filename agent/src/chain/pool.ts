// Pool reader — viem client + slot0 / observe() TWAP for HSKSwap (Uniswap v3 fork).
// Source of truth for every address: ../../../shared/chains.ts (all verified on-chain).
import { createPublicClient, http, defineChain, type Address } from 'viem';
import { CHAINS, TESTNET, MAINNET } from '../../../shared/chains';

export const hskTestnet = defineChain({
  id: CHAINS.testnet.id,
  name: CHAINS.testnet.name,
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [CHAINS.testnet.rpc] } },
});

export const hskMainnet = defineChain({
  id: CHAINS.mainnet.id,
  name: CHAINS.mainnet.name,
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [CHAINS.mainnet.rpc] } },
});

export const testnetClient = createPublicClient({ chain: hskTestnet, transport: http(CHAINS.testnet.rpc) });
export const mainnetClient = createPublicClient({ chain: hskMainnet, transport: http(CHAINS.mainnet.rpc) });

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

export interface TokenInfo { symbol: string; address: Address; decimals: number }
export interface PoolSnapshot {
  pair: string;
  chain: 'testnet' | 'mainnet';
  address: Address;
  fee: number; // e.g. 3000 = 0.30%
  token0: TokenInfo;
  token1: TokenInfo;
  tick: number;
  sqrtPriceX96: bigint;
  observationCardinality: number;
  /** Human price: token1 per 1 token0 (e.g. WHSK per USDT). */
  priceToken1PerToken0: number;
  /** Human price: token0 per 1 token1 (e.g. USDT per WHSK). */
  priceToken0PerToken1: number;
  twap5Tick: number | null; // 5-min TWAP tick (or null if unavailable)
  twap30Tick: number | null; // 30-min TWAP tick (or null if unavailable)
  twap5Price: number | null; // token1 per token0 at 5-min TWAP
  twap30Price: number | null;
  twapDegraded: boolean; // true when TWAP fell back to spot / short window
  twapNote: string;
  fetchedAt: string;
}

const TOKEN_MAP: Record<string, TokenInfo> = {};
// NOTE: do NOT spread { ...TESTNET.tokens, ...MAINNET.tokens } — USDT and WHSK
// exist on both chains with DIFFERENT addresses, and spreading by symbol
// would drop the testnet entries. Key by address instead.
for (const tokenSet of [TESTNET.tokens, MAINNET.tokens]) {
  for (const [sym, t] of Object.entries(tokenSet)) {
    TOKEN_MAP[t.address.toLowerCase()] = { symbol: sym, address: t.address as Address, decimals: t.decimals };
  }
}

function tokenInfo(address: Address): TokenInfo {
  return TOKEN_MAP[address.toLowerCase()] ?? { symbol: address.slice(0, 8), address, decimals: 18 };
}

/** Price of token1 per token0 in human units, from a tick. */
export function priceFromTick(tick: number, dec0: number, dec1: number): number {
  return Math.pow(1.0001, tick) * Math.pow(10, dec0 - dec1);
}

/** Decode sqrtPriceX96 to the same human price (cross-check for spot). */
export function priceFromSqrt(sqrtPriceX96: bigint, dec0: number, dec1: number): number {
  const ratio = Number(sqrtPriceX96) / 2 ** 96; // NOT exact for huge values, display-grade only
  return ratio * ratio * Math.pow(10, dec0 - dec1);
}

async function observeTwaps(
  client: ReturnType<typeof createPublicClient>,
  address: Address,
  cardinality: number,
): Promise<{ twap5: number | null; twap30: number | null; degraded: boolean; note: string }> {
  // Try full windows first: 30-min and 5-min TWAP in one call.
  const attempts: { agos: number[]; label: string }[] = [
    { agos: [1800, 300, 0], label: '30m+5m' },
    { agos: [300, 0], label: '5m only' },
  ];
  for (const { agos, label } of attempts) {
    try {
      const [cums] = await (client as any).readContract({
        address, abi: POOL_ABI, functionName: 'observe', args: [agos],
      });
      if (agos.length === 3) {
        const twap30 = Number(cums[1] - cums[0]) / 1500;
        const twap5 = Number(cums[2] - cums[1]) / 300;
        return { twap5, twap30, degraded: false, note: `TWAP ${label} ok` };
      }
      const twap5 = Number(cums[1] - cums[0]) / 300;
      return { twap5, twap30: null, degraded: true, note: `TWAP ${label} ok; 30m window unavailable (cardinality ${cardinality})` };
    } catch {
      // fall through to next attempt
    }
  }
  return { twap5: null, twap30: null, degraded: true, note: `observe() failed for all windows (cardinality ${cardinality}) — using spot only` };
}

async function readPool(
  client: ReturnType<typeof createPublicClient>,
  chain: 'testnet' | 'mainnet',
  pair: string,
  address: Address,
  fee: number,
): Promise<PoolSnapshot> {
  const [slot0, token0Addr, token1Addr] = await Promise.all([
    (client as any).readContract({ address, abi: POOL_ABI, functionName: 'slot0' }),
    (client as any).readContract({ address, abi: POOL_ABI, functionName: 'token0' }) as Promise<Address>,
    (client as any).readContract({ address, abi: POOL_ABI, functionName: 'token1' }) as Promise<Address>,
  ]);
  const token0 = tokenInfo(token0Addr);
  const token1 = tokenInfo(token1Addr);
  const tick = Number(slot0[1]);
  const cardinality = Number(slot0[3]);
  const price = priceFromTick(tick, token0.decimals, token1.decimals);
  const tw = await observeTwaps(client, address, cardinality);
  // Cardinality < 2 means observe() can only return the single stored
  // observation, so the "TWAP" is just the spot tick — mark it degraded.
  const degraded = tw.degraded || cardinality < 2;
  const note = cardinality < 2
    ? `${tw.note}; observation cardinality ${cardinality} — TWAP equals spot (single observation)`
    : tw.note;
  return {
    pair, chain, address, fee, token0, token1, tick,
    sqrtPriceX96: slot0[0] as bigint,
    observationCardinality: cardinality,
    priceToken1PerToken0: price,
    priceToken0PerToken1: price === 0 ? 0 : 1 / price,
    twap5Tick: tw.twap5,
    twap30Tick: tw.twap30,
    twap5Price: tw.twap5 === null ? null : priceFromTick(tw.twap5, token0.decimals, token1.decimals),
    twap30Price: tw.twap30 === null ? null : priceFromTick(tw.twap30, token0.decimals, token1.decimals),
    twapDegraded: degraded,
    twapNote: note,
    fetchedAt: new Date().toISOString(),
  };
}

/** All testnet pools (tradeable universe) + mainnet pools (read-only reference). */
export async function readAllPools(): Promise<{ testnet: PoolSnapshot[]; mainnet: PoolSnapshot[] }> {
  const testnet = await Promise.all(
    Object.entries(TESTNET.pools).map(([pair, p]) =>
      readPool(testnetClient as any, 'testnet', pair, p.address as Address, p.fee)
        .catch((e) => { throw new Error(`testnet ${pair}: ${String((e as Error).message).slice(0, 160)}`); }),
    ),
  );
  const mainnet = await Promise.all(
    Object.entries(MAINNET.pools).map(([pair, p]) =>
      readPool(mainnetClient as any, 'mainnet', pair, p.address as Address, p.fee)
        .catch((e) => ({ pair, chain: 'mainnet' as const, address: p.address as Address, fee: p.fee, error: String((e as Error).message).slice(0, 160) })),
    ),
  );
  // Mainnet read failures must not kill the loop — filter to successes, keep error note.
  const mainnetOk = mainnet.filter((s): s is PoolSnapshot => !('error' in s));
  for (const s of mainnet.filter((s) => 'error' in s)) {
    console.log(`[pool] mainnet ${(s as any).pair} read FAILED: ${(s as any).error}`);
  }
  return { testnet, mainnet: mainnetOk };
}
