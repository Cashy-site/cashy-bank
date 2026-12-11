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

export interface HoneypotData {
  isHoneypot: boolean;
  /** 0..1, null when Honeypot.is could not measure it. */
  buyTax: number | null;
  sellTax: number | null;
  flags: string[];
}

export type FeelData = { launched: false } | { launched: true; priceUsd: number | null; url: string | null };

/** What each source knows about a token. null = that source failed or has no data. */
export interface SecurityResult {
  goplus: Record<string, unknown> | null;
  honeypot: HoneypotData | null;
  feel?: FeelData | null;
  /** Sources that failed for this token (as opposed to answering "no data"). */
  down?: ("goplus" | "honeypot" | "feel")[];
}

export interface SellTestItem {
  token: string;
  amountIn: string;
  routeSummary: Record<string, unknown>;
}
export type SellTestResult =
  | { ok: true; received: string; quoted: string }
  | { ok: false; reason: "reverted" | "approve-failed" | "error" };

export interface QuoteOk {
  ok: true;
  routerAddress: string;
  amountOut: string;
  amountInUsd: number;
  amountOutUsd: number;
  gasUsd: number;
  gas: string;
  routeSummary: Record<string, unknown>;
  /** When the page received it (ms). Nothing is built from a quote older than QUOTE_MAX_AGE_MS. */
  fetchedAt?: number;
}
export interface QuoteFail {
  ok: false;
  /** no-route: KyberSwap has none. busy: rate limit or error, worth retrying. */
  reason: "no-route" | "busy" | "unknown router";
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
  /** Simulated sells (eth_call, nothing sent). One result per item, in order. */
  sellTest(chainId: number, sender: string, items: SellTestItem[]): Promise<SellTestResult[]>;
}

export type RowStatus = "safe" | "not-worth-it" | "blocked" | "no-route" | "above-limit";

/**
 * 🟢 verified: allowlist, partner list, a Feel.cash launch, or a clean GoPlus result plus a passing sell test.
 * 🟡 unverified: no security database knows it, but the sell test passed and nothing is flagged.
 * 🔴 blocked: a hard flag, a failed or impossible sell test, or no route. Never selectable.
 */
export type Tier = "verified" | "unverified" | "blocked";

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
  tier: Tier;
  /** Why it is blocked or flagged, in plain words. */
  reasons: string[];
  /** What passed, in plain words ("Feel.cash launch ✓", "Sell test passed"). */
  checks: string[];
  /** Ticked by default (only verified rows that are worth converting). */
  checked: boolean;
  /** Route to USDC from the scan, when the token is not USDC itself. */
  usdcQuote: QuoteOk | null;
}
