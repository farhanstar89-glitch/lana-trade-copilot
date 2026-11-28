# TradeJournal — contracts

On-chain audit trail for the Lana Trade Copilot. Every signal, decision and
trade the agent makes is recorded here so judges can verify from the block
explorer (via events) that the agent really traded and really obeyed its
guardrails.

## Contract

`src/TradeJournal.sol` — Solidity `^0.8.20`, **no imports, no dependencies**,
optimizer on (200 runs). Owner = deployer; only the owner or an agent address
set by the owner (`setAgent`) can write entries. No payable functions, no
admin backdoors beyond the owner-managed agent address.

- `recordSignal(pool, pair, direction, confidenceBps, reason)` — `direction`:
  `0 = BUY, 1 = SELL`; `confidenceBps` 0–10000.
- `recordDecision(pool, pair, direction, size, action, reason)` — `action`:
  `0 = EXECUTED, 1 = BLOCKED, 2 = SKIPPED`.
- `recordTrade(pool, pair, direction, amountIn, amountOut, txRef)` — `txRef`
  is the swap tx hash as `bytes32`.
- Events `SignalRecorded` / `DecisionRecorded` / `TradeRecorded` (plus
  `AgentSet`, `OwnershipTransferred`) for every write.
- Views: `entryCount()`, `getEntry(i)`, `getEntriesByPool(pool)`,
  `getEntryIndicesByPool(pool)`, `owner()`, `agent()`.

## Tooling

No forge/cast/solc binary is installed. Compilation uses the **`solc` npm
package (0.8.26, already in `node_modules`)** — picked because it was already
available and needs no install, no network, and no foundry toolchain.

## Build

```bash
npm run contracts:compile   # node contracts/compile.mjs
# -> contracts/out/TradeJournal.json  { abi, bytecode, deployedBytecode }
```

Bytecode 7,504 bytes; deployed 7,459 bytes.

## Deploy

Keys live in the repo `.env` (git-ignored, never printed, never committed).

```bash
npm run deploy:testnet    # chain 133, TESTNET_PRIVATE_KEY
npm run deploy:mainnet    # chain 177, MAINNET_PRIVATE_KEY
```

- Testnet deploy writes `contracts/deployments/testnet.json`
  (`address`, `deployTxHash`, `gasUsed`, explorer link) and attempts
  best-effort Blockscout verification (flattened source = the file itself).
- Mainnet deploy is **gated**: without `CONFIRM_MAINNET_DEPLOY=1` the script
  only prints the gas estimate and exits — no transaction is sent.
  Run with the flag only once mainnet gas funding is resolved:
  `CONFIRM_MAINNET_DEPLOY=1 npm run deploy:mainnet`

## Gas (measured 28 Nov 2026)

- Testnet: ~1,699,229 gas @ 1 gwei ≈ **0.0017 HSK** — one faucet drip (1 HSK)
  covers it ~588×.
- Mainnet: ~1,682,755 gas @ ~500 gwei ≈ **0.84 HSK** (gas price varies;
  re-check with the estimate-only run before funding).

## Status (28 Nov 2026)

- Contract written + compiled clean (no warnings).
- Testnet deploy **blocked: deployer wallet
  `0x6b52321A10BEEea49A0909aED976A378bc13F43B` has 0 HSK**. Fund it at
  https://faucet.hsk.xyz/ (1 HSK/request), then re-run
  `npm run deploy:testnet` — one command, no other changes needed.
- Mainnet deploy **not run** (gas funding unresolved); script ready, gated
  behind `CONFIRM_MAINNET_DEPLOY=1`.
