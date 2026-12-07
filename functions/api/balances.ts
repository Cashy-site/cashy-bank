// POST /api/balances {chainId, address}: the wallet's ERC-20 balances, metadata and prices (Alchemy).
// The address arrives in the body (never the URL), is forwarded to Alchemy only, and is never logged.
import { api, enabledChain, HttpError, isAddress, readJson, upstream, type Env } from "../_lib/proxy";
import { ALCHEMY_NETWORK, type ChainKey } from "../../src/config/tokens";

const MAX_TOKENS = 100;

interface RpcResult<T> { id: number; result?: T; error?: { message: string } }

async function rpc<T>(env: Env, chain: ChainKey, calls: { method: string; params: unknown[] }[]): Promise<RpcResult<T>[]> {
  const res = await upstream(`https://${ALCHEMY_NETWORK[chain]}.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c }))),
  });
  if (!res.ok) throw new HttpError(502, "balance lookup failed");
  const out = (await res.json()) as RpcResult<T>[];
  return out.sort((a, b) => a.id - b.id);
}

async function prices(env: Env, chain: ChainKey, addresses: string[]): Promise<Record<string, number>> {
  const map: Record<string, number> = {};
  for (let i = 0; i < addresses.length; i += 25) {
    const chunk = addresses.slice(i, i + 25);
    try {
      const res = await upstream(`https://api.g.alchemy.com/prices/v1/${env.ALCHEMY_API_KEY}/tokens/by-address`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addresses: chunk.map((address) => ({ network: ALCHEMY_NETWORK[chain], address })) }),
      });
      if (!res.ok) continue;
      const d = (await res.json()) as { data?: { address: string; prices?: { currency: string; value: string }[] }[] };
      for (const row of d.data ?? []) {
        const usd = row.prices?.find((p) => p.currency.toLowerCase() === "usd");
        const v = usd ? Number(usd.value) : NaN;
        if (Number.isFinite(v) && v > 0) map[row.address.toLowerCase()] = v;
      }
    } catch {
      // Prices are only the second source; missing ones just skip the "suspicious pricing" check.
    }
  }
  return map;
}

const clip = (s: unknown) => (typeof s === "string" ? s.slice(0, 64) : "");

export const onRequest = api("balances", ["POST"], async ({ request, env }) => {
  if (!env.ALCHEMY_API_KEY) throw new HttpError(503, "balances not configured");
  const body = await readJson<{ chainId?: unknown; address?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  if (!isAddress(body.address)) throw new HttpError(400, "invalid address");
  const address = body.address;

  // Native balance + first page of ERC-20 balances in one batch, then further pages.
  const [nativeRes, firstPage] = await rpc<unknown>(env, chain, [
    { method: "eth_getBalance", params: [address, "latest"] },
    { method: "alchemy_getTokenBalances", params: [address, "erc20"] },
  ]);
  type Page = { tokenBalances: { contractAddress: string; tokenBalance: string | null }[]; pageKey?: string };
  const balances: { contractAddress: string; tokenBalance: string | null }[] = [];
  let page = firstPage.result as Page | undefined;
  for (let i = 0; page && i < 3; i++) {
    balances.push(...page.tokenBalances);
    if (!page.pageKey) break;
    const [next] = await rpc<Page>(env, chain, [{ method: "alchemy_getTokenBalances", params: [address, "erc20", { pageKey: page.pageKey }] }]);
    page = next.result;
  }
  const nonZero = balances
    .filter((b) => b.tokenBalance && BigInt(b.tokenBalance) > 0n)
    .slice(0, MAX_TOKENS)
    .map((b) => ({ address: b.contractAddress.toLowerCase(), balance: BigInt(b.tokenBalance!).toString() }));

  type Meta = { decimals: number | null; name: string | null; symbol: string | null };
  const metas = nonZero.length
    ? await rpc<Meta>(env, chain, nonZero.map((t) => ({ method: "alchemy_getTokenMetadata", params: [t.address] })))
    : [];
  const WETH = "0x4200000000000000000000000000000000000006";
  const wethPrice = chain === "arbitrum" ? "0x82af49447d8a07e3bd95bd0d56f35241523fbab1" : WETH;
  const priceMap = await prices(env, chain, [...nonZero.map((t) => t.address), wethPrice]);

  const tokens = nonZero
    .map((t, i) => {
      const m = metas[i]?.result;
      if (!m || typeof m.decimals !== "number" || m.decimals < 0 || m.decimals > 36) return null;
      return { ...t, decimals: m.decimals, name: clip(m.name), symbol: clip(m.symbol), priceUsd: priceMap[t.address] ?? null };
    })
    .filter((t) => t !== null);

  const nativeHex = typeof nativeRes.result === "string" ? nativeRes.result : "0x0";
  return {
    body: {
      native: { balance: BigInt(nativeHex).toString(), priceUsd: priceMap[wethPrice] ?? null },
      tokens,
    },
  };
});
