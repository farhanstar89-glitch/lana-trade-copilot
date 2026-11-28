// Deploy TradeJournal to HSK Chain mainnet (chain 177).
// DO NOT RUN until mainnet gas funding is resolved.
// Run: CONFIRM_MAINNET_DEPLOY=1 npm run deploy:mainnet   (from the repo root)
// Reads MAINNET_PRIVATE_KEY from the repo .env — never printed, never committed.
// Without CONFIRM_MAINNET_DEPLOY=1 this script only prints the gas estimate
// and exits without sending a transaction.
// Writes contracts/deployments/mainnet.json on success.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http, defineChain } from 'viem';
import { deploy } from './deploy-lib.js';
import { CHAINS } from '../../shared/chains.js';

async function main(): Promise<void> {
  const target = {
    network: 'mainnet',
    chainId: CHAINS.mainnet.id,
    rpc: CHAINS.mainnet.rpc,
    explorer: CHAINS.mainnet.explorer,
    envKeyName: 'MAINNET_PRIVATE_KEY',
  };

  // Dry-run estimate first: no key, no signature, no transaction.
  const chain = defineChain({
    id: target.chainId,
    name: 'HSK Chain mainnet',
    nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
    rpcUrls: { default: { http: [target.rpc] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(target.rpc) });
  const artifact = JSON.parse(
    readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'TradeJournal.json'),
      'utf8',
    ),
  );
  const gasPrice = await publicClient.getGasPrice();
  const gasEstimate = await publicClient.estimateGas({
    data: artifact.bytecode as `0x${string}`,
  });
  const costWei = gasEstimate * gasPrice;
  console.log(`Mainnet deploy estimate: ${gasEstimate} gas @ ${gasPrice} wei`);
  console.log(`Estimated cost: ${costWei} wei = ${Number(costWei) / 1e18} HSK`);

  if (process.env.CONFIRM_MAINNET_DEPLOY !== '1') {
    console.log(
      'CONFIRM_MAINNET_DEPLOY is not "1" — stopping here (estimate only, no transaction sent).',
    );
    return;
  }

  await deploy(target);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
