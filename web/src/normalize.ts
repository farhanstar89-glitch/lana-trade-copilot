// Normalizer: the agent loop (agent/src/state/store.ts) and this UI were built
// in parallel and their state.json shapes drifted apart. This module accepts
// EITHER shape and produces the UI's canonical AgentState view model:
//
// Agent-core wire shape (what the loop actually writes):
//   positions: Record<pair, {token1Symbol, token0Symbol, amountToken1, costUsd,
//     avgCostUsd, openedAt, updatedAt}>   (NOT an array)
//   lastPrices: Record<pair, {priceToken0PerToken1, twap5, twap30, at}>
//     NOTE: twap5/twap30 are token1-per-token0, the INVERSE direction of the
//     spot price — they must be inverted (1/x) before comparing to spot.
//   recentDecisions: [{time, pair, action: BUY|SELL|HOLD|BLOCKED|SKIP,
//     reason, confidence?, sizeUsd?, txHash?}]
//   risk: {maxTradeUsd, maxDailyLossUsd, stopLossPct, cooldownSec} (guardrails,
//     NOT live risk status) · dailyPnlUsd, realizedPnlUsd, tradesToday,
//     lastTradeAt: Record<pair, string>, paperCycles, dailyDate
//   events.jsonl lines: {t, type, ...data} — no `text` field; text is derived.
//
// Legacy sample shape (older sample files, still accepted):
//   positions: Position[], pools: PoolState[], trades: Trade[],
//   lastSignal, portfolio, mandate, risk: {dailyPnlUsdt, ...}
// Where both exist, the agent-core shape wins for positions/prices and the
// legacy arrays are used only as display overlays (pool CEX spreads, trade
// prices, lastSignal) that the loop does not produce.
import { TESTNET } from '../../shared/chains';
import type {
  AgentEvent, AgentState, Decision, PoolState, Position, Signal, Trade,
} from './types';

const num = (v: unknown, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : d;
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const isFresh = (iso: string | undefined, seconds = 180): boolean => {
  if (!iso) return false;
  const ms = Date.now() - new Date(iso).getTime();
  return ms >= 0 && ms < seconds * 1000;
};

const FRESH_SECONDS = 180;
const PAPER_START_USDT = 100;

function derivePositions(raw: any, lastPrices: Record<string, any>, stopLossPct: number): Position[] {
  const out: Position[] = [];
  const rec = raw?.positions;
  if (rec && !Array.isArray(rec) && typeof rec === 'object') {
    for (const [pair, p] of Object.entries<any>(rec)) {
      const entry = num(p.avgCostUsd, 0);
      const amount = num(p.amountToken1, 0);
      const cost = num(p.costUsd, amount * entry);
      const current = num(lastPrices[pair]?.priceToken0PerToken1, entry);
      const value = amount * current;
      const pnl = value - cost;
      out.push({
        pair,
        side: 'long',
        baseSymbol: str(p.token1Symbol, pair.split('/')[1] ?? ''),
        baseAmount: amount,
        entryPriceUsdt: entry,
        currentPriceUsdt: current,
        valueUsdt: value,
        pnlUsdt: pnl,
        pnlPct: cost > 0 ? (pnl / cost) * 100 : 0,
        openedAt: str(p.openedAt, ''),
        stopLossPriceUsdt: entry * (1 - stopLossPct / 100),
      });
    }
    return out;
  }
  if (Array.isArray(rec)) {
    // Legacy array shape.
    return rec.map((p: any) => ({
      pair: str(p.pair),
      side: p.side === 'short' ? 'short' : 'long',
      baseSymbol: str(p.baseSymbol),
      baseAmount: num(p.baseAmount),
      entryPriceUsdt: num(p.entryPriceUsdt),
      currentPriceUsdt: num(p.currentPriceUsdt, num(p.entryPriceUsdt)),
      valueUsdt: num(p.valueUsdt),
      pnlUsdt: num(p.pnlUsdt),
      pnlPct: num(p.pnlPct),
      openedAt: str(p.openedAt),
      stopLossPriceUsdt: num(p.stopLossPriceUsdt),
    }));
  }
  return out;
}

function derivePools(raw: any, lastPrices: Record<string, any>): PoolState[] {
  // Overlay: legacy pools[] carries the CEX spread + fee display the loop
  // does not produce (testnet WHSK is a mock, not pegged to real HSK, so the
  // loop computes no per-pool CEX spread — see agent/src/chain/cex.ts).
  const legacy = new Map<string, any>();
  if (Array.isArray(raw?.pools)) {
    for (const p of raw.pools) legacy.set(str(p.pair), p);
  }
  return Object.entries(TESTNET.pools).map(([pair, p]) => {
    const lp = lastPrices[pair];
    const spot = num(lp?.priceToken0PerToken1, 0);
    // twap5/twap30 are token1-per-token0 — invert to token0-per-token1.
    const twapRaw = lp?.twap5;
    const twap = typeof twapRaw === 'number' && twapRaw > 0 ? 1 / twapRaw : spot;
    const leg = legacy.get(pair);
    // Spot can be 0 even though the pool WAS read on-chain: usdPriceOfBase
    // returns null when neither token is a stablecoin (SWAP1/WHSK, TT1/WHSK,
    // TT2/TT1) — then there is no USDT quote, which is not the same as
    // "no price read".
    const readOnChain = lp && num(lp.priceToken0PerToken1, 0) > 0;
    return {
      pair,
      address: p.address,
      fee: p.fee,
      spotPriceUsdt: spot,
      twapPriceUsdt: twap,
      twapWindowSeconds: 300,
      spreadVsCexPct: leg && typeof leg.spreadVsCexPct === 'number' ? leg.spreadVsCexPct : null,
      source: lp && isFresh(lp.at, FRESH_SECONDS) ? 'live' : 'mock',
      updatedAt: str(lp?.at, str(raw?.updatedAt, '')),
      hasPrice: spot > 0,
      priceNote:
        spot > 0
          ? undefined
          : readOnChain
            ? 'Read on-chain, but neither token is a stablecoin so there is no USDT quote.'
            : 'No on-chain price read for this pool yet.',
    };
  });
}

function mapDecisions(raw: any): Decision[] {
  const arr = Array.isArray(raw?.recentDecisions) ? raw.recentDecisions : [];
  return arr.map((d: any): Decision => {
    if (typeof d.text === 'string') {
      // Legacy shape already.
      return {
        at: str(d.at, str(d.time, '')),
        kind: d.kind === 'trade' || d.kind === 'blocked' || d.kind === 'signal' ? d.kind : 'signal',
        pair: d.pair,
        text: d.text,
        reason: str(d.reason, ''),
      };
    }
    const action = str(d.action, 'HOLD');
    return {
      at: str(d.time, str(d.at, '')),
      kind: action === 'BUY' || action === 'SELL' ? 'trade' : action === 'BLOCKED' ? 'blocked' : 'signal',
      pair: str(d.pair, undefined),
      text: `${action} ${str(d.pair, '')}`.trim(),
      reason: str(d.reason, ''),
    };
  });
}

function deriveTrades(raw: any, decisions: Decision[]): Trade[] {
  if (Array.isArray(raw?.trades) && raw.trades.length > 0) {
    return raw.trades.map((t: any, i: number): Trade => ({
      id: str(t.id, `legacy-${i}`),
      at: str(t.at, ''),
      pair: str(t.pair),
      side: t.side === 'sell' ? 'sell' : 'buy',
      sizeUsdt: num(t.sizeUsdt),
      priceUsdt: typeof t.priceUsdt === 'number' ? t.priceUsdt : undefined,
      status: str(t.status, 'filled'),
      txHash: t.txHash,
      pnlUsdt: typeof t.pnlUsdt === 'number' ? t.pnlUsdt : undefined,
    }));
  }
  // Derive from BUY/SELL decisions (agent-core shape has no trades array).
  return decisions
    .filter((d) => d.kind === 'trade')
    .map((d, i) => {
      const src = (Array.isArray(raw?.recentDecisions) ? raw.recentDecisions : []).find(
        (x: any) => str(x.time ?? x.at) === d.at && str(x.pair) === d.pair,
      ) ?? {};
      return {
        id: `${d.at}-${d.pair}-${i}`,
        at: d.at,
        pair: d.pair ?? '',
        side: /SELL/i.test(d.text) ? 'sell' : 'buy',
        sizeUsdt: num(src.sizeUsd, 0),
        priceUsdt: undefined, // decisions carry no fill price
        status: 'filled',
        txHash: src.txHash,
      };
    });
}

function deriveLastSignal(raw: any, decisions: Decision[]): Signal | null {
  if (raw?.lastSignal?.pair && raw?.lastSignal?.direction) {
    const s = raw.lastSignal;
    return {
      pair: str(s.pair),
      direction: s.direction === 'sell' ? 'sell' : 'buy',
      confidence: num(s.confidence, 0),
      reason: str(s.reason, ''),
      at: str(s.at, ''),
      status: s.status === 'executed' || s.status === 'blocked' || s.status === 'waiting' ? s.status : 'waiting',
      blockedReason: s.blockedReason,
    };
  }
  const d = decisions[0];
  if (!d?.pair) return null;
  const src = (Array.isArray(raw?.recentDecisions) ? raw.recentDecisions : [])[0] ?? {};
  return {
    pair: d.pair,
    direction: /SELL/i.test(d.text) ? 'sell' : 'buy',
    confidence: num(src.confidence, 0),
    reason: d.reason,
    at: d.at,
    status: d.kind === 'trade' ? 'executed' : d.kind === 'blocked' ? 'blocked' : 'waiting',
    blockedReason: d.kind === 'blocked' ? d.reason : undefined,
  };
}

/** Convert whatever state.json contains into the UI's canonical AgentState. */
export function normalizeState(raw: any, allowlist?: string[]): AgentState {
  const r = raw ?? {};
  const lastPrices: Record<string, any> = r.lastPrices ?? {};
  const riskRaw = r.risk ?? {};
  const mandateRaw = r.mandate ?? {};

  const stopLossPct = num(riskRaw.stopLossPct, num(mandateRaw.stopLossPct, 5));
  const maxTradeSizeUsdt = num(riskRaw.maxTradeUsd, num(mandateRaw.maxTradeSizeUsdt, 5));
  const maxDailyLossUsdt = num(riskRaw.maxDailyLossUsd, num(mandateRaw.maxDailyLossUsdt, 20));
  const cooldownSeconds = num(riskRaw.cooldownSec, num(mandateRaw.cooldownSeconds, 300));
  const maxTradesPerDay = num(mandateRaw.maxTradesPerDay, 20);
  const allowedPairs =
    allowlist && allowlist.length > 0
      ? allowlist
      : Array.isArray(mandateRaw.allowedPairs) && mandateRaw.allowedPairs.length > 0
        ? mandateRaw.allowedPairs
        : Object.keys(TESTNET.pools);

  const positions = derivePositions(r, lastPrices, stopLossPct);
  const pools = derivePools(r, lastPrices);
  const decisions = mapDecisions(r);
  const trades = deriveTrades(r, decisions);
  const lastSignal = deriveLastSignal(r, decisions);

  // Portfolio: legacy portfolio wins if positions are legacy-shaped AND it
  // carries a total; otherwise derive from positions + realized PnL on a
  // $100 paper start (the loop's own accounting convention).
  const positionsValue = positions.reduce((a, p) => a + p.valueUsdt, 0);
  const costBasis = positions.reduce((a, p) => a + p.baseAmount * p.entryPriceUsdt, 0);
  const unrealized = positionsValue - costBasis;
  const realized = num(r.realizedPnlUsd, num(r.portfolio?.realizedUsdt, 0));
  let portfolio;
  if (Array.isArray(r.positions) && typeof r.portfolio?.totalValueUsdt === 'number') {
    portfolio = {
      startingUsdt: num(r.portfolio.startingUsdt, PAPER_START_USDT),
      totalValueUsdt: num(r.portfolio.totalValueUsdt),
      cashUsdt: num(r.portfolio.cashUsdt),
      pnlUsdt: num(r.portfolio.pnlUsdt),
      pnlPct: num(r.portfolio.pnlPct),
      realizedUsdt: num(r.portfolio.realizedUsdt),
      unrealizedUsdt: num(r.portfolio.unrealizedUsdt),
    };
  } else {
    const totalValue = PAPER_START_USDT + realized + unrealized;
    const pnl = totalValue - PAPER_START_USDT;
    portfolio = {
      startingUsdt: PAPER_START_USDT,
      totalValueUsdt: totalValue,
      cashUsdt: totalValue - positionsValue,
      pnlUsdt: pnl,
      pnlPct: (pnl / PAPER_START_USDT) * 100,
      realizedUsdt: realized,
      unrealizedUsdt: unrealized,
    };
  }

  const dailyPnlUsdt = num(r.dailyPnlUsd, portfolio.pnlUsdt);
  const lastTradeMap = r.lastTradeAt ?? {};
  const lastTradeCandidates = [
    ...Object.values(lastTradeMap).map((v) => str(v)),
    ...trades.map((t) => t.at),
  ].filter(Boolean);
  const lastTradeAt = lastTradeCandidates.sort().pop() ?? null;
  const cooldownEndsMs = lastTradeAt ? new Date(lastTradeAt).getTime() + cooldownSeconds * 1000 : 0;
  const cooldownRemainingSeconds = Math.max(0, Math.round((cooldownEndsMs - Date.now()) / 1000));
  const inCooldown = cooldownRemainingSeconds > 0;
  const paused = Boolean(r.paused);

  return {
    version: num(r.version, 1),
    updatedAt: str(r.updatedAt, new Date().toISOString()),
    mode: r.mode === 'live' ? 'live' : 'paper',
    network: r.network === 'mainnet' ? 'mainnet' : 'testnet',
    chain: str(r.chain, 'HSK Chain Testnet'),
    chainId: num(r.chainId, 133),
    wallet: str(r.wallet, '0x0000000000000000000000000000000000000000'),
    paused,
    status: paused ? 'paused' : inCooldown ? 'cooldown' : str(r.status, 'watching'),
    mandate: {
      maxTradeSizeUsdt,
      maxDailyLossUsdt,
      stopLossPct,
      cooldownSeconds,
      maxTradesPerDay,
      allowedPairs,
    },
    risk: {
      dailyPnlUsdt,
      dailyLossUsdt: Math.max(0, -dailyPnlUsdt),
      dailyLossLimitUsdt: maxDailyLossUsdt,
      tradesToday: num(r.tradesToday, trades.length),
      maxTradesPerDay,
      lastTradeAt,
      cooldownEndsAt: inCooldown ? new Date(cooldownEndsMs).toISOString() : null,
      cooldownRemainingSeconds,
      inCooldown,
    },
    portfolio,
    positions,
    pools,
    lastSignal,
    recentDecisions: decisions,
    trades,
    dataSource: r.dataSource === 'live' ? 'live' : 'mock',
    dataSourceNote: r.dataSourceNote,
  };
}

const EVENT_TYPE_MAP: Record<string, AgentEvent['type']> = {
  trade: 'trade',
  blocked: 'blocked',
  decision: 'signal',
  tick: 'tick',
  'stop-loss': 'blocked',
  command: 'system',
  'verify-cycle': 'system',
  error: 'system',
  signal: 'signal',
  system: 'system',
};

function agentEventText(e: any): string {
  if (typeof e.reason === 'string' && e.reason) return e.reason;
  if (typeof e.note === 'string' && e.note) return e.note;
  if (typeof e.error === 'string' && e.error) return `Error: ${e.error}`;
  if (typeof e.result === 'string' && e.result) return e.result;
  switch (e.type) {
    case 'trade':
      return `${str(e.direction, '')} ${str(e.pair, '')} $${num(e.sizeUsd, 0).toFixed(2)}${e.txHash ? ` · tx ${str(e.txHash).slice(0, 14)}…` : ''}`.trim();
    case 'tick':
      return `${str(e.pair, '')} spot ${num(e.spotToken0PerToken1, 0).toFixed(4)} · TWAP5 ${e.twap5 != null ? (1 / e.twap5).toFixed(4) : 'n/a'}`;
    case 'decision':
      return `${str(e.action, 'HOLD')} ${str(e.pair, '')}`;
    default:
      return str(e.type, 'event');
  }
}

/** Convert events.jsonl lines (either shape) into UI events, newest last. */
export function normalizeEvents(rawLines: any[]): AgentEvent[] {
  if (!Array.isArray(rawLines)) return [];
  return rawLines
    .filter((e) => e && typeof e === 'object')
    .map((e: any): AgentEvent => {
      if (typeof e.text === 'string' && typeof e.at === 'string') {
        return {
          at: e.at,
          type: EVENT_TYPE_MAP[e.type] ?? 'system',
          pair: e.pair ?? null,
          text: e.text,
          detail: e.detail,
        };
      }
      return {
        at: str(e.t ?? e.at, ''),
        type: EVENT_TYPE_MAP[e.type] ?? 'system',
        pair: e.pair ?? null,
        text: agentEventText(e),
        detail: typeof e.reason === 'string' ? e.reason : undefined,
      };
    })
    .filter((e) => e.at)
    .slice(-12);
}
