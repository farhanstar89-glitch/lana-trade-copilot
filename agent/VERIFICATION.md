# Agent Core — Verification Log (28 Nov 2026, ~12:10–12:20 WIB)

## Typecheck

`npx tsc --noEmit` — clean, zero errors.

## Live testnet pool reads (tick 1, 12:12 WIB)

All 6 testnet pools read via slot0 + observe() on https://testnet.hsk.xyz,
plus all 3 mainnet pools read-only on https://mainnet.hsk.xyz.
CEX (CoinGecko): ETH $1,654 | BTC $59,698 | HSK $0.080047.

| Pair | Spot (token0/token1) | TWAP5 | TWAP30 | Cardinality / note |
|---|---|---|---|---|
| USDT/WHSK | 54.2227 USDT/WHSK | 54.2227 | 54.2227 | 16 — real TWAP |
| SWAP1/WHSK | 161.8299 SWAP1/WHSK | 161.8299 | 161.8299 | 1 — degraded, TWAP == spot |
| USDC/WHSK | 0.002643 USDC/WHSK | 0.002643 | 0.002643 | 1 — degraded, TWAP == spot |
| TK3/USDT | 4.5002 TK3/USDT | 4.5002 | 4.5002 | 1 — degraded, TWAP == spot |
| TT1/WHSK | 17.2473 TT1/WHSK | 17.2473 | 17.2473 | 1 — degraded, TWAP == spot |
| TT2/TT1 | 3.0206 TT2/TT1 | 3.0206 | 3.0206 | 1 — degraded, TWAP == spot |
| MAINNET USDT/WETH | 0.0005987 WETH/USDT | 0.0005987 | — | read-only |
| MAINNET USDT/WBTC | 0.00001692 WBTC/USDT | 0.00001692 | — | read-only, cardinality 1 |
| MAINNET USDT/WHSK | 12.5972 WHSK/USDT | 12.5972 | — | read-only; implies 1 WHSK ≈ $0.0794, matches CoinGecko $0.0800 |

Cross-priced USDT values in state.json: SWAP1 $0.33506, TT1 $3.143833,
TT2 $1.040809, TK3 $0.222212, WHSK $54.222738 (USDT pool) / $0.002643
(USDC pool — that pool is extremely mispriced/empty; real on-chain data).

No natural signal fired in 3 ticks (all TWAP5/30 divergences 0.00%,
momentum 0.00% — pools are quiet, no swaps happening), so the labelled
demo cycle ran (`VERIFY_CYCLE=1`).

## Full paper trade cycle (signal → guard → simulated execution → state)

```
[verify] No natural signal fired in 2 ticks (quiet testnet pools) — running ONE labelled demo cycle on USDT/WHSK through the real pipeline (paper mode only).
[guard] ALLOWED: USDT/WHSK buy $5 @ conf 0.99 — VERIFICATION DEMO (paper only): buy WHSK with USDT at spot 54.2227 USDT/WHSK — below-threshold natural signals, so this cycle exercises guard -> calldata -> state using live pool data
[exec] PAPER USDT/WHSK BUY 5.0000 USDT -> expect ~0.09221 WHSK (min 0.09129 WHSK, TWAP quote, slippage 100bps)
[exec] calldata: 0x414bf38900000000000000000000000098b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f000000000000000000000000ca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf60000000000000000000000000000000000000000000000000000000000000bb80000000000000000000000006b52321a10beeea49a0909aed976a378bc13f43b000000000000000000000000000000000000000000000000000000006b0a65880000000000000000000000000000000000000000000000004563918244f40000000000000000000000000000000000000000000000000000014453c5758ba0000000000000000000000000000000000000000000000000000000000000000000
[exec] PAPER fill: 5.0000 USDT -> ~0.09221 WHSK | tx paper-mwzyh2te-USDT-WHSK
[exec] PAPER ONLY — no signature, no broadcast. Would call 0xa6914E66690c6794244B5f66a09eAEbf66254237 exactInputSingle(5 USDT -> min 0.09129 WHSK, fee 3000, deadline 1795843464).
[state] Opened/added USDT/WHSK: +0.092212 WHSK for $5.00 | realized PnL $0.00 | daily PnL $0.00
[agent] PAPER VERIFIED — 1 paper trade cycle(s) complete. Marker written to agent/state/paper-verified.json (required before live mode).
```

Calldata decoded: selector `0x414bf389` (exactInputSingle), tokenIn USDT
`0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f`, tokenOut WHSK
`0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6`, fee `0xbb8` = 3000,
recipient test wallet `0x6b52321A10BEEea49A0909aED976A378bc13F43B`,
amountIn `0x4563918244f40000` = 5e18 (5 USDT, 18 decimals), amountOutMinimum
`0x14453c5758ba0000` = 0.09129e18 WHSK (quote 0.09221 minus 1% slippage),
sqrtPriceLimitX96 = 0. Router: testnet `0xa6914E66690c6794244B5f66a09eAEbf66254237`.

Resulting state.json: position USDT/WHSK long 0.092212 WHSK @ entry
$54.2227, value $5.00, stop-loss $51.5116; portfolio $100 total ($95 cash);
trade `paper-mwzyh2te-USDT-WHSK` filled; status `cooldown` (300s);
21 events in events.jsonl; `paper-verified.json` written.

## Guard / refusal paths tested

- Live without `LIVE_TRADING=1`: `REFUSED: set LIVE_TRADING=1 to enable live mode.`
- Live with `LIVE_TRADING=1` (marker present): paper verification accepted,
  then `REFUSED: wallet is UNFUNDED (0 HSK)` — balance check works, no
  transaction attempted.
- Pause command (`{"action":"pause","value":true,"at":...}`) applied from
  commands.json: state.json `paused: true, status: paused`; the demo cycle
  was `BLOCKED: trading is paused (mandate / chat UI command)`, 0 trades.
- Resume command applied: `paused: false`, status back to `cooldown`.

## Bugs found and fixed during verification

1. Token-symbol map dropped testnet USDT/WHSK: spreading
   `{...TESTNET.tokens, ...MAINNET.tokens}` collides on symbol keys (USDT
   and WHSK exist on both chains) — now keyed by address.
2. TWAP displayed in token1-per-token0 units while spot was token0-per-token1
   — display unified; state.json TWAP conversion fixed for cross-priced pairs.
3. Cross-price math inverted (divided instead of multiplied by the pool ratio)
   and non-stable pairs priced the wrong base token — fixed; values now match
   hand-computed checks (SWAP1 $0.335, TT1 $3.14, TT2 $1.04).
4. `loadState` trusted the scaffold's mock state.json (different schema),
   crashing the loop — now only reuses files with `dataSource: 'live'`.
5. `observe()` TWAP with cardinality 1 silently equals spot — now flagged
   `twapDegraded` with an explicit note.

## Still open

- CoinGecko HSK id resolved: `hashkey-ecopoints` ($0.0800 at verification).
  `hashkey-platform-token` does not exist.
- Test wallet unfunded (0 HSK) — faucet needs browser + captcha (separate
  track); live trades blocked until funded. No live trade has been executed.
- No natural signal fires on quiet testnet pools; a real signal needs either
  pool activity or a longer observation window. TWAP30 is only meaningful on
  USDT/WHSK (cardinality 16); the other five pools cannot support a 30-min
  TWAP until their observation cardinality grows (needs on-chain swaps).
- USDC/WHSK pool price ($0.0026/WHSK) disagrees wildly with USDT/WHSK
  ($54.2/WHSK) — both are real on-chain values from near-empty mock pools;
  treat any signal on USDC/WHSK with suspicion.
