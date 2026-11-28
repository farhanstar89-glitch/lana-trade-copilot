// Debug the reverted WHSK -> USDT swap on the testnet USDT/WHSK pool.
// Read-only probes: pool liquidity/tick/balances + eth_call simulation of
// exactInputSingle in both directions with min-out 0 (isolates the cause).
import { createPublicClient, http, defineChain, parseEther, type Address } from 'viem';
import { CHAINS, TESTNET } from '../shared/chains.js';

const chain = defineChain({
  id: CHAINS.testnet.id, name: CHAINS.testnet.name,
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [CHAINS.testnet.rpc] } },
});
const client = createPublicClient({ chain, transport: http(CHAINS.testnet.rpc) });

const POOL_ABI = [
  { name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [
    { name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'observationIndex', type: 'uint16' }, { name: 'observationCardinality', type: 'uint16' },
    { name: 'observationCardinalityNext', type: 'uint16' }, { name: 'feeProtocol', type: 'uint8' },
    { name: 'unlocked', type: 'bool' }] },
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
] as const;

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

const ROUTER_ABI = [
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
  const router = TESTNET.router as Address;
  const wallet = '0x6b52321A10BEEea49A0909aED976A378bc13F43B' as Address;

  const [slot0, liquidity, usdtBal, whskBal] = await Promise.all([
    client.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' }),
    client.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' }),
    client.readContract({ address: usdt, abi: ERC20_ABI, functionName: 'balanceOf', args: [pool] }),
    client.readContract({ address: whsk, abi: ERC20_ABI, functionName: 'balanceOf', args: [pool] }),
  ]);
  console.log(`pool ${pool}`);
  console.log(`  tick=${slot0[1]} sqrtPriceX96=${slot0[0]} cardinality=${slot0[3]} unlocked=${slot0[6]}`);
  console.log(`  active liquidity=${liquidity}`);
  console.log(`  pool USDT balance=${usdtBal} (${Number(usdtBal) / 1e18} USDT)`);
  console.log(`  pool WHSK balance=${whskBal} (${Number(whskBal) / 1e18} WHSK)`);

  // Simulate WHSK -> USDT, tiny amount, min-out 0
  for (const [label, tokenIn, tokenOut, amountIn] of [
    ['WHSK->USDT 0.001', whsk, usdt, parseEther('0.001')],
    ['WHSK->USDT 0.02', whsk, usdt, parseEther('0.02')],
  ] as const) {
    try {
      const out = await client.simulateContract({
        address: router, abi: ROUTER_ABI, functionName: 'exactInputSingle',
        args: [{ tokenIn, tokenOut, fee: 3000, recipient: wallet, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
        account: wallet,
      });
      console.log(`  simulate ${label}: OK amountOut=${out.result} (${Number(out.result) / 1e18} USDT)`);
    } catch (e) {
      console.log(`  simulate ${label}: REVERT — ${String((e as Error).message).split('\n')[0].slice(0, 300)}`);
    }
  }
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
