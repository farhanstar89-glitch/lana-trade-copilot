# Lana Trade Copilot — Web Dashboard

Chat-first dashboard for the HSK Chain Horizon Hackathon (Track 1). Lana theme:
pink (`#ff8fb3` / `#ffb6d5`), soft rounded cards, original CSS/SVG avatar only —
**no real photos of anyone**.

## Run it

```bash
# from the repo root
npm install

# 1. Dashboard only (uses the bundled sample state, labelled DEMO)
npm run web:dev        # → http://127.0.0.1:5173

# 2. Full demo: dashboard + live agent state (recommended)
npm run agent:paper    # in one terminal — writes agent/state/state.json every tick
npm run web:dev        # in another terminal — flips to LIVE within 2s

# Production build + typecheck
npm run web:build      # also available as: npm run build
npm run web:preview    # serves the build (falls back to bundled DEMO sample —
                       # the dev-server API below only exists under `web:dev`)
```

## How data flows

```
agent loop (paper.ts / live.ts) ──writes every tick──▶ agent/state/state.json
                                                    └▶ agent/state/events.jsonl
Vite dev server (web/vite.config.ts) ──GET /api/state──▶ state.json
                                     ──GET /api/events─▶ events.jsonl
                                     ──POST /api/commands──▶ agent/src/commands.json
UI polls /api/state + /api/events every 2s. If the files are missing or the
fetch fails, the UI falls back to the bundled sample in web/src/sample.ts and
labels everything DEMO (banner + per-pool DEMO badges) so live and mock data
can never be confused.
```

No backend framework, no database, no paid service. The only dev-server magic
is a small Vite middleware in `web/vite.config.ts` (plain Node `fs`, no Express).

## Layout

Single-page, mobile-friendly (chat moves to the top under 1080px):

| Area | Contents |
|---|---|
| Header | Lana SVG avatar, status / paper-vs-live / LIVE-vs-DEMO badges, last-update time |
| Left | Pool view — all 6 testnet pools with spot + 5-min TWAP, CEX spread, net edge after fee; Risk gauges — daily loss vs limit, trades today, cooldown, mandate limits |
| Center | **Chat with Lana** (the centerpiece) + quick-command chips |
| Right | PnL (USDT terms), live positions, trade history, activity feed from events.jsonl |

## Chat — rule-based narration, no LLM key needed

`web/src/chat.ts` answers deterministically from real agent state (templates
filled with real numbers). Supported commands (all verified against the sample
state):

- `why didn't you buy?` / `why no trade?` — last signal, block reason, cooldown, guardrails
- `show my PnL` — total value, realized/unrealized, daily loss vs limit
- `show positions` — each position: entry, current price, PnL, stop-loss
- `show trades` — today's trade history
- `what pools are you watching?` — all 6 pools with spot/TWAP/spread
- `set stop-loss to 3%` — writes a command (see below), range 0–50%
- `set max trade size to 5` — per-trade limit in USDT
- `set max daily loss to 5` — daily loss limit in USDT
- `set cooldown to 5 min` — gap between trades
- `pause trading` / `resume trading` — stops/starts execution (watching continues)
- `status`, `help`, greetings

**Optional LLM enhancement (never required):** if `VITE_LLM_API_KEY` and
`VITE_LLM_URL` are ever set, the app may use them only to re-phrase the
rule-based answer. Nothing is configured by default and the demo works fully
without any key.

## Schemas — one contract, implemented on both sides

The agent loop (`agent/src/state/store.ts`) implements this exact schema, and
the UI reads it through `web/src/normalize.ts`, which also accepts older or
foreign shapes (see "Backwards compatibility" below) so a stale or
hand-edited `state.json` can never crash the dashboard.

### `agent/state/state.json` (written by the agent loop, read by the UI)

```jsonc
{
  "version": 1,
  "updatedAt": "2026-11-28T12:30:00+07:00",   // ISO 8601, agent's last tick
  "mode": "paper",                            // "paper" | "live"
  "network": "testnet",                       // "testnet" | "mainnet"
  "chain": "HSK Chain Testnet",
  "chainId": 133,
  "wallet": "0x…",                            // agent wallet (paper: zero address)
  "paused": false,
  "status": "watching",                       // "watching" | "paused" | "cooldown" | "trading"
  "mandate": {
    "maxTradeSizeUsdt": 15,
    "maxDailyLossUsdt": 5,
    "stopLossPct": 3,
    "cooldownSeconds": 300,
    "maxTradesPerDay": 20,
    "allowedPairs": ["USDT/WHSK", "SWAP1/WHSK", "USDC/WHSK", "TK3/USDT", "TT1/WHSK", "TT2/TT1"]
  },
  "risk": {
    "dailyPnlUsdt": 1.24,
    "dailyLossUsdt": 0,                       // >= 0; 0 while the day is profitable
    "dailyLossLimitUsdt": 5,
    "tradesToday": 3,
    "maxTradesPerDay": 20,
    "lastTradeAt": "2026-11-28T12:14:00+07:00",
    "cooldownEndsAt": "2026-11-28T12:19:00+07:00",
    "cooldownRemainingSeconds": 0,
    "inCooldown": false
  },
  "portfolio": {
    "startingUsdt": 100,
    "totalValueUsdt": 101.24,
    "cashUsdt": 86.54,
    "pnlUsdt": 1.24,
    "pnlPct": 1.24,
    "realizedUsdt": 0.8,
    "unrealizedUsdt": 0.44
  },
  "positions": [{
    "pair": "USDT/WHSK", "side": "long", "baseSymbol": "WHSK", "baseAmount": 24.5,
    "entryPriceUsdt": 0.42, "currentPriceUsdt": 0.4318, "valueUsdt": 10.58,
    "pnlUsdt": 0.29, "pnlPct": 2.81,
    "openedAt": "2026-11-28T11:52:00+07:00", "stopLossPriceUsdt": 0.4074
  }],
  "pools": [{
    "pair": "USDT/WHSK",
    "address": "0xc076FB478b77633736738579c7f48D2539604a50",
    "fee": 3000,
    "spotPriceUsdt": 0.4318,                  // from pool slot0
    "twapPriceUsdt": 0.4289,                  // 5-min TWAP from observe()
    "twapWindowSeconds": 300,
    "spreadVsCexPct": 0.68,                   // HSKSwap vs CEX reference, %
    "source": "mock",                         // "live" | "mock" — UI badges per pool
    "updatedAt": "2026-11-28T12:30:00+07:00"
  }],
  "lastSignal": {
    "pair": "USDT/WHSK", "direction": "buy", "confidence": 0.62,
    "reason": "5-min TWAP crossed above spot…",
    "at": "2026-11-28T12:16:00+07:00",
    "status": "blocked",                      // "executed" | "blocked" | "waiting"
    "blockedReason": "Cooldown active after the 12:14 trade…"
  },
  "recentDecisions": [{ "at": "…", "kind": "trade", "pair": "USDT/WHSK",
                        "text": "Bought 24.50 WHSK…", "reason": "TWAP crossover…" }],
  "trades": [{ "id": "paper-3", "at": "…", "pair": "SWAP1/WHSK", "side": "buy",
               "sizeUsdt": 4.4, "priceUsdt": 0.55, "status": "filled", "pnlUsdt": 0.15 }],
  "dataSource": "mock",                       // "live" when the agent writes real reads
  "dataSourceNote": "Sample paper-trading state…"   // optional, shown in the banner
}
```

The agent loop rewrites this file atomically (write temp + rename) on every
tick so the UI never reads a half-written file, and keeps `pools[].source`
honest: `"live"` only for prices actually read from chain. `pools[].spreadVsCexPct`
is `0` on testnet — WHSK is a mock token not pegged to real HSK, so no CEX
spread is meaningful there (see `agent/src/chain/cex.ts`); the UI renders that
as "CEX spread n/a". TWAP direction: `lastPrices[].twap5` is token1-per-token0
(the inverse of spot) and is inverted before display — a past bug in
`refreshMarketState` had the inversion backwards and was fixed 28 Nov
(see "Backwards compatibility").

`positions` is an ARRAY of UI positions (the loop's `applyFill` maintains it);
`lastPrices` / `lastTradeAtByPair` / `dailyDate` / `paperCycles` are internal
bookkeeping the UI ignores.

### `agent/state/events.jsonl` (one JSON object per line, newest appended)

```jsonc
{"at": "2026-11-28T12:16:00+07:00", "type": "blocked", "pair": "USDT/WHSK",
 "text": "Buy signal on USDT/WHSK blocked — cooldown.",
 "detail": "Cooldown active after the 12:14 trade (5 min between trades)."}
```

`type`: `"trade" | "blocked" | "signal" | "tick" | "system"`. The UI shows the
last 6 in the Activity panel.

### `agent/src/commands.json` (written by the UI, polled by the agent loop)

Single object, overwritten on every command (the dev server also appends each
command to `agent/state/commands.jsonl` as a history log):

```jsonc
{ "seq": 7, "action": "setStopLossPct", "value": 3, "at": "2026-11-28T12:30:00Z" }
// kebab-case ("set-stop-loss") is accepted too; `seq` may be omitted if `at`
// is newer than the last applied command's `at`.
```

| action (either spelling works) | value | meaning |
|---|---|---|
| `pause` | `true` | stop executing; keep watching |
| `resume` | `false` | resume executing |
| `set-stop-loss` / `setStopLossPct` | number (%, 0–50) | stop-loss % for all positions |
| `set-max-trade-size` / `setMaxTradeUsd` | number (USDT, 0–1000) | max USDT per single trade |
| `set-max-daily-loss` / `setMaxDailyLossUsd` | number (USDT, 0–1000) | daily loss limit; hit = stop for the day |
| `set-cooldown` / `setCooldownSec` | number (seconds, 0–3600) | minimum gap between trades |
| `setMinConfidence` | number (0–1) | minimum signal confidence to trade |

The dev server writes `{seq, action, value, at}` — `seq` increments from the
previous file so the loop can tell a new command from a re-read one. The loop
(`agent/src/guards/mandate.ts` `readCommand`/`applyCommand`) accepts either a
newer `seq` or a newer `at` timestamp, and accepts both kebab-case and
camelCase action spellings.

**Agent-loop contract:** poll this file each tick; on a new command, apply the
change to the in-memory mandate, then reflect it in the next `state.json`
(the UI applies the same change locally immediately so the chat feels instant,
but the agent's `state.json` is the source of truth and overwrites it).
Note: mandate changes live in the loop's memory — a loop restart reloads
`agent/src/mandate.json`, so chat-applied changes do not survive a restart
unless they are also written there.

## Sample data

`web/src/sample.ts` holds a hand-built **sample** paper session in the
canonical schema (3 trades, 2 open positions, 1 blocked signal — chosen so
every chat command has a real answer to give). It is the in-app fallback for
`vite preview` / static hosting and the initial paint before the first
`/api/state` poll. `agent/state/state.json` is owned by the agent loop; the
loop discards any file whose `dataSource` is not `"live"` and starts fresh.

## Backwards compatibility (`web/src/normalize.ts`)

The UI was built while the agent loop's schema was still moving, so the
normalizer accepts the older shapes too:

- **Positions as a Record** (`{pair: {token1Symbol, amountToken1, costUsd,
  avgCostUsd, ...}}`) instead of an array — entry price = `avgCostUsd`,
  current price from `lastPrices[pair]`, value/PnL derived.
- **Pools from `lastPrices`** instead of a `pools[]` array — spot =
  `priceToken0PerToken1`, TWAP = `1/twap5` (twap5 is token1-per-token0, the
  inverse direction — this inversion was backwards in the loop's
  `refreshMarketState` until fixed 28 Nov 2026).
- **Decisions as `{time, action: BUY|SELL|HOLD|BLOCKED|SKIP, reason}`** —
  mapped to `{at, kind, text, reason}`; trades derived from BUY/SELL
  decisions (no fill price — shown as "—").
- **Events as `{t, type, ...data}`** instead of `{at, type, pair, text}` —
  text is derived from `reason` / `note` / `error` / trade fields.
- **Guardrails as `risk: {maxTradeUsd, maxDailyLossUsd, stopLossPct,
  cooldownSec}`** instead of the `mandate` object — mapped onto it.
- **Missing fields** (a foreign `state.json` once crashed the loop because
  `lastPrices` was absent) default safely; the dashboard never renders
  `undefined` (number formatters fall back to "—", pools with no price show
  "NO PRICE YET").

## Still open (for the agent-core / demo owner)

- Pool prices in the sample are illustrative testnet-mock values, not live
  market data; the live loop sets `source: "live"` only for on-chain reads.
- Chat-applied mandate changes do not survive a loop restart (see above).
- Demo video: record on a narrow viewport to show the mobile layout (chat on top).
