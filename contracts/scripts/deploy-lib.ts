// Deploy TradeJournal to a HSK Chain network.
// Shared logic for deploy-testnet.ts / deploy-mainnet.ts.
// Reads the private key from the repo .env (never printed, never committed).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export interface DeployTarget {
  network: string;
  chainId: number;
  rpc: string;
  explorer: string;
  envKeyName: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path.join(repoRoot, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return env;
}

export async function deploy(target: DeployTarget): Promise<void> {
  const env = loadEnv();
  const rawKey = env[target.envKeyName];
  if (!rawKey) {
    console.error(`ERROR: ${target.envKeyName} is not set in .env — cannot deploy.`);
    process.exit(1);
  }
  const privateKey = (rawKey.startsWith('0x') ? rawKey : '0x' + rawKey) as `0x${string}`;
  const account = privateKeyToAccount(privateKey);
  console.log(`Network: ${target.network} (chain ${target.chainId})`);
  console.log(`RPC: ${target.rpc}`);
  console.log(`Deployer: ${account.address}`);

  const chain = defineChain({
    id: target.chainId,
    name: `HSK Chain ${target.network}`,
    nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
    rpcUrls: { default: { http: [target.rpc] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(target.rpc) });
  const walletClient = createWalletClient({ account, chain, transport: http(target.rpc) });

  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Balance: ${balance} wei (${Number(balance) / 1e18} HSK)`);
  if (balance === 0n) {
    console.error(
      `ERROR: deployer ${account.address} has 0 HSK on ${target.network} — ` +
        `insufficient funds for gas. Fund it first (testnet faucet: https://faucet.hsk.xyz/), ` +
        'then re-run this script.',
    );
    process.exit(1);
  }

  const artifact = JSON.parse(
    readFileSync(path.join(here, '..', 'out', 'TradeJournal.json'), 'utf8'),
  );
  const gasPrice = await publicClient.getGasPrice();
  const gasEstimate = await publicClient.estimateGas({
    account,
    data: artifact.bytecode as `0x${string}`,
  });
  console.log(`Gas estimate: ${gasEstimate} units @ ${gasPrice} wei = ${gasEstimate * gasPrice} wei`);
  console.log('Deploying TradeJournal...');

  const txHash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode as `0x${string}`,
    account,
  });
  console.log(`Deploy tx sent: ${txHash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const address = receipt.contractAddress;
  if (!address) {
    console.error('ERROR: no contract address in receipt — deployment failed.');
    process.exit(1);
  }
  console.log(`Deployed at: ${address}`);
  console.log(`Gas used: ${receipt.gasUsed} (status: ${receipt.status})`);
  console.log(`Explorer: ${target.explorer}/address/${address}`);

  const outDir = path.join(here, '..', 'deployments');
  mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${target.network}.json`);
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        network: target.network,
        chainId: target.chainId,
        contract: 'TradeJournal',
        address,
        deployTxHash: txHash,
        deployer: account.address,
        blockNumber: Number(receipt.blockNumber),
        gasUsed: receipt.gasUsed.toString(),
        explorer: `${target.explorer}/address/${address}`,
        deployedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log(`Wrote ${outPath}`);

  // Best-effort Blockscout verification (flattened source = the file itself,
  // the contract has no imports). Non-fatal if the explorer API is unavailable.
  try {
    const source = readFileSync(path.join(here, '..', 'src', 'TradeJournal.sol'), 'utf8');
    const body = new URLSearchParams({
      contract_name: 'TradeJournal',
      compiler_version: 'v0.8.26+commit.8a97fa7a',
      optimization: 'true',
      optimization_runs: '200',
      source_code: source,
    });
    const res = await fetch(
      `${target.explorer}/api/v2/smart-contracts/${address}/verification/via/flattened-code`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    );
    console.log(`Verification attempt: HTTP ${res.status} — ${await res.text()}`);
  } catch (err) {
    console.log(`Verification skipped (explorer API unreachable): ${(err as Error).message}`);
  }
}
