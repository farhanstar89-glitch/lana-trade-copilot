// HARD guardrails (the mandate). Every trade candidate passes through
// checkTrade() — any violation BLOCKS the trade and logs the reason.
// Mandate lives in agent/src/mandate.json (defaults if missing) and can be
// updated at runtime by the chat UI writing agent/src/commands.json, which
// the loop polls each tick. The UI writes kebab-case actions with an `at`
// timestamp ({action: "set-stop-loss", value: 3, at: "..."} — see
// web/README.md); a seq-based form is also accepted.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from '../util.js';
import { TESTNET, MAINNET } from '../../../shared/chains.js';
import type { Signal } from '../signals/engine.js';
import type { AgentState, UiPosition } from '../state/store.js';

export interface Mandate {
  maxTradeUsd: number; // max notional per trade (default $5 testnet)
  maxDailyLossUsd: number; // halt new trades if today's PnL < -this
  stopLossPct: number; // exit a position if its unrealized loss exceeds this
  cooldownSec: number; // min seconds between trades on the same pair
  minConfidence: number; // signals below this never trade
  slippageBps: number; // max slippage for amountOutMinimum (default 100 = 1%)
  maxTradesPerDay: number;
  paused: boolean;
  allowlistTestnet: string[]; // tradeable testnet pairs
  allowlistMainnet: string[]; // EMPTY by default — mainnet trading is OFF
  mainnetTradingEnabled: boolean;
}

export const DEFAULT_MANDATE: Mandate = {
  maxTradeUsd: 5,
  maxDailyLossUsd: 20,
  stopLossPct: 5,
  cooldownSec: 300,
  minConfidence: 0.55,
  slippageBps: 100,
  maxTradesPerDay: 20,
  paused: false,
  allowlistTestnet: Object.keys(TESTNET.pools),
  allowlistMainnet: [],
  mainnetTradingEnabled: false,
};

export const MANDATE_PATH = join(repoRoot(), 'agent', 'src', 'mandate.json');
export const COMMANDS_PATH = join(repoRoot(), 'agent', 'src', 'commands.json');

export function loadMandate(): Mandate {
  if (!existsSync(MANDATE_PATH)) return { ...DEFAULT_MANDATE };
  try {
    const raw = JSON.parse(readFileSync(MANDATE_PATH, 'utf8'));
    return { ...DEFAULT_MANDATE, ...raw };
  } catch (e) {
    console.log(`[mandate] WARNING: mandate.json unreadable (${String((e as Error).message).slice(0, 100)}) — using defaults`);
    return { ...DEFAULT_MANDATE };
  }
}

export interface Command {
  action: string;
  value?: number | boolean | null;
  seq?: number;
  at?: string;
}

/** Read commands.json; returns the command if it is newer than the last applied one. */
export function readCommand(lastSeq: number, lastAt: string): Command | null {
  if (!existsSync(COMMANDS_PATH)) return null;
  try {
    const raw = JSON.parse(readFileSync(COMMANDS_PATH, 'utf8')) as Command;
    if (typeof raw.action !== 'string') return null;
    if (typeof raw.seq === 'number') return raw.seq > lastSeq ? raw : null;
    if (typeof raw.at === 'string') return raw.at > lastAt ? raw : null;
    return null;
  } catch {
    return null;
  }
}

/** Apply a runtime command to the in-memory mandate. Returns a log line. */
export function applyCommand(mandate: Mandate, cmd: Command): string {
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  switch (cmd.action) {
    case 'pause':
      mandate.paused = true;
      return 'Command applied: PAUSED trading (chat UI)';
    case 'resume':
      mandate.paused = false;
      return 'Command applied: RESUMED trading (chat UI)';
    case 'setMaxTradeUsd':
    case 'set-max-trade-size': {
      const v = num(cmd.value);
      if (v !== null && v > 0 && v <= 1000) { mandate.maxTradeUsd = v; return `Command applied: maxTradeUsd = $${v}`; }
      return `Command IGNORED: max trade size ${cmd.value} out of range (0, 1000]`;
    }
    case 'setMaxDailyLossUsd':
    case 'set-max-daily-loss': {
      const v = num(cmd.value);
      if (v !== null && v > 0 && v <= 1000) { mandate.maxDailyLossUsd = v; return `Command applied: maxDailyLossUsd = $${v}`; }
      return `Command IGNORED: max daily loss ${cmd.value} out of range (0, 1000]`;
    }
    case 'setCooldownSec':
    case 'set-cooldown': {
      const v = num(cmd.value);
      if (v !== null && v >= 0 && v <= 3600) { mandate.cooldownSec = v; return `Command applied: cooldownSec = ${v}s`; }
      return `Command IGNORED: cooldown ${cmd.value} out of range [0, 3600]`;
    }
    case 'setMinConfidence': {
      const v = num(cmd.value);
      if (v !== null && v >= 0 && v <= 1) { mandate.minConfidence = v; return `Command applied: minConfidence = ${v}`; }
      return `Command IGNORED: minConfidence ${cmd.value} out of range [0, 1]`;
    }
    case 'setStopLossPct':
    case 'set-stop-loss': {
      const v = num(cmd.value);
      if (v !== null && v > 0 && v <= 50) { mandate.stopLossPct = v; return `Command applied: stopLossPct = ${v}%`; }
      return `Command IGNORED: stop-loss ${cmd.value} out of range (0, 50]`;
    }
    default:
      return `Command IGNORED: unknown action "${cmd.action}"`;
  }
}

export interface GuardResult { allowed: boolean; reason: string }

/**
 * Hard guardrail check. Order matters for the log: pause -> allowlist ->
 * mainnet -> size -> daily loss -> daily count -> cooldown -> confidence.
 */
export function checkTrade(
  signal: Signal,
  chain: 'testnet' | 'mainnet',
  mandate: Mandate,
  state: AgentState,
  nowMs: number,
): GuardResult {
  if (mandate.paused) return { allowed: false, reason: 'BLOCKED: trading is paused (mandate / chat UI command)' };
  const allowlist = chain === 'testnet' ? mandate.allowlistTestnet : mandate.allowlistMainnet;
  if (!allowlist.includes(signal.pair)) {
    return { allowed: false, reason: `BLOCKED: ${signal.pair} is not on the ${chain} allowlist` };
  }
  if (chain === 'mainnet' && !mandate.mainnetTradingEnabled) {
    return { allowed: false, reason: 'BLOCKED: mainnet trading is disabled in the mandate (read-only mode)' };
  }
  if (signal.sizeUsd > mandate.maxTradeUsd) {
    return { allowed: false, reason: `BLOCKED: size $${signal.sizeUsd} exceeds maxTradeUsd $${mandate.maxTradeUsd}` };
  }
  if (state.risk.dailyPnlUsdt <= -mandate.maxDailyLossUsd) {
    return { allowed: false, reason: `BLOCKED: daily loss limit hit (PnL $${state.risk.dailyPnlUsdt.toFixed(2)} <= -$${mandate.maxDailyLossUsd})` };
  }
  if (state.risk.tradesToday >= mandate.maxTradesPerDay) {
    return { allowed: false, reason: `BLOCKED: maxTradesPerDay ${mandate.maxTradesPerDay} reached` };
  }
  const last = state.lastTradeAtByPair[signal.pair];
  if (last) {
    const elapsedSec = (nowMs - new Date(last).getTime()) / 1000;
    if (elapsedSec < mandate.cooldownSec) {
      return { allowed: false, reason: `BLOCKED: cooldown — last ${signal.pair} trade ${Math.round(elapsedSec)}s ago, need ${mandate.cooldownSec}s` };
    }
  }
  if (signal.confidence < mandate.minConfidence) {
    return { allowed: false, reason: `BLOCKED: confidence ${signal.confidence.toFixed(2)} < minConfidence ${mandate.minConfidence}` };
  }
  return { allowed: true, reason: `ALLOWED: ${signal.pair} ${signal.direction} $${signal.sizeUsd} @ conf ${signal.confidence.toFixed(2)} — ${signal.reason}` };
}

/**
 * Stop-loss check on open positions: if a position's unrealized loss exceeds
 * stopLossPct, return a forced-exit (sell) signal for it. Exits bypass the
 * cooldown in the loop (they still pass the other guards).
 */
export function stopLossExits(positions: UiPosition[], mandate: Mandate): Signal[] {
  const exits: Signal[] = [];
  for (const pos of positions) {
    const costUsd = pos.baseAmount * pos.entryPriceUsdt;
    if (costUsd <= 0) continue;
    const lossPct = (pos.valueUsdt / costUsd - 1) * 100;
    if (lossPct <= -mandate.stopLossPct) {
      exits.push({
        pair: pos.pair,
        direction: 'sell',
        sizeUsd: pos.valueUsdt,
        confidence: 1,
        reason: `STOP-LOSS: ${pos.pair} position down ${lossPct.toFixed(2)}% (limit ${mandate.stopLossPct}%) — exiting ${pos.baseAmount.toFixed(4)} ${pos.baseSymbol}, value $${pos.valueUsdt.toFixed(2)} vs cost $${costUsd.toFixed(2)}`,
        source: 'stop-loss-exit',
        priceToken0PerToken1: pos.currentPriceUsdt,
        tokenIn: pos.baseSymbol,
        tokenOut: 'USDT',
      });
    }
  }
  return exits;
}

export const MAINNET_POOLS = MAINNET.pools;
