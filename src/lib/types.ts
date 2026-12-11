import type { ChainKey } from "../config/tokens";

export type Hex = `0x${string}`;

export interface AppConfig {
  live: boolean;
  quoteOnly: boolean;
  chains: { base: boolean; arbitrum: boolean; optimism: boolean; robinhood: boolean };
  walletConnectProjectId: string;
  integratorFeeBps: number;
  maxImpactBps: number;
  warnImpactBps: number;
  defaultSlippageBps: number;
}

export interface FeelStats {
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  holders: number | null;
  marketCapUsd: number | null;
  updatedAt: string | null;
  marketFeeBps: number | null;
  holderFeeBps: number | null;
  numeraire: string;
  feelUrl: string;
}

export interface TokenBalance {
  address: string;
  balance: string;
  decimals: number;
  name: string;
  symbol: string;
  priceUsd: number | null;
}

export interface BalancesResponse {
  native: { balance: string; priceUsd: number | null };
  tokens: TokenBalance[];
}

export interface SecurityResult {
  goplus: Record<string, unknown> | null;
  honeypot: boolean | null;
}

export interface QuoteOk {
  ok: true;
  routerAddress: string;
  amountOut: string;
  amountInUsd: number;
  amountOutUsd: number;
  gasUsd: number;
  gas: string;
  routeSummary: Record<string, unknown>;
}
export interface QuoteFail {
  ok: false;
  reason: string;
}
export type QuoteResult = QuoteOk | QuoteFail;

export interface QuoteRequest {
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
}

export interface BuiltTx {
  to: Hex;
  data: Hex;
  value: string;
  amountIn: string;
  amountOut: string;
  gas: string;
}

/** What the page needs from the /api proxy. Mocked in the integration test. */
export interface ApiPort {
  balances(chainId: number, address: string): Promise<BalancesResponse>;
  security(chainId: number, addresses: string[]): Promise<Record<string, SecurityResult>>;
  quote(chainId: number, items: QuoteRequest[]): Promise<QuoteResult[]>;
  build(chainId: number, routeSummary: Record<string, unknown>, sender: string, slippageBps: number): Promise<BuiltTx>;
}

export type RowStatus = "safe" | "not-worth-it" | "blocked" | "no-route" | "above-limit";

export interface VaultRow {
  chain: ChainKey;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  isNative: boolean;
  /** Full wallet balance. */
  balance: bigint;
  /** The amount that would be converted (the balance, or ETH minus the gas reserve). */
  amountIn: bigint;
  valueUsd: number;
  gasUsd: number;
  netUsd: number;
  status: RowStatus;
  reasons: string[];
  /** Ticked by default (only "safe" rows). */
  checked: boolean;
  /** Route to USDC from the scan, when the token is not USDC itself. */
  usdcQuote: QuoteOk | null;
}
