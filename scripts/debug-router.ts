// Debug 2: is the testnet router wired to the same factory as the pools?
// Probe router.factory(), router.WETH9(), pool.factory(), factory.getPool()
// for both candidate routers.
import { createPublicClient, http, defineChain, type Address } from 'viem';
import { CHAINS, TESTNET } from '../shared/chains.js';

const chain = defineChain({
  id: CHAINS.testnet.id, name: CHAINS.testnet.name,
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [CHAINS.testnet.rpc] } },
});
const client = createPublicClient({ chain, transport: http(CHAINS.testnet.rpc) });

const ROUTER_ABI = [
  { name: 'factory', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'WETH9', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
] as const;
const FACTORY_ABI = [
  { name: 'getPool', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }], outputs: [{ type: 'address' }] },
] as const;
const POOL_ABI = [
  { name: 'factory', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
] as const;

const ROUTER_ABI_SWAP = [
  { name: 'exactInputSingle', type: 'function', stateMutability: 'payable', inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' },
    { name: 'fee', type: 'uint24' }, { name: 'recipient', type: 'address' },
    { name: 'amountIn', type: 'uint256' },
    { name: 'amountOutMinimum', type: 'uint256' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }],
    outputs: [{ name: 'amountOut', type: 'uint256' }] },
] as const;

async function main(): Promise<void> {
  const pool = TESTNET.pools['USDT/WHSK'].address as Address;
  const whsk = TESTNET.tokens.WHSK.address as Address;
  const usdt = TESTNET.tokens.USDT.address as Address;
  const factory = TESTNET.factory as Address;
  const wallet = '0x6b52321A10BEEea49A0909aED976A378bc13F43B' as Address;

  const poolFactory = await client.readContract({ address: pool, abi: POOL_ABI, functionName: 'factory' });
  console.log(`pool factory: ${poolFactory}`);
  console.log(`known factory: ${factory} (match: ${poolFactory.toLowerCase() === factory.toLowerCase()})`);

  const getPool = await client.readContract({
    address: factory, abi: FACTORY_ABI, functionName: 'getPool', args: [usdt, whsk, 3000],
  });
  console.log(`factory.getPool(USDT, WHSK, 3000) = ${getPool} (match pool: ${getPool.toLowerCase() === pool.toLowerCase()})`);

  for (const r of [TESTNET.router as Address, '0x46cBccE3c74E95d1761435d52B0b9Abc9e2FEAC0' as Address]) {
    try {
      const [f, w] = await Promise.all([
        client.readContract({ address: r, abi: ROUTER_ABI, functionName: 'factory' }),
        client.readContract({ address: r, abi: ROUTER_ABI, functionName: 'WETH9' }),
      ]);
      console.log(`router ${r}: factory=${f} (match pool factory: ${f.toLowerCase() === poolFactory.toLowerCase()}), WETH9=${w}`);
      // simulate a tiny swap through this router
          try {
        const out = await client.simulateContract({
          address: r, abi: ROUTER_ABI_SWAP, functionName: 'exactInputSingle',
          args: [{ tokenIn: whsk, tokenOut: usdt, fee: 3000, recipient: wallet, amountIn: 1000000000000000n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
          account: wallet,
        });
        console.log(`  simulate 0.001 WHSK->USDT via this router: OK amountOut=${out.result}`);
      } catch (e) {
        console.log(`  simulate 0.001 WHSK->USDT via this router: REVERT — ${String((e as Error).message).split('\n')[0].slice(0, 200)}`);
      }
    } catch (e) {
      console.log(`router ${r}: read failed — ${String((e as Error).message).split('\n')[0].slice(0, 200)}`);
    }
  }
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
