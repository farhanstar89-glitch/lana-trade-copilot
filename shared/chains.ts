// Shared chain config — ALL addresses verified on-chain 28 Nov 2026 (see ../build-log.md).
// Never guess addresses; resolve new ones by reading token0()/token1() from pool contracts.
export const CHAINS = {
  mainnet: {
    id: 177,
    name: 'HSK Chain Mainnet',
    rpc: 'https://mainnet.hsk.xyz',
    rpcBackup: 'https://hsk.blockscout.com/api/eth-rpc',
    explorer: 'https://hsk.blockscout.com',
  },
  testnet: {
    id: 133,
    name: 'HSK Chain Testnet',
    rpc: 'https://testnet.hsk.xyz',
    explorer: 'https://testnet-explorer.hskchain.net',
  },
} as const;

export const MAINNET = {
  router: '0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3' as const, // SwapRouter02
  tokens: {
    USDT: { address: '0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029', decimals: 6 },
    WETH: { address: '0xefd4bc9afd210517803f293ababd701caeecdfd0', decimals: 18 },
    WBTC: { address: '0x6119ca49a79f5825c8b345f8d7ac36b272565b14', decimals: 8 },
    WHSK: { address: '0xb210d2120d57b758ee163cffb43e73728c471cf1', decimals: 18 },
  },
  pools: {
    'USDT/WETH': { address: '0xb92b79ed6b370D5cFee2E14B1D0983C258304C16', fee: 3000 },
    'USDT/WBTC': { address: '0xd9EA2cE468957Ba49cCC38C4758Ed6ecD561449A', fee: 3000 },
    'USDT/WHSK': { address: '0x4ff515761864e7838B0AdB8b5b2B8B7A068905dC', fee: 3000 },
  },
} as const;

export const TESTNET = {
  factory: '0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0' as const, // UniswapV3Factory (HSKSwap)
  router: '0xa6914E66690c6794244B5f66a09eAEbf66254237' as const, // SwapRouter02 (WETH9 = WHSK)
  tokens: {
    // NOTE: testnet USDT has 18 decimals (mock), unlike mainnet USDT (6).
    USDT: { address: '0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f', decimals: 18 },
    USDC: { address: '0x93f960a8dab5a541e93e6ddacd54f49a1750de81', decimals: 6 },
    WHSK: { address: '0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6', decimals: 18 },
    SWAP1: { address: '0x5596778fab408ce729590b57c086d90827dc87f0', decimals: 18 },
    TT1: { address: '0xc383e13c47112b76be60f41ef5e5d8f9a8e75ae5', decimals: 18 },
    TT2: { address: '0x0284ea6081c90fd5a48bccc324c7be1e46ea8cdb', decimals: 18 },
    TK3: { address: '0x526cebd17c4d1702db7de590d12f67ebb18ac2db', decimals: 18 },
  },
  pools: {
    'USDT/WHSK': { address: '0xc076FB478b77633736738579c7f48D2539604a50', fee: 3000 },
    'SWAP1/WHSK': { address: '0x5f1Bf8300086841b0316e291b9084694BA2b2B93', fee: 3000 },
    'USDC/WHSK': { address: '0x9d402031ba8735613c28FBE2aAD4DB140dfD3061', fee: 3000 },
    'TK3/USDT': { address: '0x77c147065aD262eA725628c869C72E87A48a9dc0', fee: 500 },
    'TT1/WHSK': { address: '0x9fCdf0d609B36e2C8F8a194BeD2583c772d6EF76', fee: 3000 },
    'TT2/TT1': { address: '0xf826C65abDFF3B817e846DB4dfB68107CEFeB6b5', fee: 3000 },
  },
} as const;

export const FAUCET = {
  hskTestnet: 'https://faucet.hsk.xyz/',
  note: '1 HSK per request, max 20 requests/address/24h (per DoraHacks faucet page)',
} as const;
