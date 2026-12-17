// POST /api/selltest {chainId, sender, items: [{token, amountIn, routeSummary}]}
// Sell test: for each token, KyberSwap builds the real token → USDC swap for the user's own amount,
// and we run it as an eth_call with a state override (contracts/SellProbe.sol placed at the
// seller's address). It approves the router for exactly the amount and swaps, inside the
// simulation only. Nothing is sent, nothing is signed, and the chain state does not change.
// The sender goes to KyberSwap and Alchemy in the POST body only and is never logged.
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { api, enabledChain, HttpError, isAddress, pool, readJson, upstream, type Env } from "../_lib/proxy";
import { kyberFetch } from "../_lib/kyber";
import { SELL_PROBE_ABI, SELL_PROBE_RUNTIME } from "../_lib/sellProbe";
import { ALCHEMY_NETWORK, KYBER_CHAIN_SLUG, KYBER_ROUTERS, USDC, type ChainKey } from "../../src/config/tokens";
import { SELL_TESTS_PER_CALL, SELL_TEST_SLIPPAGE_BPS } from "../../src/config/rules";

type Item = { token?: unknown; amountIn?: unknown; routeSummary?: Record<string, unknown> };
export type SellTestOut =
  | { ok: true; received: string; quoted: string }
  | { ok: false; reason: "reverted" | "approve-failed" | "error" };

async function build(env: Env, chain: ChainKey, rs: Record<string, unknown>, sender: string) {
  const clientId = env.KYBER_CLIENT_ID || "cashy-based-bank";
  const res = await kyberFetch(`https://aggregator-api.kyberswap.com/${KYBER_CHAIN_SLUG[chain]}/api/v1/route/build`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-client-id": clientId },
    body: JSON.stringify({
      routeSummary: rs,
      sender,
      recipient: sender,
      // Wide on purpose: the probe should measure what arrives, not revert on the minimum.
      // Anything under 80% of the quote fails the test on the page anyway.
      slippageTolerance: SELL_TEST_SLIPPAGE_BPS,
      deadline: Math.floor(Date.now() / 1000) + 10 * 60,
      source: clientId,
    }),
  });
  const d = (await res.json().catch(() => ({}))) as { code?: number; data?: { data?: string; routerAddress?: string; amountOut?: string } };
  if (!res.ok || d.code !== 0 || !d.data?.data || !d.data.routerAddress || !d.data.amountOut) return null;
  if (!KYBER_ROUTERS.includes(d.data.routerAddress.toLowerCase())) return null;
  return { router: d.data.routerAddress.toLowerCase() as `0x${string}`, data: d.data.data as `0x${string}`, amountOut: d.data.amountOut };
}

async function simulate(env: Env, chain: ChainKey, sender: `0x${string}`, callData: `0x${string}`): Promise<string | null> {
  const res = await upstream(`https://${ALCHEMY_NETWORK[chain]}.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ from: sender, to: sender, data: callData, gas: "0x4c4b40" }, "latest", { [sender]: { code: SELL_PROBE_RUNTIME } }],
    }),
  });
  if (!res.ok) return null;
  const d = (await res.json().catch(() => ({}))) as { result?: string; error?: unknown };
  return typeof d.result === "string" && d.result.length > 2 ? d.result : null;
}

export const onRequest = api("selltest", ["POST"], async ({ request, env }) => {
  if (!env.ALCHEMY_API_KEY) throw new HttpError(503, "sell test not configured");
  const body = await readJson<{ chainId?: unknown; sender?: unknown; items?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  if (!isAddress(body.sender)) throw new HttpError(400, "invalid sender");
  const sender = body.sender;
  if (!Array.isArray(body.items) || body.items.length > SELL_TESTS_PER_CALL) throw new HttpError(400, "invalid items");
  const usdc = USDC[chain];

  const items = (body.items as Item[]).map((it) => {
    const rs = it.routeSummary;
    const amount = typeof it.amountIn === "string" && /^\d{1,78}$/.test(it.amountIn) ? BigInt(it.amountIn) : 0n;
    const valid =
      isAddress(it.token) &&
      amount > 0n &&
      !!rs &&
      String(rs.tokenIn ?? "").toLowerCase() === it.token.toLowerCase() &&
      String(rs.tokenOut ?? "").toLowerCase() === usdc &&
      String(rs.amountIn ?? "") === amount.toString();
    return valid ? { token: (it.token as string).toLowerCase() as `0x${string}`, amount, rs: rs! } : null;
  });
  if (items.some((i) => i === null)) throw new HttpError(400, "invalid items");

  const results = await pool(items as NonNullable<(typeof items)[number]>[], 3, async (it): Promise<SellTestOut> => {
    try {
      const b = await build(env, chain, it.rs, sender);
      if (!b) return { ok: false, reason: "error" };
      const callData = encodeFunctionData({ abi: SELL_PROBE_ABI, functionName: "probe", args: [it.token, b.router, it.amount, b.data, usdc] });
      const raw = await simulate(env, chain, sender, callData);
      if (!raw) return { ok: false, reason: "error" };
      const [stage, received] = decodeFunctionResult({ abi: SELL_PROBE_ABI, functionName: "probe", data: raw as `0x${string}` });
      if (stage === 1) return { ok: false, reason: "approve-failed" };
      if (stage !== 0) return { ok: false, reason: "reverted" };
      return { ok: true, received: received.toString(), quoted: b.amountOut };
    } catch {
      return { ok: false, reason: "error" };
    }
  });
  return { body: { results } };
});
