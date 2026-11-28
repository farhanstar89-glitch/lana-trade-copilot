// Fallback sample state, used ONLY when the dev server cannot reach
// agent/state/state.json (e.g. `vite preview`, or the agent loop is not
// running). It mirrors agent/state/state.json exactly. The UI always labels
// this as DEMO data so nobody mistakes it for live trading.
import type { AgentState, AgentEvent } from './types';

export const SAMPLE_STATE: AgentState = {
  version: 1,
  updatedAt: '2026-11-28T12:30:00+07:00',
  mode: 'paper',
  network: 'testnet',
  chain: 'HSK Chain Testnet',
  chainId: 133,
  wallet: '0x0000000000000000000000000000000000000000',
  paused: false,
  status: 'watching',
  mandate: {
    maxTradeSizeUsdt: 15,
    maxDailyLossUsdt: 5,
    stopLossPct: 3,
    cooldownSeconds: 300,
    maxTradesPerDay: 20,
    allowedPairs: ['USDT/WHSK', 'SWAP1/WHSK', 'USDC/WHSK', 'TK3/USDT', 'TT1/WHSK', 'TT2/TT1'],
  },
  risk: {
    dailyPnlUsdt: 1.24,
    dailyLossUsdt: 0,
    dailyLossLimitUsdt: 5,
    tradesToday: 3,
    maxTradesPerDay: 20,
    lastTradeAt: '2026-11-28T12:14:00+07:00',
    cooldownEndsAt: '2026-11-28T12:19:00+07:00',
    cooldownRemainingSeconds: 0,
    inCooldown: false,
  },
  portfolio: {
    startingUsdt: 100,
    totalValueUsdt: 101.24,
    cashUsdt: 86.54,
    pnlUsdt: 1.24,
    pnlPct: 1.24,
    realizedUsdt: 0.8,
    unrealizedUsdt: 0.44,
  },
  positions: [
    {
      pair: 'USDT/WHSK', side: 'long', baseSymbol: 'WHSK', baseAmount: 24.5,
      entryPriceUsdt: 0.42, currentPriceUsdt: 0.4318, valueUsdt: 10.58,
      pnlUsdt: 0.29, pnlPct: 2.81, openedAt: '2026-11-28T11:52:00+07:00',
      stopLossPriceUsdt: 0.4074,
    },
    {
      pair: 'SWAP1/WHSK', side: 'long', baseSymbol: 'SWAP1', baseAmount: 8.0,
      entryPriceUsdt: 0.55, currentPriceUsdt: 0.5688, valueUsdt: 4.55,
      pnlUsdt: 0.15, pnlPct: 3.41, openedAt: '2026-11-28T12:14:00+07:00',
      stopLossPriceUsdt: 0.5335,
    },
  ],
  pools: [
    { pair: 'USDT/WHSK', address: '0xc076FB478b77633736738579c7f48D2539604a50', fee: 3000, spotPriceUsdt: 0.4318, twapPriceUsdt: 0.4289, twapWindowSeconds: 300, spreadVsCexPct: 0.68, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
    { pair: 'SWAP1/WHSK', address: '0x5f1Bf8300086841b0316e291b9084694BA2b2B93', fee: 3000, spotPriceUsdt: 0.5688, twapPriceUsdt: 0.5612, twapWindowSeconds: 300, spreadVsCexPct: 1.35, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
    { pair: 'USDC/WHSK', address: '0x9d402031ba8735613c28FBE2aAD4DB140dfD3061', fee: 3000, spotPriceUsdt: 0.4291, twapPriceUsdt: 0.4295, twapWindowSeconds: 300, spreadVsCexPct: -0.09, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
    { pair: 'TK3/USDT', address: '0x77c147065aD262eA725628c869C72E87A48a9dc0', fee: 500, spotPriceUsdt: 1.0214, twapPriceUsdt: 1.0198, twapWindowSeconds: 300, spreadVsCexPct: 0.16, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
    { pair: 'TT1/WHSK', address: '0x9fCdf0d609B36e2C8F8a194BeD2583c772d6EF76', fee: 3000, spotPriceUsdt: 0.1832, twapPriceUsdt: 0.1861, twapWindowSeconds: 300, spreadVsCexPct: -1.56, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
    { pair: 'TT2/TT1', address: '0xf826C65abDFF3B817e846DB4dfB68107CEFeB6b5', fee: 3000, spotPriceUsdt: 2.441, twapPriceUsdt: 2.439, twapWindowSeconds: 300, spreadVsCexPct: 0.08, source: 'mock', updatedAt: '2026-11-28T12:30:00+07:00' },
  ],
  lastSignal: {
    pair: 'USDT/WHSK', direction: 'buy', confidence: 0.62,
    reason: '5-min TWAP crossed above spot and the HSKSwap price sits 0.68% above the CEX reference, so momentum is up but the edge is thin.',
    at: '2026-11-28T12:16:00+07:00', status: 'blocked',
    blockedReason: 'Cooldown active after the 12:14 trade (5 min between trades). Next trade allowed at 12:19.',
  },
  recentDecisions: [
    { at: '2026-11-28T12:16:00+07:00', kind: 'blocked', pair: 'USDT/WHSK', text: 'Buy signal blocked', reason: 'Cooldown active after the 12:14 trade (5 min between trades).' },
    { at: '2026-11-28T12:14:00+07:00', kind: 'trade', pair: 'SWAP1/WHSK', text: 'Bought 8.00 SWAP1 for 4.40 USDT', reason: 'TWAP crossover + spread 1.35% vs CEX cleared the 0.30% pool fee.' },
    { at: '2026-11-28T11:52:00+07:00', kind: 'trade', pair: 'USDT/WHSK', text: 'Bought 24.50 WHSK for 10.29 USDT', reason: 'TWAP crossover, confidence 0.71.' },
    { at: '2026-11-28T11:40:00+07:00', kind: 'blocked', pair: 'TT1/WHSK', text: 'Sell signal blocked', reason: 'Spread -1.56% vs CEX is below the fee threshold; no edge after the 0.30% pool fee.' },
  ],
  trades: [
    { id: 'paper-3', at: '2026-11-28T12:14:00+07:00', pair: 'SWAP1/WHSK', side: 'buy', sizeUsdt: 4.4, priceUsdt: 0.55, status: 'filled', pnlUsdt: 0.15 },
    { id: 'paper-2', at: '2026-11-28T11:52:00+07:00', pair: 'USDT/WHSK', side: 'buy', sizeUsdt: 10.29, priceUsdt: 0.42, status: 'filled', pnlUsdt: 0.29 },
    { id: 'paper-1', at: '2026-11-28T11:20:00+07:00', pair: 'USDT/WHSK', side: 'sell', sizeUsdt: 5.0, priceUsdt: 0.418, status: 'filled', pnlUsdt: 0.8 },
  ],
  dataSource: 'mock',
  dataSourceNote: 'Sample paper-trading state. The live agent loop overwrites this file every tick; prices below are illustrative, not live market data.',
};

export const SAMPLE_EVENTS: AgentEvent[] = [
  { at: '2026-11-28T11:20:00+07:00', type: 'trade', pair: 'USDT/WHSK', text: 'Sold WHSK — realized +0.80 USDT.', detail: 'Sold 5.00 USDT worth of WHSK at 0.4180. Realized +0.80 USDT.' },
  { at: '2026-11-28T11:40:00+07:00', type: 'blocked', pair: 'TT1/WHSK', text: 'Sell signal on TT1/WHSK blocked — no edge after fees.', detail: 'Spread -1.56% vs CEX is below the fee threshold; no edge after the 0.30% pool fee.' },
  { at: '2026-11-28T11:52:00+07:00', type: 'trade', pair: 'USDT/WHSK', text: 'Bought 24.50 WHSK for 10.29 USDT.', detail: 'TWAP crossover, confidence 0.71. Size 10.29 USDT (mandate max 15.00 USDT).' },
  { at: '2026-11-28T12:14:00+07:00', type: 'trade', pair: 'SWAP1/WHSK', text: 'Bought 8.00 SWAP1 for 4.40 USDT.', detail: 'TWAP crossover + spread 1.35% vs CEX cleared the 0.30% pool fee.' },
  { at: '2026-11-28T12:16:00+07:00', type: 'blocked', pair: 'USDT/WHSK', text: 'Buy signal on USDT/WHSK blocked — cooldown.', detail: 'Cooldown active after the 12:14 trade (5 min between trades). Next trade allowed at 12:19.' },
  { at: '2026-11-28T12:30:00+07:00', type: 'tick', pair: null, text: 'Tick: all pools fresh, risk inside limits.', detail: 'Watching 6 testnet pools. Portfolio +1.24 USDT (+1.24%) on the day. No open risk breach.' },
];
