// Compile TradeJournal.sol with the `solc` npm package (solc 0.8.26, bundled).
// No foundry / solc binary needed. Run: node contracts/compile.mjs
// Output: contracts/out/TradeJournal.json  { abi, bytecode, deployedBytecode }
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import solc from 'solc';

const root = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.join(root, 'src', 'TradeJournal.sol');
const outDir = path.join(root, 'out');
const source = readFileSync(srcPath, 'utf8');

const input = {
  language: 'Solidity',
  sources: { 'TradeJournal.sol': { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode', 'evm.deployedBytecode'] } },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
if (output.errors) {
  for (const e of output.errors) console.error(`${e.severity}: ${e.formattedMessage}`);
  if (output.errors.some((e) => e.severity === 'error')) process.exit(1);
}
const contract = output.contracts['TradeJournal.sol'].TradeJournal;
mkdirSync(outDir, { recursive: true });
writeFileSync(
  path.join(outDir, 'TradeJournal.json'),
  JSON.stringify(
    {
      contractName: 'TradeJournal',
      abi: contract.abi,
      bytecode: '0x' + contract.evm.bytecode.object,
      deployedBytecode: '0x' + contract.evm.deployedBytecode.object,
    },
    null,
    2,
  ),
);
console.log('Compiled OK. Bytecode bytes:', contract.evm.bytecode.object.length / 2);
console.log('Deployed bytes:', contract.evm.deployedBytecode.object.length / 2);
console.log('Wrote contracts/out/TradeJournal.json');
