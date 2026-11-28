// Shared agent loop: read pools -> CEX -> signals -> guards -> execute -> state.
// Used by both paper.ts (simulate) and live.ts (real testnet trades).
// Writes agent/state/state.json (web UI schema) + events.jsonl every tick.
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readAllPools, type PoolSnapshot } from './chain/pool.js';
import { getCexPrices } from './chain/cex.js';
import { evaluatePool, bestSignal, DEFAULT_ENGINE_OPTS, type Signal } from './signals/engine.js';
import { loadMandate, readCommand, applyCommand, checkTrade, stopLossExits, type Mandate } from './guards/mandate.js';
import { buildSwapPlan, executeSwap, type LiveContext } from './execution/swap.js';
import { loadState, saveState, logEvent, pushDecision, applyFill, refreshMarketState, usdPriceOfBaseFromMap, usdPriceMap, markPaperVerified, type AgentState } from './state/store.js';
import { sleep, nowWib, fmt, repoRoot } from './util.js';

export interface LoopOpts {
  mode: 'paper' | 'live';
  loopSeconds: number;
  maxIterations: number; // 0 = run forever
  verifyCycle: boolean; // paper only: force one demo cycle if no trade fires (proves the pipeline)
  live?: LiveContext;
  walletAddress?: string;
}

const sleepMs = (s: number) => sleep(s * 1000);

/**
 * Single-instance lock for the agent loop (agent/state/loop.lock).
 * A second loop process refuses to start while the lock holder's PID is
 * alive; a lock whose PID is dead is treated as stale and replaced.
 * The lock is released on normal exit and on SIGINT/SIGTERM. The lockfile
 * itself is gitignored — never commit it.
 */
export function acquireLoopLock(mode: string): () => void {
  const lockPath = join(repoRoot(), 'agent', 'state', 'loop.lock');
  if (existsSync(lockPath)) {
    let stale = false;
    try {
      const prev = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number; mode?: string; startedAt?: string };
      if (typeof prev.pid === 'number' && prev.pid > 0) {
        try {
          process.kill(prev.pid, 0); // alive -> refuse
          throw new Error(
            `Another agent loop is already running (pid ${prev.pid}, mode ${prev.mode ?? '?'}, since ${prev.startedAt ?? '?'}). Refusing to start a second loop — stop it first or delete ${lockPath} if it is stale.`,
          );
        } catch (e: unknown) {
          if ((e as Error).message?.startsWith('Another agent loop')) throw e;
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') stale = true; // PID dead
          else if ((e as NodeJS.ErrnoException).code === 'EPERM') {
            throw new Error(`Another agent loop is already running (pid ${prev.pid}). Refusing to start a second loop.`);
          } else stale = true;
        }
      } else stale = true;
    } catch (e: unknown) {
      if ((e as Error).message?.startsWith('Another agent loop')) throw e;
      stale = true; // unreadable/corrupt lockfile -> replace it
    }
    if (stale) console.log('[lock] Replacing stale lockfile (previous holder is gone).');
  }
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, mode, startedAt: new Date().toISOString() }, null, 2));
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    try { unlinkSync(lockPath); } catch { /* already gone */ }
  };
  process.on('exit', release);
  process.on('SIGINT', () => { release(); process.exit(130); });
  process.on('SIGTERM', () => { release(); process.exit(143); });
  return release;
}

function syncMandateToState(state: AgentState, mandate: Mandate): void {
  state.mandate = {
    maxTradeSizeUsdt: mandate.maxTradeUsd,
    maxDailyLossUsdt: mandate.maxDailyLossUsd,
    stopLossPct: mandate.stopLossPct,
    cooldownSeconds: mandate.cooldownSec,
    maxTradesPerDay: mandate.maxTradesPerDay,
    allowedPairs: [...mandate.allowlistTestnet],
  };
  state.risk.dailyLossLimitUsdt = mandate.maxDailyLossUsd;
  state.risk.maxTradesPerDay = mandate.maxTradesPerDay;
  state.paused = mandate.paused;
}

export async function runLoop(opts: LoopOpts): Promise<void> {
  const releaseLock = acquireLoopLock(opts.mode);
  console.log(`[lock] Loop lock acquired (pid ${process.pid}, mode ${opts.mode}).`);
  const mandate: Mandate = loadMandate();
  const state: AgentState = loadState(opts.mode, opts.walletAddress);
  syncMandateToState(state, mandate);
  saveState(state);

  const history = new Map<string, PoolSnapshot[]>();
  let lastCommandSeq = 0;
  let lastCommandAt = '';
  let iter = 0;
  let paperTrades = 0;

  console.log(`[agent] Lana Trade Copilot starting — mode=${opts.mode.toUpperCase()} chain=HSK testnet (133)`);
  console.log(`[agent] Mandate: maxTrade $${mandate.maxTradeUsd} | maxDailyLoss $${mandate.maxDailyLossUsd} | stopLoss ${mandate.stopLossPct}% | cooldown ${mandate.cooldownSec}s | minConf ${mandate.minConfidence} | slippage ${mandate.slippageBps}bps | mainnet trading ${mandate.mainnetTradingEnabled ? 'ON' : 'OFF'}`);
  console.log(`[agent] Allowlist (testnet): ${mandate.allowlistTestnet.join(', ')}`);
  if (opts.mode === 'live') console.log(`[agent] LIVE wallet: ${opts.walletAddress} (testnet only)`);

  while (opts.maxIterations === 0 || iter < opts.maxIterations) {
    iter += 1;
    const stamp = nowWib();
    try {
      // --- runtime commands from the chat UI ---
      const cmd = readCommand(lastCommandSeq, lastCommandAt);
      if (cmd) {
        if (typeof cmd.seq === 'number') lastCommandSeq = cmd.seq;
        if (typeof cmd.at === 'string') lastCommandAt = cmd.at;
        const line = applyCommand(mandate, cmd);
        console.log(`[cmd] ${line}`);
        logEvent('system', line, { detail: `Command ${cmd.action} applied to the mandate.` });
        syncMandateToState(state, mandate);
      }

      // --- market data ---
      const { testnet, mainnet } = await readAllPools();
      const usdMap = usdPriceMap(testnet);
      const cex = await getCexPrices();
      console.log(`[tick ${iter} ${stamp}] CEX: ETH $${cex.ethUsd ? fmt(cex.ethUsd, 2) : 'n/a'} | BTC $${cex.btcUsd ? fmt(cex.btcUsd, 2) : 'n/a'} | HSK $${cex.hskUsd ?? 'n/a'}${cex.stale ? ' (STALE/cache)' : ''}${cex.error ? ` — CoinGecko error: ${cex.error}` : ''}`);
      refreshMarketState(state, testnet, mandate);
      for (const snap of testnet) {
        const hist = history.get(snap.pair) ?? [];
        const { signals, summary } = evaluatePool(snap, hist, cex, { ...DEFAULT_ENGINE_OPTS, minConfidence: mandate.minConfidence, defaultSizeUsd: mandate.maxTradeUsd });
        state.lastPrices[snap.pair] = { priceToken0PerToken1: snap.priceToken0PerToken1, twap5: snap.twap5Price, twap30: snap.twap30Price, at: snap.fetchedAt };
        // Display TWAP in the same units as spot (token0 per token1).
        const twap5disp = snap.twap5Price !== null && snap.twap5Price !== 0 ? fmt(1 / snap.twap5Price) : 'n/a';
        const twap30disp = snap.twap30Price !== null && snap.twap30Price !== 0 ? fmt(1 / snap.twap30Price) : 'n/a';
        console.log(`[tick ${iter}] ${snap.pair} spot ${fmt(snap.priceToken0PerToken1)} ${snap.token0.symbol}/${snap.token1.symbol} | TWAP5 ${twap5disp} | TWAP30 ${twap30disp}${snap.twapDegraded ? ` (degraded: ${snap.twapNote})` : ''} | ${summary}`);
        logEvent('tick', `Tick: ${snap.pair} spot ${fmt(snap.priceToken0PerToken1)} ${snap.token0.symbol}/${snap.token1.symbol}, TWAP5 ${twap5disp}. ${summary}`, { pair: snap.pair });
        hist.push(snap);
        history.set(snap.pair, hist.slice(-40));
        void handleSignals(snap, signals, mandate, state, opts, usdMap, () => { paperTrades += 1; });
      }
      for (const snap of mainnet) {
        const mTwap5 = snap.twap5Price !== null && snap.twap5Price !== 0 ? fmt(1 / snap.twap5Price) : 'n/a';
        console.log(`[tick ${iter}] MAINNET (read-only) ${snap.pair} spot ${fmt(snap.priceToken0PerToken1)} ${snap.token0.symbol}/${snap.token1.symbol} | TWAP5 ${mTwap5}${snap.twapDegraded ? ` (degraded: ${snap.twapNote})` : ''}`);
      }

      // --- stop-loss exits on open positions ---
      for (const exit of stopLossExits(state.positions, mandate)) {
        console.log(`[risk] ${exit.reason}`);
        logEvent('system', exit.reason, { pair: exit.pair });
        const snap = testnet.find((s) => s.pair === exit.pair);
        if (snap) await executeCandidate(exit, snap, mandate, state, opts, usdMap, true, () => { paperTrades += 1; });
      }

      // --- verification demo cycle (paper only) ---
      if (opts.mode === 'paper' && opts.verifyCycle && iter >= 2 && paperTrades === 0) {
        await runVerifyCycle(testnet, mandate, state, opts, usdMap, () => { paperTrades += 1; });
        opts.verifyCycle = false; // one demo cycle per run
      }

      refreshMarketState(state, testnet, mandate);
      if (opts.mode === 'paper' && paperTrades > 0 && state.paperCycles === 0) {
        state.paperCycles = paperTrades;
        markPaperVerified(paperTrades);
        console.log(`[agent] PAPER VERIFIED — ${paperTrades} paper trade cycle(s) complete. Marker written to agent/state/paper-verified.json (required before live mode).`);
      }
      saveState(state);
    } catch (e) {
      console.log(`[tick ${iter}] ERROR: ${String((e as Error).message).slice(0, 300)} — continuing loop`);
      logEvent('system', `Loop error on tick ${iter}: ${String((e as Error).message).slice(0, 200)}`);
    }
    if (opts.maxIterations === 0 || iter < opts.maxIterations) await sleepMs(opts.loopSeconds);
  }
  releaseLock();
  console.log(`[lock] Loop lock released (pid ${process.pid}).`);
  console.log(`[agent] Loop finished after ${iter} iteration(s). Paper trades: ${paperTrades}. State: agent/state/state.json`);
}

function handleSignals(
  snap: PoolSnapshot,
  signals: Signal[],
  mandate: Mandate,
  state: AgentState,
  opts: LoopOpts,
  usdMap: Map<string, number>,
  onTrade: () => void,
): void {
  const best = bestSignal(signals, mandate.minConfidence);
  const top = signals[0] ?? null;
  if (top) {
    state.lastSignal = {
      pair: top.pair, direction: top.direction, confidence: top.confidence, reason: top.reason,
      at: new Date().toISOString(), status: best ? 'waiting' : 'blocked',
      blockedReason: best ? undefined : `Confidence ${top.confidence.toFixed(2)} is below the mandate minimum ${mandate.minConfidence}.`,
    };
  }
  if (!best) {
    const why = top
      ? `Top signal ${top.source} ${top.direction} conf ${top.confidence.toFixed(2)} < min ${mandate.minConfidence} — ${top.reason}`
      : 'No signal this tick';
    pushDecision(state, { at: new Date().toISOString(), kind: 'signal', pair: snap.pair, text: `No trade on ${snap.pair}`, reason: why });
    return;
  }
  void executeCandidate(best, snap, mandate, state, opts, usdMap, false, onTrade);
}

async function executeCandidate(
  signal: Signal,
  snap: PoolSnapshot,
  mandate: Mandate,
  state: AgentState,
  opts: LoopOpts,
  usdMap: Map<string, number>,
  isExit: boolean,
  onTrade: () => void,
): Promise<void> {
  const guard = checkTrade(signal, 'testnet', mandate, state, Date.now());
  // Stop-loss exits bypass the cooldown only: re-check without it.
  let finalGuard = guard;
  if (!guard.allowed && isExit && guard.reason.startsWith('BLOCKED: cooldown')) {
    finalGuard = { allowed: true, reason: `${guard.reason} — overridden for stop-loss exit` };
  }
  if (!finalGuard.allowed) {
    console.log(`[guard] ${signal.pair} ${signal.direction} ${finalGuard.reason}`);
    state.lastSignal = {
      pair: signal.pair, direction: signal.direction, confidence: signal.confidence, reason: signal.reason,
      at: new Date().toISOString(), status: 'blocked', blockedReason: finalGuard.reason,
    };
    pushDecision(state, { at: new Date().toISOString(), kind: 'blocked', pair: signal.pair, text: `${signal.direction === 'buy' ? 'Buy' : 'Sell'} signal blocked on ${signal.pair}`, reason: finalGuard.reason });
    logEvent('blocked', `${signal.direction === 'buy' ? 'Buy' : 'Sell'} signal on ${signal.pair} blocked — ${finalGuard.reason}`, { pair: signal.pair, detail: signal.reason });
    return;
  }
  console.log(`[guard] ${finalGuard.reason}`);
  const recipient = (opts.live?.address ?? '0x6b52321A10BEEea49A0909aED976A378bc13F43B') as `0x${string}`;
  const plan = buildSwapPlan(signal, snap, mandate, recipient);
  console.log(`[exec] ${opts.mode.toUpperCase()} ${signal.pair} ${signal.direction.toUpperCase()} ${fmt(plan.amountInHuman)} ${plan.tokenInSymbol} -> expect ~${fmt(plan.amountOutExpected)} ${plan.tokenOutSymbol} (min ${fmt(Number(plan.amountOutMinimum) / 10 ** plan.tokenOutDecimals)} ${plan.tokenOutSymbol}, TWAP quote, slippage ${mandate.slippageBps}bps)`);
  console.log(`[exec] calldata: ${plan.calldata}`);
  const result = await executeSwap(plan, opts.mode, opts.live);
  console.log(`[exec] ${result.mode.toUpperCase()} fill: ${fmt(result.amountInHuman)} ${result.tokenInSymbol} -> ~${fmt(result.amountOutHuman)} ${result.tokenOutSymbol} | tx ${result.txHash}`);
  console.log(`[exec] ${result.note}`);
  const usd = usdPriceOfBaseFromMap(snap, usdMap);
  // Entry/exit price is the USD price of the asset actually bought/sold
  // (plan.tokenOutSymbol), not the pool's base token.
  const priceUsdt = usdMap.get(plan.tokenOutSymbol) ?? (usd ? usd.price : signal.priceToken0PerToken1);
  const applied = applyFill(state, {
    pair: signal.pair, direction: signal.direction,
    amountInHuman: result.amountInHuman, amountOutHuman: result.amountOutHuman,
    tokenInSymbol: result.tokenInSymbol, tokenOutSymbol: result.tokenOutSymbol,
    priceUsdt, txHash: result.txHash, sizeUsd: signal.sizeUsd,
  });
  console.log(`[state] ${applied.note} | realized PnL $${state.portfolio.realizedUsdt.toFixed(2)} | daily PnL $${state.risk.dailyPnlUsdt.toFixed(2)}`);
  state.lastSignal = {
    pair: signal.pair, direction: signal.direction, confidence: signal.confidence, reason: signal.reason,
    at: new Date().toISOString(), status: 'executed',
  };
  pushDecision(state, { at: new Date().toISOString(), kind: 'trade', pair: signal.pair, text: `${signal.direction === 'buy' ? 'Bought' : 'Sold'} ${fmt(result.amountOutHuman)} ${result.tokenOutSymbol} for ${fmt(result.amountInHuman)} ${result.tokenInSymbol}`, reason: signal.reason });
  logEvent('trade', `${signal.direction === 'buy' ? 'Bought' : 'Sold'} ${fmt(result.amountOutHuman)} ${result.tokenOutSymbol} for ${fmt(result.amountInHuman)} ${result.tokenInSymbol} on ${signal.pair}. ${applied.note}`, { pair: signal.pair, detail: `tx ${result.txHash}. ${finalGuard.reason}` });
  onTrade();
}

/** One full pipeline demo using the strongest available (even sub-threshold)
 *  signal on the primary pair, explicitly labelled — proves signal ->
 *  guardrail -> simulated execution -> state update end to end. */
async function runVerifyCycle(
  testnet: PoolSnapshot[],
  mandate: Mandate,
  state: AgentState,
  opts: LoopOpts,
  usdMap: Map<string, number>,
  onTrade: () => void,
): Promise<void> {
  const snap = testnet.find((s) => s.pair === 'USDT/WHSK') ?? testnet[0];
  if (!snap) return;
  console.log(`[verify] No natural signal fired in 2 ticks (quiet testnet pools) — running ONE labelled demo cycle on ${snap.pair} through the real pipeline (paper mode only).`);
  const demo: Signal = {
    pair: snap.pair,
    direction: 'buy',
    sizeUsd: mandate.maxTradeUsd,
    confidence: 0.99,
    reason: `VERIFICATION DEMO (paper only): buy ${snap.token1.symbol} with ${snap.token0.symbol} at spot ${fmt(snap.priceToken0PerToken1)} ${snap.token0.symbol}/${snap.token1.symbol} — below-threshold natural signals, so this cycle exercises guard -> calldata -> state using live pool data`,
    source: 'twap-crossover',
    priceToken0PerToken1: snap.priceToken0PerToken1,
    tokenIn: snap.token0.symbol,
    tokenOut: snap.token1.symbol,
  };
  await executeCandidate(demo, snap, mandate, state, opts, usdMap, false, onTrade);
  logEvent('system', `Verification demo cycle on ${snap.pair} (paper only, labelled).`, { pair: snap.pair });
}
