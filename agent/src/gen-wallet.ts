// Generate a fresh test wallet for HSK testnet work. Private key goes ONLY to .env (gitignored).
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import fs from 'node:fs';

const pk = generatePrivateKey();
const account = privateKeyToAccount(pk);
const env = `# Lana Trade Copilot — TESTNET ONLY credentials. NEVER commit. NEVER use on mainnet with real funds.
TESTNET_PRIVATE_KEY=${pk}
TESTNET_WALLET_ADDRESS=${account.address}
`;
fs.writeFileSync(new URL('../.env', import.meta.url), env);
console.log('Test wallet address:', account.address);
console.log('Private key saved to .env (gitignored).');
