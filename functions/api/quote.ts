// POST /api/quote {chainId, items:[{tokenIn, tokenOut, amountIn}]}: KyberSwap routes, up to 25 per call.
// tokenOut may only be CASHY or the chain's USDC, so this is not a general-purpose swap proxy.
import { api, enabledChain, HttpError, int, isAddress, pool, readJson, upstream } from "../_lib/proxy";
import { CASHY, KYBER_CHAIN_SLUG, KYBER_ROUTERS, USDC } from "../../src/config/tokens";

const MAX_ITEMS = 25;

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

  const results = await pool(items, 5, async (it) => {
    const qs = new URLSearchParams({ tokenIn: it.tokenIn, tokenOut: it.tokenOut, amountIn: String(it.amountIn) });
    if (feeBps > 0 && isAddress(feeReceiver)) {
      qs.set("feeAmount", String(feeBps));
      qs.set("isInBps", "true");
      qs.set("chargeFeeBy", "currency_in");
      qs.set("feeReceiver", feeReceiver);
    }
    try {
      const res = await upstream(
        `https://aggregator-api.kyberswap.com/${KYBER_CHAIN_SLUG[chain]}/api/v1/routes?${qs}`,
        { headers: { "x-client-id": clientId, Accept: "application/json" } },
      );
      if (!res.ok) return { ok: false as const, reason: "no route" };
      const d = (await res.json()) as { code?: number; data?: { routeSummary?: Record<string, unknown>; routerAddress?: string } };
      const rs = d.data?.routeSummary;
      const router = d.data?.routerAddress?.toLowerCase();
      if (d.code !== 0 || !rs || !router) return { ok: false as const, reason: "no route" };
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
      return { ok: false as const, reason: "no route" };
    }
  });
  return { body: { results } };
});
