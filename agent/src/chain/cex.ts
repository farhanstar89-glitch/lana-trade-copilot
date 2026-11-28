// CEX reference prices via CoinGecko public API (free, no key).
// Verified 28 Nov 2026: HSK CoinGecko id is "hashkey-ecopoints" (NOT
// "hashkey-platform-token" — that id does not exist). ETH $1659.68, BTC $59906,
// HSK $0.080256 at probe time. Binance is geo-blocked (451) from this sandbox
// and is NOT used. Never throws — on failure returns the last cached value.
export interface CexPrices {
  ethUsd: number | null;
  btcUsd: number | null;
  hskUsd: number | null;
  fetchedAt: string | null;
  stale: boolean; // true when serving cache older than 30s or after a failure
  error?: string;
}

const URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=ethereum,bitcoin,hashkey-ecopoints&vs_currencies=usd';
const CACHE_MS = 30_000;

let cache: CexPrices = { ethUsd: null, btcUsd: null, hskUsd: null, fetchedAt: null, stale: true };
let lastFetchMs = 0;
let inFlight: Promise<CexPrices> | null = null;

export async function getCexPrices(): Promise<CexPrices> {
  const now = Date.now();
  if (now - lastFetchMs < CACHE_MS && cache.fetchedAt) return { ...cache, stale: false };
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const res = await fetch(URL, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
      const j = (await res.json()) as Record<string, { usd?: number }>;
      cache = {
        ethUsd: j.ethereum?.usd ?? null,
        btcUsd: j.bitcoin?.usd ?? null,
        hskUsd: j['hashkey-ecopoints']?.usd ?? null,
        fetchedAt: new Date().toISOString(),
        stale: false,
      };
      lastFetchMs = Date.now();
    } catch (e) {
      cache = { ...cache, stale: true, error: String((e as Error).message).slice(0, 120) };
    } finally {
      inFlight = null;
    }
    return { ...cache };
  })();
  return inFlight;
}

/** CEX USD reference for a pool's token1 (the asset being bought/sold), if mapped. */
export function cexRefFor(pair: string, cex: CexPrices): { symbol: string; usd: number } | null {
  // Mainnet pairs map cleanly. Testnet WHSK is a MOCK token — its pool price is
  // NOT pegged to real HSK, so no CEX spread signal is derived from it (see engine).
  if (pair === 'USDT/WETH') return cex.ethUsd ? { symbol: 'ETH', usd: cex.ethUsd } : null;
  if (pair === 'USDT/WBTC') return cex.btcUsd ? { symbol: 'BTC', usd: cex.btcUsd } : null;
  return null;
}
