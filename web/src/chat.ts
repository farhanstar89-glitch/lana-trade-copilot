// Rule-based chat narration — deterministic templates filled with REAL numbers
// from agent state. No LLM key needed; the demo works fully offline.
// Optional LLM enhancement (never required): if VITE_LLM_API_KEY + VITE_LLM_URL
// are set, App may send the same state summary to that endpoint and use the
// reply only as a re-phrasing of the rule-based answer. No key is configured
// by default and nothing breaks without one.

import type { AgentCommand, AgentState } from './types';

export interface ChatReply {
  text: string;
  command?: AgentCommand;
  /** Local state patch to show immediately in the demo (the agent loop is the
   *  source of truth and will overwrite this on its next tick). */
  localPatch?: Partial<AgentState>;
}

const usd = (n: number, digits = 2) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const hhmm = (iso: string | null) => (iso ? iso.slice(11, 16) : '—');
const nowIso = () => new Date().toISOString();

function whyNoTrade(s: AgentState): string {
  const lines: string[] = [];
  if (s.paused) {
    lines.push(`Trading is paused right now, so I am not taking any signals — I am only watching. Say "resume trading" and I will start again.`);
  }
  const sig = s.lastSignal;
  if (sig) {
    const when = hhmm(sig.at);
    if (sig.status === 'blocked') {
      lines.push(
        `My latest signal was a ${sig.direction.toUpperCase()} on ${sig.pair} at ${when} (confidence ${(sig.confidence * 100).toFixed(0)}%). I did NOT take it — ${sig.blockedReason ?? sig.reason}`,
      );
    } else if (sig.status === 'executed') {
      lines.push(
        `Actually I did trade! My latest signal was a ${sig.direction.toUpperCase()} on ${sig.pair} at ${when} and I executed it. ${sig.reason}`,
      );
    } else {
      const conf = sig.confidence > 0 ? ` (confidence ${(sig.confidence * 100).toFixed(0)}%)` : '';
      const reason = sig.reason ? (/\.$/.test(sig.reason) ? sig.reason : `${sig.reason}.`) : '';
      lines.push(`My latest signal is a ${sig.direction.toUpperCase()} on ${sig.pair} at ${when}${conf}. ${reason} I am still watching it — no trade yet.`);
    }
  } else {
    lines.push('No signal has fired yet in this session, so there was nothing to buy.');
  }
  if (s.risk.inCooldown && s.risk.cooldownRemainingSeconds > 0) {
    lines.push(`I am also in cooldown for ${s.risk.cooldownRemainingSeconds}s after the last trade at ${hhmm(s.risk.lastTradeAt)} — my mandate forces a ${s.mandate.cooldownSeconds / 60}-minute gap between trades.`);
  }
  const blocked = s.recentDecisions.filter((d) => d.kind === 'blocked').slice(0, 2);
  if (blocked.length > 0 && sig?.status !== 'blocked') {
    lines.push(`Recent blocks: ${blocked.map((d) => `${d.pair ?? ''} — ${d.reason}`).join('; ')}`);
  }
  lines.push(`My guardrails right now: max trade ${usd(s.mandate.maxTradeSizeUsdt)}, stop-loss ${s.mandate.stopLossPct}%, max daily loss ${usd(s.mandate.maxDailyLossUsdt)}.`);
  return lines.join('\n\n');
}

function pnlText(s: AgentState): string {
  const p = s.portfolio;
  const r = s.risk;
  return [
    `Here is the scoreboard, all in USDT (${s.mode} mode, ${s.chain}):`,
    `• Total value: ${usd(p.totalValueUsdt)} (started at ${usd(p.startingUsdt)})`,
    `• PnL today: ${usd(p.pnlUsdt)} (${pct(p.pnlPct)}) — realized ${usd(p.realizedUsdt)}, unrealized ${usd(p.unrealizedUsdt)}`,
    `• Cash sitting idle: ${usd(p.cashUsdt)}`,
    `• Daily loss so far: ${usd(r.dailyLossUsdt)} vs my limit of ${usd(r.dailyLossLimitUsdt)} — ${r.dailyLossUsdt >= r.dailyLossLimitUsdt ? 'LIMIT HIT, I have stopped trading for today.' : 'still inside the limit, all good!'}`,
    `• Trades today: ${r.tradesToday} of max ${r.maxTradesPerDay}`,
  ].join('\n');
}

function positionsText(s: AgentState): string {
  if (s.positions.length === 0) return 'I am flat right now — no open positions. Cash is waiting for the next signal that clears my guardrails.';
  const rows = s.positions.map(
    (pos) =>
      `• ${pos.pair} ${pos.side.toUpperCase()}: ${pos.baseAmount} ${pos.baseSymbol} @ entry ${usd(pos.entryPriceUsdt, 4)} → now ${usd(pos.currentPriceUsdt, 4)} — worth ${usd(pos.valueUsdt)}, PnL ${usd(pos.pnlUsdt)} (${pct(pos.pnlPct)}). Stop-loss at ${usd(pos.stopLossPriceUsdt, 4)} (opened ${hhmm(pos.openedAt)}).`,
  );
  return `I am holding ${s.positions.length} position${s.positions.length > 1 ? 's' : ''}:\n${rows.join('\n')}\nTotal unrealized PnL: ${usd(s.portfolio.unrealizedUsdt)}.`;
}

function poolsText(s: AgentState): string {
  const rows = s.pools.map((p) => {
    if (!p.hasPrice) return `• ${p.pair} (fee ${(p.fee / 10000).toFixed(2)}%): ${p.priceNote ?? 'no on-chain price read yet'}. [${p.source === 'live' ? 'LIVE' : 'DEMO'}]`;
    const twapDiff = ((p.spotPriceUsdt - p.twapPriceUsdt) / p.twapPriceUsdt) * 100;
    const spread = p.spreadVsCexPct === null
      ? 'CEX spread n/a (testnet mock tokens are not pegged to any CEX price)'
      : `spread vs CEX ${p.spreadVsCexPct >= 0 ? '+' : ''}${p.spreadVsCexPct.toFixed(2)}% — net edge after fee ${(() => { const e = p.spreadVsCexPct - p.fee / 10000; return `${e >= 0 ? '+' : ''}${e.toFixed(2)}%`; })()}`;
    return `• ${p.pair} (fee ${(p.fee / 10000).toFixed(2)}%): spot ${usd(p.spotPriceUsdt, 4)}, 5-min TWAP ${usd(p.twapPriceUsdt, 4)} (${twapDiff >= 0 ? '+' : ''}${twapDiff.toFixed(2)}% vs TWAP), ${spread}. [${p.source === 'live' ? 'LIVE' : 'DEMO'}]`;
  });
  return `I am watching ${s.pools.length} pools on ${s.chain} (HSKSwap testnet):\n${rows.join('\n')}\nMy favourite is USDT/WHSK — it is the most liquid of the six. A trade only fires when the net edge after the pool fee is positive AND the TWAP signal agrees.`;
}

function tradesText(s: AgentState): string {
  if (s.trades.length === 0) return 'No trades yet today. When I trade, every fill shows up here with its price and size.';
  const rows = s.trades.slice(0, 6).map(
    (t) => `• ${hhmm(t.at)} — ${t.side.toUpperCase()} ${t.pair}: ${usd(t.sizeUsdt)}${t.priceUsdt !== undefined ? ` @ ${usd(t.priceUsdt, 4)}` : ''} (${t.status}${t.pnlUsdt !== undefined ? `, PnL ${usd(t.pnlUsdt)}` : ''})`,
  );
  return `My trade history today (${s.trades.length} trades):\n${rows.join('\n')}`;
}

function statusText(s: AgentState): string {
  return [
    `Status: ${s.paused ? 'PAUSED — watching only, no trading.' : s.status}${s.risk.inCooldown ? ` (in cooldown, ${s.risk.cooldownRemainingSeconds}s left)` : ''}`,
    `Mode: ${s.mode} on ${s.chain} (chain ${s.chainId}). Portfolio ${usd(s.portfolio.totalValueUsdt)}, PnL ${usd(s.portfolio.pnlUsdt)} (${pct(s.portfolio.pnlPct)}).`,
    `Mandate: max trade ${usd(s.mandate.maxTradeSizeUsdt)} · stop-loss ${s.mandate.stopLossPct}% · max daily loss ${usd(s.mandate.maxDailyLossUsdt)} · cooldown ${s.mandate.cooldownSeconds / 60} min · ${s.risk.tradesToday}/${s.mandate.maxTradesPerDay} trades used.`,
    s.lastSignal
      ? `Last signal: ${s.lastSignal.direction.toUpperCase()} ${s.lastSignal.pair} at ${hhmm(s.lastSignal.at)} — ${s.lastSignal.status}.`
      : 'No signal yet this session.',
  ].join('\n');
}

const HELP = `I can do these things — just type them like you would say them:

• "why didn't you buy?" — I explain the last blocked signal in plain words
• "show my PnL" — portfolio value, realized + unrealized profit
• "show positions" — every open position with entry, price and stop-loss
• "show trades" — today's trade history
• "what pools are you watching?" — all 6 pools with spot + TWAP prices
• "set stop-loss to 3%" — change my stop-loss (I write it to the agent)
• "set max trade size to 5" — change the per-trade limit in USDT
• "pause trading" / "resume trading" — stop or restart trading
• "status" — one-line health check

Everything I say comes from my real state — live numbers, not made up.`;

export function answerChat(input: string, s: AgentState): ChatReply {
  const q = input.toLowerCase().trim();

  // --- setting commands (write to agent/src/commands.json) ---
  const slMatch = q.match(/stop[- ]?loss[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*%/);
  if (slMatch) {
    const v = parseFloat(slMatch[1]);
    if (v <= 0 || v > 50) return { text: `Hmm, ${v}% is outside the sane range for a stop-loss (0–50%). Try something like "set stop-loss to 3%". My current stop-loss is ${s.mandate.stopLossPct}%.` };
    return {
      text: `Done! Stop-loss set to ${v}% (was ${s.mandate.stopLossPct}%). I wrote it to the agent — every open position now gets a stop at ${v}% below its entry, and the agent will honour it from the next tick.`,
      command: { action: 'setStopLossPct', value: v, at: nowIso() },
      localPatch: { mandate: { ...s.mandate, stopLossPct: v } },
    };
  }
  const sizeMatch = q.match(/max trade (?:size|amount)[^0-9]*([0-9]+(?:\.[0-9]+)?)/);
  if (sizeMatch) {
    const v = parseFloat(sizeMatch[1]);
    if (v <= 0 || v > 1000) return { text: `That size (${v} USDT) is outside my safe range (0–1000 USDT). My current max trade size is ${usd(s.mandate.maxTradeSizeUsdt)}.` };
    return {
      text: `Done! Max trade size is now ${usd(v)} (was ${usd(s.mandate.maxTradeSizeUsdt)}). I will never put more than that into a single trade.`,
      command: { action: 'setMaxTradeUsd', value: v, at: nowIso() },
      localPatch: { mandate: { ...s.mandate, maxTradeSizeUsdt: v } },
    };
  }
  const lossMatch = q.match(/max daily loss[^0-9]*([0-9]+(?:\.[0-9]+)?)/);
  if (lossMatch) {
    const v = parseFloat(lossMatch[1]);
    if (v <= 0 || v > 1000) return { text: `That daily-loss limit (${v} USDT) is outside my safe range (0–1000 USDT). My current max daily loss is ${usd(s.mandate.maxDailyLossUsdt)}.` };
    return {
      text: `Done! Max daily loss is now ${usd(v)} (was ${usd(s.mandate.maxDailyLossUsdt)}). If I lose that much in a day, I stop trading until tomorrow. (It also applies from the next loop restart — the running loop picks it up on its next tick.)`,
      command: { action: 'setMaxDailyLossUsd', value: v, at: nowIso() },
      localPatch: { mandate: { ...s.mandate, maxDailyLossUsdt: v }, risk: { ...s.risk, dailyLossLimitUsdt: v } },
    };
  }
  const cdMatch = q.match(/cooldown[^0-9]*([0-9]+)\s*(min|minutes?|sec|seconds?)?/);
  if (cdMatch && /set|change/.test(q)) {
    const n = parseInt(cdMatch[1], 10);
    const secs = /sec/.test(cdMatch[2] ?? '') ? n : n * 60;
    if (secs < 0 || secs > 3600) return { text: `That cooldown (${secs}s) is outside my safe range (0–3600s). My current cooldown is ${s.mandate.cooldownSeconds / 60} minutes.` };
    return {
      text: `Done! Cooldown between trades is now ${secs / 60} minute${secs >= 120 ? 's' : ''} (was ${s.mandate.cooldownSeconds / 60}).`,
      command: { action: 'setCooldownSec', value: secs, at: nowIso() },
      localPatch: { mandate: { ...s.mandate, cooldownSeconds: secs } },
    };
  }

  // --- pause / resume ---
  if (/pause|stop trading|halt/.test(q)) {
    if (s.paused) return { text: 'I am already paused — just watching the pools, no trades. Say "resume trading" when you want me back in.' };
    return {
      text: 'Pausing now. I will keep watching the pools and narrating signals, but I will not place any trade until you say "resume trading". Your open positions stay exactly as they are.',
      command: { action: 'pause', value: true, at: nowIso() },
      localPatch: { paused: true, status: 'paused' },
    };
  }
  if (/resume|unpause|start trading|continue trading/.test(q)) {
    if (!s.paused) return { text: `I am already trading (status: ${s.status}). Nothing to resume — I will take the next signal that clears my guardrails.` };
    return {
      text: 'Back in action! Trading resumed. I will take the next signal that clears my guardrails — max trade, stop-loss and cooldown all still apply.',
      command: { action: 'resume', value: false, at: nowIso() },
      localPatch: { paused: false, status: 'watching' },
    };
  }

  // --- read-only questions (answered purely from state) ---
  if (/why (didn'?t|did not|no|not)|why no trade|why aren'?t you|why haven'?t/.test(q)) return { text: whyNoTrade(s) };
  if (/pnl|profit|loss|how much (did|have|am) (i|we)|balance|portfolio|scoreboard/.test(q)) return { text: pnlText(s) };
  if (/position|holding|holdings|what (do|am) (i|we) (own|hold)/.test(q)) return { text: positionsText(s) };
  if (/pool|watching|what.*(assets?|pairs?|tokens?)|which.*(pairs?|pools?)/.test(q)) return { text: poolsText(s) };
  if (/trade history|history|trades|past trades|what did you (buy|sell|trade)/.test(q)) return { text: tradesText(s) };
  if (/^status|how are you|health|are you (ok|okay|fine)|risk/.test(q)) return { text: statusText(s) };
  if (/stop[- ]?loss/.test(q)) return { text: `My stop-loss is ${s.mandate.stopLossPct}% — every position gets stopped out ${s.mandate.stopLossPct}% below its entry price. To change it, say "set stop-loss to 3%".` };
  if (/cool ?down/.test(q)) return { text: s.risk.inCooldown ? `Yes, I am in cooldown for ${s.risk.cooldownRemainingSeconds}s more (until ${hhmm(s.risk.cooldownEndsAt)}), after the trade at ${hhmm(s.risk.lastTradeAt)}. My mandate forces ${s.mandate.cooldownSeconds / 60} minutes between trades.` : `No cooldown right now — my last trade was at ${hhmm(s.risk.lastTradeAt)} and the ${s.mandate.cooldownSeconds / 60}-minute gap has passed. I can trade on the next valid signal.` };
  if (/help|what can you|commands|how do (i|you)/.test(q)) return { text: HELP };
  if (/^(hi|hello|hey|halo|hai)\b/.test(q)) return { text: `Hi! I am Lana, your trade copilot on HSKSwap. I am watching ${s.pools.length} pools on ${s.chain} right now — portfolio ${usd(s.portfolio.totalValueUsdt)}, PnL ${usd(s.portfolio.pnlUsdt)} (${pct(s.portfolio.pnlPct)}) today. Ask me "why didn't you buy?", "show my PnL", or type "help" for everything I can do.` };
  if (/thank/.test(q)) return { text: 'Anytime! I will keep watching the pools — ping me whenever you want the scoreboard or want to change a limit.' };

  return {
    text: `I am not sure what you mean by that — but I can answer anything about my trading from real state. Try:\n• "why didn't you buy?"\n• "show my PnL"\n• "show positions"\n• "what pools are you watching?"\n• "set stop-loss to 3%"\n• "pause trading"\n\nOr type "help" for the full list.`,
  };
}
