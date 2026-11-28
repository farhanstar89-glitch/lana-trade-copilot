// Deterministic signal engine. Three signal families, every signal carries a
// human-readable reason — no signal without a reason.
// Direction semantics: "buy" = buy token1 using token0; "sell" = sell token1
// for token0. Prices are token1-per-token0 unless noted otherwise.
import type { PoolSnapshot } from '../chain/pool.js';
import type { CexPrices } from '../chain/cex.js';
import { cexRefFor } from '../chain/cex.js';

export type SignalSource = 'twap-crossover' | 'cex-spread' | 'momentum' | 'stop-loss-exit';
export interface Signal {
  pair: string;
  direction: 'buy' | 'sell';
  sizeUsd: number;
  confidence: number; // 0..1
  reason: string;
  source: SignalSource;
  /** Reference price used for the quote (token0 per token1, i.e. cost of 1 token1). */
  priceToken0PerToken1: number;
  tokenIn: string;
  tokenOut: string;
}

export interface EngineOpts {
  minConfidence: number; // signals below this are reported but not tradeable
  defaultSizeUsd: number;
  crossoverThreshold: number; // fractional fast-vs-slow TWAP divergence to fire
  momentumThreshold: number; // fractional price change over history window to fire
  spreadThreshold: number; // fractional net-of-fee CEX spread to fire
}

export const DEFAULT_ENGINE_OPTS: EngineOpts = {
  minConfidence: 0.55,
  defaultSizeUsd: 5,
  crossoverThreshold: 0.002, // 0.20%
  momentumThreshold: 0.01, // 1% over the history window
  spreadThreshold: 0.008, // 0.80% net of 0.30% pool fee + ~0.50% slippage est.
};

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/**
 * Evaluate one pool. Returns all candidate signals (possibly empty) plus a
 * one-line human summary for the loop log. History is the in-memory ring of
 * past snapshots for this pair (oldest first); momentum needs >= 2 entries.
 */
export function evaluatePool(
  snap: PoolSnapshot,
  history: PoolSnapshot[],
  cex: CexPrices,
  opts: EngineOpts = DEFAULT_ENGINE_OPTS,
): { signals: Signal[]; summary: string } {
  const signals: Signal[] = [];
  const parts: string[] = [];

  // --- (a) TWAP crossover: fast 5-min TWAP vs slow 30-min TWAP -------------
  if (snap.twap5Price !== null && snap.twap30Price !== null) {
    const div = snap.twap5Price / snap.twap30Price - 1;
    const conf = clamp01(0.5 + Math.abs(div) / 0.02); // 2% divergence -> ~1.0
    if (Math.abs(div) >= opts.crossoverThreshold) {
      const dir = div > 0 ? 'buy' : 'sell';
      signals.push({
        pair: snap.pair,
        direction: dir,
        sizeUsd: opts.defaultSizeUsd,
        confidence: snap.twapDegraded ? conf * 0.5 : conf,
        reason: `TWAP crossover: 5-min TWAP is ${(div * 100).toFixed(2)}% ${div > 0 ? 'above' : 'below'} 30-min TWAP (${snap.twapNote})`,
        source: 'twap-crossover',
        priceToken0PerToken1: snap.priceToken0PerToken1,
        tokenIn: dir === 'buy' ? snap.token0.symbol : snap.token1.symbol,
        tokenOut: dir === 'buy' ? snap.token1.symbol : snap.token0.symbol,
      });
    }
    parts.push(`TWAP5/30 ${(div * 100).toFixed(2)}%`);
  } else if (snap.twap5Price !== null) {
    // Only a 5-min TWAP: compare spot vs 5-min TWAP (weaker, half confidence).
    const div = snap.priceToken1PerToken0 / snap.twap5Price - 1;
    const conf = clamp01(0.4 + Math.abs(div) / 0.02) * 0.5;
    if (Math.abs(div) >= opts.crossoverThreshold * 2) {
      const dir = div > 0 ? 'buy' : 'sell';
      signals.push({
        pair: snap.pair,
        direction: dir,
        sizeUsd: opts.defaultSizeUsd,
        confidence: conf,
        reason: `Spot is ${(div * 100).toFixed(2)}% ${div > 0 ? 'above' : 'below'} 5-min TWAP (30-min TWAP unavailable — ${snap.twapNote})`,
        source: 'twap-crossover',
        priceToken0PerToken1: snap.priceToken0PerToken1,
        tokenIn: dir === 'buy' ? snap.token0.symbol : snap.token1.symbol,
        tokenOut: dir === 'buy' ? snap.token1.symbol : snap.token0.symbol,
      });
    }
    parts.push(`spot/TWAP5 ${(div * 100).toFixed(2)}%`);
  } else {
    parts.push('no TWAP (spot only)');
  }

  // --- (b) Spread vs CEX ----------------------------------------------------
  // Only for pairs with a real CEX mapping (mainnet ETH/BTC). Testnet WHSK is
  // a mock token whose pool price is not pegged to real HSK — a spread signal
  // there would fire permanently on a meaningless gap, so it is skipped and
  // the reason is recorded in the summary instead.
  const ref = cexRefFor(snap.pair, cex);
  if (ref && snap.token0.symbol === 'USDT') {
    // Pool price of 1 token1 in USDT vs CEX USD price of the same asset.
    const poolUsd = snap.priceToken0PerToken1;
    const spread = poolUsd / ref.usd - 1; // <0: pool cheap vs CEX
    const netEdge = Math.abs(spread) - 0.003 - 0.005; // minus 0.30% fee + 0.50% slippage
    if (netEdge > opts.spreadThreshold) {
      const dir = spread < 0 ? 'buy' : 'sell';
      signals.push({
        pair: snap.pair,
        direction: dir,
        sizeUsd: opts.defaultSizeUsd,
        confidence: clamp01(0.5 + netEdge / 0.05),
        reason: `CEX spread: pool ${ref.symbol} is ${Math.abs(spread * 100).toFixed(2)}% ${spread < 0 ? 'below' : 'above'} CoinGecko ($${ref.usd}), net of 0.30% fee + ~0.50% slippage leaves ${(netEdge * 100).toFixed(2)}% edge`,
        source: 'cex-spread',
        priceToken0PerToken1: snap.priceToken0PerToken1,
        tokenIn: dir === 'buy' ? snap.token0.symbol : snap.token1.symbol,
        tokenOut: dir === 'buy' ? snap.token1.symbol : snap.token0.symbol,
      });
    }
    parts.push(`CEX spread ${(spread * 100).toFixed(2)}%`);
  } else if (snap.token1.symbol === 'WHSK' && snap.chain === 'testnet') {
    parts.push('CEX spread skipped (testnet WHSK is a mock token, not pegged to real HSK)');
  }

  // --- (c) Momentum: tick/price change over the in-memory history window ----
  if (history.length >= 2) {
    const oldest = history[0];
    const elapsedSec = Math.max(1, (new Date(snap.fetchedAt).getTime() - new Date(oldest.fetchedAt).getTime()) / 1000);
    const change = snap.priceToken1PerToken0 / oldest.priceToken1PerToken0 - 1;
    if (Math.abs(change) >= opts.momentumThreshold) {
      const dir = change > 0 ? 'buy' : 'sell';
      signals.push({
        pair: snap.pair,
        direction: dir,
        sizeUsd: opts.defaultSizeUsd,
        confidence: clamp01(0.5 + Math.abs(change) / 0.05),
        reason: `Momentum: price moved ${(change * 100).toFixed(2)}% over the last ${Math.round(elapsedSec)}s (${history.length} snapshots)`,
        source: 'momentum',
        priceToken0PerToken1: snap.priceToken0PerToken1,
        tokenIn: dir === 'buy' ? snap.token0.symbol : snap.token1.symbol,
        tokenOut: dir === 'buy' ? snap.token1.symbol : snap.token0.symbol,
      });
    }
    parts.push(`momentum ${(change * 100).toFixed(2)}%/${Math.round(elapsedSec)}s`);
  } else {
    parts.push('momentum n/a (warming up)');
  }

  // Strongest signal first; ties prefer TWAP crossover, then CEX spread.
  const rank: Record<SignalSource, number> = { 'twap-crossover': 0, 'cex-spread': 1, momentum: 2, 'stop-loss-exit': 3 };
  signals.sort((a, b) => b.confidence - a.confidence || rank[a.source] - rank[b.source]);
  return { signals, summary: parts.join(' | ') };
}

/** Best tradeable signal for a pool, or null if none clears minConfidence. */
export function bestSignal(signals: Signal[], minConfidence: number): Signal | null {
  const ok = signals.filter((s) => s.confidence >= minConfidence);
  return ok.length ? ok[0] : null;
}
