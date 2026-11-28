# Lana Trade Copilot

Chat-first, guardrailed AI trading agent on HSKSwap (HSK Chain) — built for the
HSK Chain Horizon Hackathon · Seoul, Track 1 (AI Agent Trading).

**One-line pitch:** Chat with Lana, your AI trading copilot on HSKSwap — she watches
the pools, explains every signal in plain language, and only trades inside hard
limits you set.

## What it does

- **Live monitor:** reads HSKSwap pool `slot0` + 5-min TWAP for USDT/WHSK (testnet)
  and USDT/WETH, USDT/WBTC, USDT/WHSK (mainnet); tracks spread vs CEX reference
  (CoinGecko public API) for arbitrage signals.
- **Deterministic signal engine:** TWAP crossover + momentum + spread-vs-CEX, each
  signal scored with a confidence and an explicit reason string.
- **Guardrailed execution:** hard mandate — max trade size, max daily loss, stop-loss %,
  cooldown between trades, allowlisted pairs only. The agent CANNOT exceed the mandate;
  every blocked trade is logged with the reason.
- **Conversational interface:** chat UI where you ask "why didn't you buy?",
  "set stop-loss to 3%", "show my PnL", "pause trading" — the agent answers from its
  real state and applies the change.
- **On-chain audit trail:** every signal, decision, execution and block is written to
  a `TradeJournal` contract so judges can verify the agent really traded and really
  obeyed its limits.

## Repo layout

- `agent/` — TypeScript agent loop (viem + @uniswap/v3-sdk): pool reader, signals,
  guardrails, execution, chat narration, state logs.
- `contracts/` — `TradeJournal.sol` + deploy scripts.
- `web/` — Vite + React chat dashboard (Lana theme).
- `shared/` — verified chain addresses (all resolved on-chain, see `../build-log.md`).

## Quick start (testnet)

```bash
npm install
cp .env.example .env   # fill TESTNET_PRIVATE_KEY (testnet only, never mainnet funds)
npm run agent:paper    # paper-trading loop (reads only, no execution)
npm run agent:live     # live execution on HSK testnet (after dry-run verification)
npm run web:dev        # chat dashboard
```

## Verified chain facts

- HSK Chain testnet: chain 133, RPC `https://testnet.hsk.xyz`
- HSK Chain mainnet: chain 177, RPC `https://mainnet.hsk.xyz`
- HSKSwap testnet factory: `0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0`
- HSKSwap testnet router: `0xa6914E66690c6794244B5f66a09eAEbf66254237`
- HSKSwap mainnet router: `0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3`
- Full verified addresses: `shared/chains.ts` and `../build-log.md`
