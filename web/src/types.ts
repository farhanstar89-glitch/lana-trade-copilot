// Agent state schema — see web/README.md for the full documented schema.
// The agent loop (agent/src/paper.ts / live.ts) writes agent/state/state.json
// every tick; this UI only reads it. Keep this in sync with the agent core.

export interface Mandate {
  maxTradeSizeUsdt: number;
  maxDailyLossUsdt: number;
  stopLossPct: number;
  cooldownSeconds: number;
  maxTradesPerDay: number;
  allowedPairs: string[];
}

export interface RiskState {
  dailyPnlUsdt: number;
  dailyLossUsdt: number;
  dailyLossLimitUsdt: number;
  tradesToday: number;
  maxTradesPerDay: number;
  lastTradeAt: string | null;
  cooldownEndsAt: string | null;
  cooldownRemainingSeconds: number;
  inCooldown: boolean;
}

export interface Portfolio {
  startingUsdt: number;
  totalValueUsdt: number;
  cashUsdt: number;
  pnlUsdt: number;
  pnlPct: number;
  realizedUsdt: number;
  unrealizedUsdt: number;
}

export interface Position {
  pair: string;
  side: 'long' | 'short';
  baseSymbol: string;
  baseAmount: number;
  entryPriceUsdt: number;
  currentPriceUsdt: number;
  valueUsdt: number;
  pnlUsdt: number;
  pnlPct: number;
  openedAt: string;
  stopLossPriceUsdt: number;
}

export interface PoolState {
  pair: string;
  address: string;
  fee: number; // Uniswap v3 fee units: 3000 = 0.30%, 500 = 0.05%
  spotPriceUsdt: number;
  twapPriceUsdt: number;
  twapWindowSeconds: number;
  /** Null when the agent computes no CEX spread for this pool (testnet mock
   *  tokens are not pegged to any CEX price — see agent/src/chain/cex.ts). */
  spreadVsCexPct: number | null;
  source: 'live' | 'mock';
  updatedAt: string;
  /** False when no on-chain price has been read for this pool yet. */
  hasPrice?: boolean;
  /** Explains a missing USD price (e.g. neither token is a stablecoin). */
  priceNote?: string;
}

export interface Signal {
  pair: string;
  direction: 'buy' | 'sell';
  confidence: number;
  reason: string;
  at: string;
  status: 'executed' | 'blocked' | 'waiting';
  blockedReason?: string;
}

export interface Decision {
  at: string;
  kind: 'trade' | 'blocked' | 'signal' | 'system';
  pair?: string;
  text: string;
  reason: string;
}

export interface Trade {
  id: string;
  at: string;
  pair: string;
  side: 'buy' | 'sell';
  sizeUsdt: number;
  /** Fill price — absent when the trade is derived from an agent decision,
   *  which carries no price. */
  priceUsdt?: number;
  status: string;
  txHash?: string;
  pnlUsdt?: number;
}

export interface AgentState {
  version: number;
  updatedAt: string;
  mode: 'paper' | 'live';
  network: 'testnet' | 'mainnet';
  chain: string;
  chainId: number;
  wallet: string;
  paused: boolean;
  status: string;
  mandate: Mandate;
  risk: RiskState;
  portfolio: Portfolio;
  positions: Position[];
  pools: PoolState[];
  lastSignal: Signal | null;
  recentDecisions: Decision[];
  trades: Trade[];
  dataSource: 'live' | 'mock';
  dataSourceNote?: string;
}

export interface AgentEvent {
  at: string;
  type: 'trade' | 'blocked' | 'signal' | 'tick' | 'system';
  pair: string | null;
  text: string;
  detail?: string;
}

// A command the UI sends to the agent loop. Action names MUST match
// agent/src/guards/mandate.ts `Command['action']` — the loop only consumes
// commands with a numeric `seq` greater than the last one it saw, so the dev
// server assigns seq = (previous seq) + 1 on every write. Written as a single
// object to agent/src/commands.json; the dev server also appends each command
// to agent/state/commands.jsonl as a history log. `at` is audit metadata
// (the loop ignores it).
export type CommandAction =
  | 'pause'
  | 'resume'
  | 'setStopLossPct'
  | 'setMaxTradeUsd'
  | 'setMaxDailyLossUsd'
  | 'setCooldownSec'
  | 'setMinConfidence';

export interface AgentCommand {
  seq?: number;
  action: CommandAction;
  value: number | boolean | null;
  at: string;
}
