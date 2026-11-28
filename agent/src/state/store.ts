// Agent state — implements the web UI contract (web/src/types.ts, web/README.md).
// agent/state/state.json is written ATOMICALLY (temp + rename) every tick so
// the UI never reads a half-written file. pools[].source is "live" only for
// prices actually read from chain. Extra internal fields (lastPrices,
// dailyDate, paperCycles) are harmless extras the UI ignores.
// A previous file is only reused when dataSource === 'live' (written by this
// loop); the scaffold's mock sample is otherwise discarded, never trusted.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, nowIso } from '../util.js';
import type { PoolSnapshot } from '../chain/pool.js';

export interface UiPosition {
  pair: string; side: 'long'; baseSymbol: string; baseAmount: number;
  entryPriceUsdt: number; currentPriceUsdt: number; valueUsdt: number;
  pnlUsdt: number; pnlPct: number; openedAt: string; stopLossPriceUsdt: number;
}
export interface UiPool {
  pair: string; address: string; fee: number;
  spotPriceUsdt: number; twapPriceUsdt: number; twapWindowSeconds: number;
  spreadVsCexPct: number; source: 'live' | 'mock'; updatedAt: string;
}
export interface UiSignal {
  pair: string; direction: 'buy' | 'sell'; confidence: number; reason: string;
  at: string; status: 'executed' | 'blocked' | 'waiting'; blockedReason?: string;
}
export interface UiDecision { at: string; kind: 'trade' | 'blocked' | 'signal' | 'system'; pair?: string; text: string; reason: string }
export interface UiTrade { id: string; at: string; pair: string; side: 'buy' | 'sell'; sizeUsdt: number; priceUsdt: number; status: string; txHash?: string; pnlUsdt?: number }

export interface AgentState {
  version: number;
  updatedAt: string;
  mode: 'paper' | 'live';
  network: 'testnet';
  chain: string;
  chainId: number;
  wallet: string;
  paused: boolean;
  status: 'watching' | 'paused' | 'cooldown' | 'trading';
  mandate: { maxTradeSizeUsdt: number; maxDailyLossUsdt: number; stopLossPct: number; cooldownSeconds: number; maxTradesPerDay: number; allowedPairs: string[] };
  risk: { dailyPnlUsdt: number; dailyLossUsdt: number; dailyLossLimitUsdt: number; tradesToday: number; maxTradesPerDay: number; lastTradeAt: string | null; cooldownEndsAt: string | null; cooldownRemainingSeconds: number; inCooldown: boolean };
  portfolio: { startingUsdt: number; totalValueUsdt: number; cashUsdt: number; pnlUsdt: number; pnlPct: number; realizedUsdt: number; unrealizedUsdt: number };
  positions: UiPosition[];
  pools: UiPool[];
  lastSignal: UiSignal | null;
  recentDecisions: UiDecision[];
  trades: UiTrade[];
  dataSource: 'live' | 'mock';
  dataSourceNote?: string;
  // Internal bookkeeping (UI ignores these):
  lastPrices: Record<string, { priceToken0PerToken1: number; twap5: number | null; twap30: number | null; at: string }>;
  lastTradeAtByPair: Record<string, string>;
  dailyDate: string;
  paperCycles: number;
  realizedPnlUsd: number;
}

const STATE_DIR = join(repoRoot(), 'agent', 'state');
export const EVENTS_PATH = join(STATE_DIR, 'events.jsonl');
export const STATE_PATH = join(STATE_DIR, 'state.json');

function todayWib(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export function defaultState(mode: 'paper' | 'live', wallet = '0x0000000000000000000000000000000000000000'): AgentState {
  return {
    version: 1, updatedAt: nowIso(), mode, network: 'testnet',
    chain: 'HSK Chain Testnet', chainId: 133, wallet,
    paused: false, status: 'watching',
    mandate: { maxTradeSizeUsdt: 5, maxDailyLossUsdt: 20, stopLossPct: 5, cooldownSeconds: 300, maxTradesPerDay: 20, allowedPairs: [] },
    risk: { dailyPnlUsdt: 0, dailyLossUsdt: 0, dailyLossLimitUsdt: 20, tradesToday: 0, maxTradesPerDay: 20, lastTradeAt: null, cooldownEndsAt: null, cooldownRemainingSeconds: 0, inCooldown: false },
    portfolio: { startingUsdt: 100, totalValueUsdt: 100, cashUsdt: 100, pnlUsdt: 0, pnlPct: 0, realizedUsdt: 0, unrealizedUsdt: 0 },
    positions: [], pools: [], lastSignal: null, recentDecisions: [], trades: [],
    dataSource: 'live',
    dataSourceNote: 'Live on-chain reads from HSKSwap testnet pools (slot0 + observe TWAP). CEX spread is 0 for testnet pairs: WHSK is a mock token not pegged to real HSK, so no CEX comparison is meaningful there.',
    lastPrices: {}, lastTradeAtByPair: {}, dailyDate: todayWib(), paperCycles: 0, realizedPnlUsd: 0,
  };
}

export function loadState(mode: 'paper' | 'live', wallet?: string): AgentState {
  if (!existsSync(STATE_PATH)) return defaultState(mode, wallet);
  try {
    const s = JSON.parse(readFileSync(STATE_PATH, 'utf8')) as Partial<AgentState>;
    // Only trust files this loop wrote (live data). The scaffold sample is mock.
    if (s.dataSource !== 'live' || s.version !== 1 || !Array.isArray(s.positions) || !Array.isArray(s.trades)) {
      return defaultState(mode, wallet);
    }
    const d = defaultState(mode, wallet);
    const merged: AgentState = { ...d, ...s, mode, mandate: { ...d.mandate, ...(s.mandate ?? {}) }, risk: { ...d.risk, ...(s.risk ?? {}) }, portfolio: { ...d.portfolio, ...(s.portfolio ?? {}) } };
    if (merged.dailyDate !== todayWib()) {
      merged.risk.dailyPnlUsdt = 0; merged.risk.dailyLossUsdt = 0; merged.risk.tradesToday = 0; merged.dailyDate = todayWib();
    }
    merged.lastPrices = s.lastPrices ?? {};
    merged.lastTradeAtByPair = s.lastTradeAtByPair ?? {};
    merged.paperCycles = s.paperCycles ?? 0;
    merged.realizedPnlUsd = s.realizedPnlUsd ?? 0;
    return merged;
  } catch {
    return defaultState(mode, wallet);
  }
}

/** Atomic write: temp file + rename, so the UI never reads a torn file. */
export function saveState(state: AgentState): void {
  mkdirSync(STATE_DIR, { recursive: true });
  state.updatedAt = nowIso();
  const tmp = STATE_PATH + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, STATE_PATH);
}

/** Event log in the UI shape: {at, type, pair, text, detail}. */
export function logEvent(type: 'trade' | 'blocked' | 'signal' | 'tick' | 'system', text: string, opts: { pair?: string | null; detail?: string } = {}): void {
  mkdirSync(STATE_DIR, { recursive: true });
  appendFileSync(EVENTS_PATH, JSON.stringify({ at: nowIso(), type, pair: opts.pair ?? null, text, detail: opts.detail ?? '' }) + '\n');
}

export function pushDecision(state: AgentState, d: UiDecision): void {
  state.recentDecisions.unshift(d);
  state.recentDecisions = state.recentDecisions.slice(0, 30);
}

/** USD price of the non-stable token in a pool (or null when neither side is a stablecoin). */
export function usdPriceOfBase(snap: PoolSnapshot): { price: number; baseSymbol: string } | null {
  const stable = (s: string) => s === 'USDT' || s === 'USDC';
  if (stable(snap.token0.symbol)) return { price: snap.priceToken0PerToken1, baseSymbol: snap.token1.symbol };
  if (stable(snap.token1.symbol)) return { price: snap.priceToken1PerToken0, baseSymbol: snap.token0.symbol };
  return null;
}

/**
 * USD price per token symbol across all pools, with cross-pricing via the
 * WHSK numeraire: WHSK's USD price comes from the USDT/WHSK pool, then any
 * X/WHSK pool prices X. Testnet mock prices — documented approximation, but
 * it keeps every pool's spotPriceUsdt honest instead of 0.
 */
export function usdPriceMap(snaps: PoolSnapshot[]): Map<string, number> {
  const map = new Map<string, number>([['USDT', 1], ['USDC', 1]]);
  // Pass 1: direct prices from pools with a stable side.
  for (const snap of snaps) {
    const direct = usdPriceOfBase(snap);
    if (direct && !map.has(direct.baseSymbol)) map.set(direct.baseSymbol, direct.price);
  }
  // Pass 2: cross-price remaining tokens via any pool whose other side is known.
  for (let pass = 0; pass < 3; pass++) {
    for (const snap of snaps) {
      for (const [a, b] of [[snap.token0, snap.token1], [snap.token1, snap.token0]] as const) {
        if (map.has(a.symbol) || !map.has(b.symbol)) continue;
        // bPerA is "b per a": USD-per-a = USD-per-b x (b per a).
        const bPerA = a.address === snap.token0.address ? snap.priceToken1PerToken0 : snap.priceToken0PerToken1;
        if (bPerA > 0) map.set(a.symbol, map.get(b.symbol)! * bPerA);
      }
    }
  }
  return map;
}

/** USD price of a pool's base token using the cross-price map.
 *  Base = token0, unless token0 is a stablecoin (then token1) — matches the
 *  UI sample (SWAP1/WHSK prices SWAP1, TT2/TT1 prices TT2, USDT/WHSK prices WHSK). */
export function usdPriceOfBaseFromMap(snap: PoolSnapshot, map: Map<string, number>): { price: number; baseSymbol: string } | null {
  const direct = usdPriceOfBase(snap);
  if (direct) return direct;
  // Neither side is stable: price token0 (the base) via the map.
  const p0 = map.get(snap.token0.symbol);
  if (p0 !== undefined) return { price: p0, baseSymbol: snap.token0.symbol };
  const p1 = map.get(snap.token1.symbol);
  if (p1 !== undefined) return { price: p1, baseSymbol: snap.token1.symbol };
  return null;
}

/** Refresh pools[] + positions' current prices + portfolio + risk from the latest snapshots. */
export function refreshMarketState(state: AgentState, snaps: PoolSnapshot[], mandate: { stopLossPct: number; cooldownSec: number; maxDailyLossUsd: number }): void {
  const now = Date.now();
  const usdMap = usdPriceMap(snaps);
  state.pools = snaps.map((snap) => {
    const usd = usdPriceOfBaseFromMap(snap, usdMap);
    // TWAP in USDT: twap5Price is token1-per-token0. If the base token is
    // token1, USD/base = USD-per-token0 / twap5Price; if base is token0,
    // USD/base = twap5Price x USD-per-token1. Numeraire prices come from the
    // spot cross-price map (fine while pools are quiet and TWAP == spot).
    const twapUsd = usd === null || snap.twap5Price === null || snap.twap5Price === 0
      ? (usd ? usd.price : 0)
      : usd.baseSymbol === snap.token1.symbol
        ? (usdMap.get(snap.token0.symbol) ?? 1) / snap.twap5Price
        : snap.twap5Price * (usdMap.get(snap.token1.symbol) ?? 1);
    return {
      pair: snap.pair, address: snap.address, fee: snap.fee,
      spotPriceUsdt: usd ? usd.price : 0,
      twapPriceUsdt: twapUsd, twapWindowSeconds: 300,
      spreadVsCexPct: 0, // no CEX mapping for testnet mock pairs (see dataSourceNote)
      source: 'live' as const, updatedAt: snap.fetchedAt,
    };
  });
  // Revalue positions.
  let unrealized = 0;
  let positionValue = 0;
  for (const pos of state.positions) {
    const snap = snaps.find((s) => s.pair === pos.pair);
    if (!snap) continue;
    // Price the position's own asset (baseSymbol), not the pool's base:
    // a SWAP1/WHSK position holds WHSK while the pool base is SWAP1.
    const price = usdMap.get(pos.baseSymbol);
    if (price === undefined) continue;
    pos.currentPriceUsdt = price;
    pos.valueUsdt = pos.baseAmount * price;
    pos.pnlUsdt = pos.valueUsdt - pos.baseAmount * pos.entryPriceUsdt;
    pos.pnlPct = pos.entryPriceUsdt > 0 ? (pos.pnlUsdt / (pos.baseAmount * pos.entryPriceUsdt)) * 100 : 0;
    pos.stopLossPriceUsdt = pos.entryPriceUsdt * (1 - mandate.stopLossPct / 100);
    unrealized += pos.pnlUsdt;
    positionValue += pos.valueUsdt;
  }
  const spent = state.positions.reduce((a, p) => a + p.baseAmount * p.entryPriceUsdt, 0);
  state.portfolio.cashUsdt = state.portfolio.startingUsdt - spent + state.realizedPnlUsd;
  state.portfolio.unrealizedUsdt = unrealized;
  state.portfolio.realizedUsdt = state.realizedPnlUsd;
  state.portfolio.pnlUsdt = state.realizedPnlUsd + unrealized;
  state.portfolio.totalValueUsdt = state.portfolio.cashUsdt + positionValue;
  state.portfolio.pnlPct = state.portfolio.startingUsdt > 0 ? (state.portfolio.pnlUsdt / state.portfolio.startingUsdt) * 100 : 0;
  state.risk.dailyPnlUsdt = state.portfolio.pnlUsdt;
  state.risk.dailyLossUsdt = Math.max(0, -state.portfolio.pnlUsdt);
  // Cooldown (global, from the most recent trade across pairs).
  const lastTimes = Object.values(state.lastTradeAtByPair).map((t) => new Date(t).getTime());
  const lastMs = lastTimes.length ? Math.max(...lastTimes) : null;
  state.risk.lastTradeAt = lastMs ? new Date(lastMs).toISOString() : null;
  const endsMs = lastMs === null ? null : lastMs + mandate.cooldownSec * 1000;
  state.risk.cooldownEndsAt = endsMs ? new Date(endsMs).toISOString() : null;
  state.risk.cooldownRemainingSeconds = endsMs ? Math.max(0, Math.round((endsMs - now) / 1000)) : 0;
  state.risk.inCooldown = state.risk.cooldownRemainingSeconds > 0;
  state.status = state.paused ? 'paused' : state.risk.inCooldown ? 'cooldown' : 'watching';
}

/** Apply a filled (paper or live) trade to positions + PnL + trade history. */
export function applyFill(
  state: AgentState,
  fill: { pair: string; direction: 'buy' | 'sell'; amountInHuman: number; amountOutHuman: number; tokenInSymbol: string; tokenOutSymbol: string; priceUsdt: number; txHash: string; sizeUsd: number },
): { realizedPnlUsd: number; note: string } {
  const now = nowIso();
  let realized = 0;
  let note = '';
  if (fill.direction === 'buy') {
    const pos = state.positions.find((p) => p.pair === fill.pair);
    const costUsd = fill.sizeUsd;
    if (pos) {
      const totalCost = pos.baseAmount * pos.entryPriceUsdt + costUsd;
      pos.baseAmount += fill.amountOutHuman;
      pos.entryPriceUsdt = pos.baseAmount > 0 ? totalCost / pos.baseAmount : pos.entryPriceUsdt;
      pos.currentPriceUsdt = fill.priceUsdt;
      pos.valueUsdt = pos.baseAmount * fill.priceUsdt;
      pos.pnlUsdt = pos.valueUsdt - totalCost;
      pos.pnlPct = totalCost > 0 ? (pos.pnlUsdt / totalCost) * 100 : 0;
    } else {
      state.positions.push({
        pair: fill.pair, side: 'long', baseSymbol: fill.tokenOutSymbol, baseAmount: fill.amountOutHuman,
        entryPriceUsdt: fill.priceUsdt, currentPriceUsdt: fill.priceUsdt,
        valueUsdt: fill.amountOutHuman * fill.priceUsdt,
        pnlUsdt: 0, pnlPct: 0, openedAt: now, stopLossPriceUsdt: fill.priceUsdt * (1 - state.mandate.stopLossPct / 100),
      });
    }
    note = `Opened/added ${fill.pair}: +${fill.amountOutHuman.toFixed(6)} ${fill.tokenOutSymbol} for $${costUsd.toFixed(2)}`;
  } else {
    const pos = state.positions.find((p) => p.pair === fill.pair);
    const proceedsUsd = fill.amountOutHuman * (fill.tokenOutSymbol === 'USDT' || fill.tokenOutSymbol === 'USDC' ? 1 : fill.priceUsdt);
    if (!pos || pos.baseAmount <= 0) {
      note = `SELL ${fill.pair} with no open position — standalone sale, no PnL booked`;
    } else {
      const fraction = Math.min(1, fill.amountInHuman / pos.baseAmount);
      const costBasis = pos.baseAmount * pos.entryPriceUsdt * fraction;
      realized = proceedsUsd - costBasis;
      pos.baseAmount -= fill.amountInHuman;
      pos.valueUsdt = pos.baseAmount * pos.currentPriceUsdt;
      if (pos.baseAmount <= 1e-12) state.positions = state.positions.filter((p) => p.pair !== fill.pair);
      state.realizedPnlUsd += realized;
      note = `Closed ${Math.round(fraction * 100)}% of ${fill.pair}: proceeds $${proceedsUsd.toFixed(2)} vs cost $${costBasis.toFixed(2)} = PnL $${realized.toFixed(2)}`;
    }
  }
  state.trades.unshift({
    id: fill.txHash, at: now, pair: fill.pair, side: fill.direction,
    sizeUsdt: fill.sizeUsd, priceUsdt: fill.priceUsdt, status: 'filled',
    txHash: fill.txHash, pnlUsdt: fill.direction === 'sell' ? realized : undefined,
  });
  state.trades = state.trades.slice(0, 50);
  state.risk.tradesToday += 1;
  state.lastTradeAtByPair[fill.pair] = now;
  return { realizedPnlUsd: realized, note };
}

/** Write the paper-verification marker (live mode requires it). */
export function markPaperVerified(cycles: number): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, 'paper-verified.json'), JSON.stringify({ verified: true, at: nowIso(), paperCycles: cycles }, null, 2));
}
