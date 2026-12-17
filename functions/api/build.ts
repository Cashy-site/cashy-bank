// POST /api/build {chainId, routeSummary, sender, slippageBps}: KyberSwap builds the swap transaction.
// The wallet signs it; nothing here holds funds or keys. The recipient is always the sender.
import { api, enabledChain, HttpError, isAddress, quoteOnly, readJson } from "../_lib/proxy";
import { countEvent } from "../_lib/stats";
import { kyberFetch } from "../_lib/kyber";
import { CASHY, KYBER_CHAIN_SLUG, KYBER_ROUTERS, USDC } from "../../src/config/tokens";
import { MAX_SLIPPAGE_BPS } from "../../src/config/rules";

export const onRequest = api("build", ["POST"], async ({ request, env }) => {
  // Kill switch: in quote-only mode nothing is built, so a tab opened before the switch can't sign either.
  if (quoteOnly(env)) {
    countEvent("buildsRefusedPaused");
    throw new HttpError(403, "paused");
  }
  const body = await readJson<{ chainId?: unknown; routeSummary?: Record<string, unknown>; sender?: unknown; slippageBps?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  if (!isAddress(body.sender)) throw new HttpError(400, "invalid sender");
  const slippage = Number(body.slippageBps);
  if (!Number.isInteger(slippage) || slippage < 1 || slippage > MAX_SLIPPAGE_BPS) throw new HttpError(400, "slippage out of range");
  const rs = body.routeSummary;
  const out = typeof rs?.tokenOut === "string" ? rs.tokenOut.toLowerCase() : "";
  const allowedOut = new Set<string>([USDC[chain], ...(chain === "base" ? [CASHY] : [])]);
  if (!rs || !allowedOut.has(out)) throw new HttpError(400, "invalid route");

  const clientId = env.KYBER_CLIENT_ID || "cashy-based-bank";
  const res = await kyberFetch(`https://aggregator-api.kyberswap.com/${KYBER_CHAIN_SLUG[chain]}/api/v1/route/build`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-client-id": clientId },
    body: JSON.stringify({
      routeSummary: rs,
      sender: body.sender,
      recipient: body.sender,
      slippageTolerance: slippage,
      deadline: Math.floor(Date.now() / 1000) + 20 * 60,
      source: clientId,
    }),
  });
  const d = (await res.json().catch(() => ({}))) as {
    code?: number;
    message?: string;
    data?: { amountIn?: string; amountOut?: string; gas?: string; data?: string; routerAddress?: string; transactionValue?: string };
  };
  // 503 = Kyber busy (retry the same route); 409 = this route can't be built any more (quote again).
  if (res.status === 429 || res.status >= 500) throw new HttpError(503, "busy");
  if (!res.ok || d.code !== 0 || !d.data?.data || !d.data.routerAddress) throw new HttpError(409, "expired");
  const router = d.data.routerAddress.toLowerCase();
  if (!KYBER_ROUTERS.includes(router)) throw new HttpError(502, "unknown router");
  countEvent("buildsServed");
  return {
    body: {
      to: router,
      data: d.data.data,
      value: d.data.transactionValue ?? "0",
      amountIn: d.data.amountIn ?? "0",
      amountOut: d.data.amountOut ?? "0",
      gas: d.data.gas ?? "0",
    },
  };
});
