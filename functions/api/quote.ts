// POST /api/quote {chainId, items:[{tokenIn, tokenOut, amountIn}]}: KyberSwap routes, up to QUOTE_CHUNK per call.
// tokenOut may only be CASHY or the chain's USDC, so this is not a general-purpose swap proxy.
// A failed item says why: "no-route" (Kyber has none) or "busy" (rate limit or error: retry).
import { api, enabledChain, HttpError, int, isAddress, pool, readJson } from "../_lib/proxy";
import { classifyRouteFailure, kyberFetch } from "../_lib/kyber";
import { CASHY, KYBER_CHAIN_SLUG, KYBER_ROUTERS, USDC } from "../../src/config/tokens";
import { QUOTE_CHUNK } from "../../src/config/rules";

const MAX_ITEMS = QUOTE_CHUNK;

export interface QuoteItem { tokenIn: string; tokenOut: string; amountIn: string }

export const onRequest = api("quote", ["POST"], async ({ request, env }) => {
  const body = await readJson<{ chainId?: unknown; items?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  const allowedOut = new Set([USDC[chain], ...(chain === "base" ? [CASHY] : [])]);
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_ITEMS) {
    throw new HttpError(400, "invalid items");
  }
  const items = body.items as QuoteItem[];
  for (const it of items) {
    if (!isAddress(it?.tokenIn) || !isAddress(it?.tokenOut) || !/^[1-9][0-9]{0,77}$/.test(String(it?.amountIn))) {
      throw new HttpError(400, "invalid item");
    }
    if (!allowedOut.has(it.tokenOut.toLowerCase() as `0x${string}`)) throw new HttpError(400, "tokenOut not allowed");
  }

  const feeBps = int(env.INTEGRATOR_FEE_BPS, 0);
  const feeReceiver = env.FEE_RECEIVER ?? "";
  const clientId = env.KYBER_CLIENT_ID || "cashy-based-bank";

  const results = await pool(items, 3, async (it) => {
    const qs = new URLSearchParams({ tokenIn: it.tokenIn, tokenOut: it.tokenOut, amountIn: String(it.amountIn) });
    if (feeBps > 0 && isAddress(feeReceiver)) {
      qs.set("feeAmount", String(feeBps));
      qs.set("isInBps", "true");
      qs.set("chargeFeeBy", "currency_in");
      qs.set("feeReceiver", feeReceiver);
    }
    try {
      const res = await kyberFetch(
        `https://aggregator-api.kyberswap.com/${KYBER_CHAIN_SLUG[chain]}/api/v1/routes?${qs}`,
        { headers: { "x-client-id": clientId, Accept: "application/json" } },
      );
      const d = (await res.json().catch(() => ({}))) as { code?: number; data?: { routeSummary?: Record<string, unknown>; routerAddress?: string } };
      if (!res.ok) return { ok: false as const, reason: classifyRouteFailure(res.status, d.code) };
      const rs = d.data?.routeSummary;
      const router = d.data?.routerAddress?.toLowerCase();
      if (d.code !== 0 || !rs || !router) return { ok: false as const, reason: classifyRouteFailure(res.status, d.code) };
      if (!KYBER_ROUTERS.includes(router)) return { ok: false as const, reason: "unknown router" };
      return {
        ok: true as const,
        routerAddress: router,
        amountOut: String(rs.amountOut),
        amountInUsd: Number(rs.amountInUsd) || 0,
        amountOutUsd: Number(rs.amountOutUsd) || 0,
        gasUsd: (Number(rs.gasUsd) || 0) + (Number(rs.l1FeeUsd) || 0),
        gas: String(rs.gas ?? "0"),
        routeSummary: rs,
      };
    } catch {
      return { ok: false as const, reason: "busy" as const };
    }
  });
  return { body: { results } };
});
