// Deploy TradeJournal to HSK Chain testnet (chain 133).
// Run: npm run deploy:testnet   (from the repo root)
// Reads TESTNET_PRIVATE_KEY from the repo .env — never printed, never committed.
// Writes contracts/deployments/testnet.json on success.
import { deploy } from './deploy-lib.js';
import { CHAINS } from '../../shared/chains.js';

async function main(): Promise<void> {
  await deploy({
    network: 'testnet',
    chainId: CHAINS.testnet.id,
    rpc: CHAINS.testnet.rpc,
    explorer: CHAINS.testnet.explorer,
    envKeyName: 'TESTNET_PRIVATE_KEY',
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
