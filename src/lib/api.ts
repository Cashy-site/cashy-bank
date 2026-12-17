// Browser side of the /api proxy. Wallet addresses only ever go in POST bodies, never in URLs.
import type { ApiPort, AppConfig, BalancesResponse, BuiltTx, FeelStats, QuoteRequest, QuoteResult, SecurityResult, SellTestItem, SellTestResult } from "./types";

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const httpApi: ApiPort = {
  balances: (chainId, address) => call<BalancesResponse>("/api/balances", { chainId, address }),
  security: async (chainId, addresses) =>
    (await call<{ results: Record<string, SecurityResult> }>("/api/security", { chainId, addresses })).results,
  quote: async (chainId, items: QuoteRequest[]) => (await call<{ results: QuoteResult[] }>("/api/quote", { chainId, items })).results,
  build: (chainId, routeSummary, sender, slippageBps) => call<BuiltTx>("/api/build", { chainId, routeSummary, sender, slippageBps }),
  sellTest: async (chainId, sender, items: SellTestItem[]) =>
    (await call<{ results: SellTestResult[] }>("/api/selltest", { chainId, sender, items })).results,
};

/** Safe defaults when /api/config cannot be reached: closed and quote-only. */
export const FALLBACK_CONFIG: AppConfig = {
  live: false,
  quoteOnly: true,
  chains: { base: true, arbitrum: false, optimism: false, robinhood: false },
  walletConnectProjectId: "",
  integratorFeeBps: 0,
  maxImpactBps: 500,
  warnImpactBps: 200,
  defaultSlippageBps: 100,
};

export async function loadConfig(): Promise<AppConfig> {
  try {
    return { ...FALLBACK_CONFIG, ...(await call<AppConfig>("/api/config")) };
  } catch {
    return FALLBACK_CONFIG;
  }
}

export const loadFeel = () => call<FeelStats>("/api/feel");
