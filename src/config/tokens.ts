// Hardcoded token config. Shared by the page and the /api proxy.
// Addresses are lowercase so lookups never miss on checksum casing.

export type ChainKey = "base" | "arbitrum" | "optimism";

export const CHAIN_IDS: Record<ChainKey, number> = { base: 8453, arbitrum: 42161, optimism: 10 };

export const CASHY = "0x5ce0352bf2e6d98569d7b9cc5a968ae17757fee1" as const;
export const NVDAC = "0xb20000000000000000000078ee7ce2fe4908108c" as const;
export const CASHY_DECIMALS = 18;

/** KyberSwap's placeholder for the chain's native coin (ETH on all three chains). */
export const NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as const;

export const USDC: Record<ChainKey, `0x${string}`> = {
  base: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  arbitrum: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
  optimism: "0x0b2c639c533813f4aa9d7837caf62653d097ff85",
};
export const USDC_DECIMALS = 6;

/**
 * Always-safe tokens on their canonical addresses. They skip the security API
 * (they are not honeypots) but still need a route and still follow the gas rule.
 * Arbitrum and Optimism entries are for v2: check them again before enabling those chains.
 */
export const ALLOWLIST: Record<ChainKey, Record<string, string>> = {
  base: {
    [USDC.base]: "USDC",
    "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2": "USDT",
    "0x4200000000000000000000000000000000000006": "WETH",
    "0x50c5725949a6f0c72e6c4a641f24049a917db0cb": "DAI",
    "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": "cbBTC",
    [NVDAC]: "NVDAc",
    [CASHY]: "CASHY",
  },
  arbitrum: {
    [USDC.arbitrum]: "USDC",
    "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9": "USDT",
    "0x82af49447d8a07e3bd95bd0d56f35241523fbab1": "WETH",
    "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1": "DAI",
    "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": "cbBTC",
  },
  optimism: {
    [USDC.optimism]: "USDC",
    "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58": "USDT",
    "0x4200000000000000000000000000000000000006": "WETH",
    "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1": "DAI",
  },
};

export function isAllowlisted(chain: ChainKey, address: string): boolean {
  return address.toLowerCase() in ALLOWLIST[chain];
}

/**
 * Partner tokens: projects Cashy works with, checked by hand. They count as verified like the
 * allowlist, but they are not "always safe" infrastructure tokens, so they keep their own list.
 * Every address here is shown on /security.
 */
export const PARTNER_TOKENS: Record<ChainKey, Record<string, string>> = {
  base: {
    "0xa6af0cea8fbc93e1eccc00f1fdd9a0bba251fee1": "IPOD", // iPod, feel.cash/ipod (official Feel.cash launch)
  },
  arbitrum: {},
  optimism: {},
};

export function isPartner(chain: ChainKey, address: string): boolean {
  return address.toLowerCase() in PARTNER_TOKENS[chain];
}

/**
 * KyberSwap routers we accept a swap transaction for. A build answer naming any other
 * contract is refused, so a bad upstream answer can never send funds somewhere else.
 */
export const KYBER_ROUTERS: readonly string[] = ["0x6131b5fae19ea4f9d964eac0408e4408b66337b5"];

export const EXPLORERS: Record<ChainKey, string> = {
  base: "https://basescan.org",
  arbitrum: "https://arbiscan.io",
  optimism: "https://optimistic.etherscan.io",
};

export const KYBER_CHAIN_SLUG: Record<ChainKey, string> = {
  base: "base",
  arbitrum: "arbitrum",
  optimism: "optimism",
};

export const ALCHEMY_NETWORK: Record<ChainKey, string> = {
  base: "base-mainnet",
  arbitrum: "arb-mainnet",
  optimism: "opt-mainnet",
};

export function chainKeyFromId(id: number): ChainKey | null {
  const hit = (Object.keys(CHAIN_IDS) as ChainKey[]).find((k) => CHAIN_IDS[k] === id);
  return hit ?? null;
}

export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
