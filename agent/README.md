# Lana Trade Copilot — Agent Core

Guardrailed trading agent on HSKSwap testnet (chain 133) for the HSK Chain
Horizon Hackathon, Track 1 (AI Agent Trading). TypeScript + viem, no paid
services, no new secrets. All user-facing strings are in English.

## Run it

```bash
npm install

# Paper mode (default, safe): full loop, simulated execution only.
# No signing, no broadcast — logs the exact calldata that WOULD be sent.
npm run agent:paper
# Loop every 30s forever. Useful env overrides:
#   LOOP_SECONDS=10 AGENT_ITERATIONS=4 VERIFY_CYCLE=1 npm run agent:paper
#   VERIFY_CYCLE=1 runs one labelled demo cycle if no natural signal fires
#   (quiet testnet pools) so the pipeline can be proven end to end.

# Live mode (real testnet swaps). Refuses to start unless ALL hold:
#   1. LIVE_TRADING=1
#   2. agent/state/paper-verified.json exists (paper.ts writes it after a
#      full paper trade cycle)
#   3. TESTNET_PRIVATE_KEY present in .env
#   4. Wallet holds testnet HSK for gas (checked at startup)
LIVE_TRADING=1 npm run agent:live

# Typecheck
npx tsc --noEmit
```

## Layout

```
agent/src/
  chain/pool.ts       viem clients; slot0 + observe() 5m/30m TWAP for all
                      testnet pools; mainnet pools read-only. Decodes
                      sqrtPriceX96/tick with correct decimals (testnet USDT
                      is 18 decimals, not 6). Low observation cardinality
                      falls back gracefully (TWAP == spot, flagged degraded).
  chain/cex.ts        CoinGecko public API (ETH, BTC, HSK id
                      "hashkey-ecopoints"), 30s cache, never throws.
                      Binance is NOT used (451 geo-blocked from sandbox).
  signals/engine.ts   Deterministic signals, every one with a reason:
                      (a) TWAP crossover 5m vs 30m (spot-vs-5m fallback),
                      (b) spread vs CEX net of 0.30% fee + ~0.50% slippage
                      (mainnet ETH/BTC only — testnet WHSK is a mock token,
                      not pegged to real HSK, so no spread signal there),
                      (c) momentum over the in-memory snapshot history.
  guards/mandate.ts   HARD guardrails: max trade $5, max daily loss $20,
                      stop-loss 5% (forced exit, bypasses cooldown only),
                      300s cooldown, min confidence 0.55, max 20 trades/day,
                      allowlist = the 6 testnet pools, mainnet trading OFF.
                      Any violation blocks the trade with a logged reason.
  execution/swap.ts   ERC-20 approve (only if allowance insufficient) +
                      exactInputSingle on the testnet router; amountOutMinimum
                      from the TWAP quote minus slippage (default 1%).
                      Paper mode simulates + logs calldata, signs nothing.
  state/store.ts      agent/state/events.jsonl (UI-shaped event log) +
                      agent/state/state.json (web UI schema, v1 — positions,
                      portfolio/PnL in USDT, risk, pools, lastSignal,
                      decisions, trades), written atomically (temp + rename)
                      every tick. Only reuses a previous file when it was
                      written live by this loop; the scaffold mock sample is
                      discarded (web/src/sample.ts keeps the fallback copy).
  loop.ts             The ~30s loop shared by paper.ts and live.ts.
  paper.ts / live.ts  Entry points (see Run it).
  mandate.json        Mandate defaults (edit + restart, or use commands).
  commands.json       Runtime commands from the chat UI, polled each tick
                      (see web/README.md): pause | resume | set-stop-loss |
                      set-max-trade-size | set-max-daily-loss | set-cooldown.
  util.ts             Tiny .env loader, time/format helpers.
```

## Mandate defaults (`mandate.json`)

| Setting | Default |
|---|---|
| maxTradeUsd | $5 |
| maxDailyLossUsd | $20 |
| stopLossPct | 5% (forced exit) |
| cooldownSec | 300s |
| minConfidence | 0.55 |
| slippageBps | 100 (1%) |
| maxTradesPerDay | 20 |
| mainnetTradingEnabled | false (mainnet is read-only) |

## State files (generated, not committed)

- `agent/state/state.json` — UI-readable snapshot (see `web/src/types.ts`).
- `agent/state/events.jsonl` — append-only event log.
- `agent/state/paper-verified.json` — written after the first full paper
  trade cycle; live mode requires it.

## Known facts / edge cases

- CoinGecko HSK id is `hashkey-ecopoints` (`hashkey-platform-token` does not
  exist). At verification: ETH $1,654, BTC $59,698, HSK $0.0800.
- Only USDT/WHSK has observation cardinality 16; the other five testnet
  pools have cardinality 1, so their TWAP equals spot (flagged degraded).
  Mainnet USDT/WBTC also has cardinality 1.
- Testnet pools are quiet (no swaps): TWAP5 == TWAP30 == spot, momentum
  0.00%, so no natural signal fires in a short run — `VERIFY_CYCLE=1`
  proves the pipeline with one labelled demo cycle instead.
- Testnet mock prices are NOT pegged to real assets: USDT/WHSK implies
  1 WHSK ≈ 54.2 USDT (vs real HSK $0.08); USDC/WHSK implies 1 WHSK ≈
  $0.0026. The mainnet USDT/WHSK pool implies 1 WHSK ≈ $0.0794, matching
  CoinGecko — a good sanity check that the price decoding is right.
- Non-stable pairs are cross-priced in USDT via the WHSK numeraire
  (SWAP1 ≈ $0.335, TT1 ≈ $3.14, TT2 ≈ $1.04 at verification).
- Test wallet `0x6b52321A10BEEea49A0909aED976A378bc13F43B` is UNFUNDED —
  live mode refuses until the faucet funds it. Never deploy to mainnet
  from this agent; never print or commit `TESTNET_PRIVATE_KEY`.
